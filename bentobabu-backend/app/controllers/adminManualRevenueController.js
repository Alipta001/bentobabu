const mongoose = require('mongoose');
const { ManualRevenueEntry } = require('../models');
const { redisDelPattern } = require('../config/redis');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const ALLOWED_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'OTHER'];
const ALLOWED_STATUS_FILTERS = ['ACTIVE', 'VOIDED', 'ALL'];

function parseISTDateBoundary(dateStr, isEnd) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    return null;
  }
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const utcCheck = new Date(Date.UTC(y, m - 1, d));
  if (
    utcCheck.getUTCFullYear() !== y ||
    utcCheck.getUTCMonth() !== m - 1 ||
    utcCheck.getUTCDate() !== d
  ) {
    return null;
  }
  return new Date(
    Date.UTC(y, m - 1, d, isEnd ? 23 : 0, isEnd ? 59 : 0, isEnd ? 59 : 0, isEnd ? 999 : 0) -
      IST_OFFSET_MS
  );
}

function parsePaiseSafeAmount(raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return null;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  const rounded = Math.round(num * 100) / 100;
  return rounded > 0 ? rounded : null;
}

function parseSaleDate(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return new Date();
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
}

function isDuplicateIdempotencyError(err) {
  if (!err || err.code !== 11000) return false;
  if (err.keyPattern && err.keyPattern.idempotencyKey) return true;
  if (err.keyValue && Object.prototype.hasOwnProperty.call(err.keyValue, 'idempotencyKey')) {
    return true;
  }
  return typeof err.message === 'string' && err.message.includes('idempotencyKey');
}

function formatEntry(doc) {
  if (!doc) return null;
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  if (obj._id && !obj.id) {
    obj.id = obj._id.toString();
    delete obj._id;
  }
  return obj;
}

class AdminManualRevenueController {
  /**
   * GET /api/v1/admin/manual-revenue
   * List offline manual revenue entries with pagination, filters, and active period totals
   */
  static async listEntries(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
      const skip = (page - 1) * limit;

      const statusParam = (req.query.status || 'ALL').toString().toUpperCase();
      if (!ALLOWED_STATUS_FILTERS.includes(statusParam)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid status filter. Expected ACTIVE, VOIDED, or ALL.',
        });
      }

      const paymentMethodParam = req.query.paymentMethod
        ? req.query.paymentMethod.toString().toUpperCase()
        : 'ALL';
      if (paymentMethodParam !== 'ALL' && !ALLOWED_PAYMENT_METHODS.includes(paymentMethodParam)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid paymentMethod filter.',
        });
      }

      const baseFilter = {};
      if (paymentMethodParam !== 'ALL') {
        baseFilter.paymentMethod = paymentMethodParam;
      }

      if (req.query.startDate || req.query.endDate) {
        const saleDateFilter = {};
        if (req.query.startDate) {
          const start = parseISTDateBoundary(req.query.startDate, false);
          if (!start) {
            return res.status(400).json({
              success: false,
              message: 'Invalid startDate format. Expected YYYY-MM-DD.',
            });
          }
          saleDateFilter.$gte = start;
        }
        if (req.query.endDate) {
          const end = parseISTDateBoundary(req.query.endDate, true);
          if (!end) {
            return res.status(400).json({
              success: false,
              message: 'Invalid endDate format. Expected YYYY-MM-DD.',
            });
          }
          saleDateFilter.$lte = end;
        }
        if (saleDateFilter.$gte && saleDateFilter.$lte && saleDateFilter.$gte > saleDateFilter.$lte) {
          return res.status(400).json({
            success: false,
            message: 'startDate cannot be after endDate.',
          });
        }
        baseFilter.saleDate = saleDateFilter;
      }

      const listFilter = { ...baseFilter };
      if (statusParam !== 'ALL') {
        listFilter.status = statusParam;
      }

      const [entries, total, activeTotalsAgg] = await Promise.all([
        ManualRevenueEntry.find(listFilter)
          .sort({ saleDate: -1, createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(limit)
          .populate('createdBy', 'name email')
          .populate('updatedBy', 'name email')
          .populate('voidedBy', 'name email')
          .lean(),
        ManualRevenueEntry.countDocuments(listFilter),
        ManualRevenueEntry.aggregate([
          { $match: { ...baseFilter, status: 'ACTIVE' } },
          {
            $group: {
              _id: null,
              totalAmount: { $sum: '$amount' },
              count: { $sum: 1 },
            },
          },
        ]),
      ]);

      const activeTotalAmount =
        Math.round((activeTotalsAgg[0]?.totalAmount || 0) * 100) / 100;
      const activeCount = activeTotalsAgg[0]?.count || 0;

      return res.status(200).json({
        success: true,
        data: {
          entries: entries.map(formatEntry),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 0,
          },
          totals: {
            activeTotalAmount,
            activeCount,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/manual-revenue
   * Record a new offline sale entry (ADMIN only, idempotent)
   */
  static async createEntry(req, res, next) {
    let amount = null;
    let paymentMethod = '';
    let description = '';
    try {
      const body = req.body || {};
      amount = parsePaiseSafeAmount(body.amount);
      if (amount === null) {
        return res.status(400).json({
          success: false,
          message: 'Amount must be a finite number greater than zero.',
        });
      }

      const saleDate = parseSaleDate(body.saleDate);
      if (!saleDate) {
        return res.status(400).json({
          success: false,
          message: 'Invalid saleDate provided.',
        });
      }

      paymentMethod =
        typeof body.paymentMethod === 'string' ? body.paymentMethod.trim().toUpperCase() : '';
      if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod)) {
        return res.status(400).json({
          success: false,
          message: `Invalid paymentMethod. Allowed: ${ALLOWED_PAYMENT_METHODS.join(', ')}.`,
        });
      }

      description = typeof body.description === 'string' ? body.description.trim() : '';
      if (!description) {
        return res.status(400).json({
          success: false,
          message: 'Description is required.',
        });
      }
      if (description.length > 250) {
        return res.status(400).json({
          success: false,
          message: 'Description cannot exceed 250 characters.',
        });
      }

      const idempotencyKey =
        typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim()
          : typeof req.headers['x-idempotency-key'] === 'string'
          ? req.headers['x-idempotency-key'].trim()
          : '';
      if (!idempotencyKey) {
        return res.status(400).json({
          success: false,
          message: 'Idempotency key is required.',
        });
      }
      if (idempotencyKey.length > 128) {
        return res.status(400).json({
          success: false,
          message: 'Idempotency key cannot exceed 128 characters.',
        });
      }

      const referenceNumber =
        typeof body.referenceNumber === 'string' ? body.referenceNumber.trim().slice(0, 100) : '';
      const customerName =
        typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
      const customerPhone =
        typeof body.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 20) : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

      const actorId = req.user.id;
      const now = new Date();

      const entry = await ManualRevenueEntry.create({
        amount,
        currency: 'INR',
        saleDate,
        paymentMethod,
        referenceNumber,
        customerName,
        customerPhone,
        description,
        notes,
        status: 'ACTIVE',
        createdBy: actorId,
        idempotencyKey,
        auditTrail: [
          {
            action: 'CREATED',
            actor: actorId,
            timestamp: now,
            reason: 'Initial offline sale entry',
            previousValues: null,
          },
        ],
      });

      await redisDelPattern('cache:admin:dashboard:*').catch(() => {});

      return res.status(201).json({
        success: true,
        message: 'Offline revenue entry recorded successfully.',
        data: formatEntry(entry),
      });
    } catch (error) {
      if (isDuplicateIdempotencyError(error)) {
        const key =
          (req.body && typeof req.body.idempotencyKey === 'string' && req.body.idempotencyKey.trim()) ||
          (typeof req.headers['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
          '';
        const existing = key ? await ManualRevenueEntry.findOne({ idempotencyKey: key }).lean() : null;
        if (existing) {
          const existingAmount = Math.round(Number(existing.amount) * 100) / 100;
          const existingMethod =
            typeof existing.paymentMethod === 'string'
              ? existing.paymentMethod.trim().toUpperCase()
              : '';
          const existingDescription =
            typeof existing.description === 'string' ? existing.description.trim() : '';

          if (
            existingAmount !== amount ||
            existingMethod !== paymentMethod ||
            existingDescription !== description
          ) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key already used for a different payload.',
            });
          }
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate submission ignored; existing entry returned.',
            data: formatEntry(existing),
          });
        }
        return next(error);
      }
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/manual-revenue/:id
   * Correct an ACTIVE offline revenue entry with mandatory reason and audit history
   */
  static async correctEntry(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid manual revenue entry ID.',
        });
      }

      const body = req.body || {};
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!reason) {
        return res.status(400).json({
          success: false,
          message: 'A correction reason is required.',
        });
      }
      if (reason.length > 300) {
        return res.status(400).json({
          success: false,
          message: 'Correction reason cannot exceed 300 characters.',
        });
      }

      const existing = await ManualRevenueEntry.findById(id);
      if (!existing) {
        return res.status(404).json({
          success: false,
          message: 'Manual revenue entry not found.',
        });
      }

      if (existing.status === 'VOIDED') {
        return res.status(400).json({
          success: false,
          message: 'Voided entries cannot be corrected.',
        });
      }

      const updates = {};
      const previousValues = {};

      if (body.amount !== undefined) {
        const amount = parsePaiseSafeAmount(body.amount);
        if (amount === null) {
          return res.status(400).json({
            success: false,
            message: 'Amount must be a finite number greater than zero.',
          });
        }
        previousValues.amount = existing.amount;
        updates.amount = amount;
      }

      if (body.saleDate !== undefined) {
        const saleDate = parseSaleDate(body.saleDate);
        if (!saleDate || body.saleDate === '' || body.saleDate === null) {
          return res.status(400).json({
            success: false,
            message: 'Invalid saleDate provided.',
          });
        }
        previousValues.saleDate = existing.saleDate;
        updates.saleDate = saleDate;
      }

      if (body.paymentMethod !== undefined) {
        const paymentMethod =
          typeof body.paymentMethod === 'string' ? body.paymentMethod.trim().toUpperCase() : '';
        if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod)) {
          return res.status(400).json({
            success: false,
            message: `Invalid paymentMethod. Allowed: ${ALLOWED_PAYMENT_METHODS.join(', ')}.`,
          });
        }
        previousValues.paymentMethod = existing.paymentMethod;
        updates.paymentMethod = paymentMethod;
      }

      if (body.description !== undefined) {
        const description = typeof body.description === 'string' ? body.description.trim() : '';
        if (!description || description.length > 250) {
          return res.status(400).json({
            success: false,
            message: 'Description must be between 1 and 250 characters.',
          });
        }
        previousValues.description = existing.description;
        updates.description = description;
      }

      if (body.referenceNumber !== undefined) {
        previousValues.referenceNumber = existing.referenceNumber;
        updates.referenceNumber =
          typeof body.referenceNumber === 'string' ? body.referenceNumber.trim().slice(0, 100) : '';
      }

      if (body.customerName !== undefined) {
        previousValues.customerName = existing.customerName;
        updates.customerName =
          typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
      }

      if (body.customerPhone !== undefined) {
        previousValues.customerPhone = existing.customerPhone;
        updates.customerPhone =
          typeof body.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 20) : '';
      }

      if (body.notes !== undefined) {
        previousValues.notes = existing.notes;
        updates.notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({
          success: false,
          message: 'No valid fields provided for correction.',
        });
      }

      const actorId = req.user.id;
      const versionFilter = typeof existing.__v === 'number' ? { __v: existing.__v } : {};

      const updated = await ManualRevenueEntry.findOneAndUpdate(
        {
          _id: id,
          status: 'ACTIVE',
          ...versionFilter,
        },
        {
          $set: {
            ...updates,
            updatedBy: actorId,
          },
          $inc: { __v: 1 },
          $push: {
            auditTrail: {
              action: 'CORRECTED',
              actor: actorId,
              timestamp: new Date(),
              reason,
              previousValues,
            },
          },
        },
        { new: true, runValidators: true }
      );

      if (!updated) {
        return res.status(409).json({
          success: false,
          message: 'Entry was modified concurrently or voided. Please refresh and try again.',
        });
      }

      await redisDelPattern('cache:admin:dashboard:*').catch(() => {});

      return res.status(200).json({
        success: true,
        message: 'Manual revenue entry corrected successfully.',
        data: formatEntry(updated),
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/manual-revenue/:id/void
   * Void an ACTIVE offline revenue entry with mandatory reason (never deletes)
   */
  static async voidEntry(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid manual revenue entry ID.',
        });
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) {
        return res.status(400).json({
          success: false,
          message: 'A void reason is required.',
        });
      }
      if (reason.length > 300) {
        return res.status(400).json({
          success: false,
          message: 'Void reason cannot exceed 300 characters.',
        });
      }

      const actorId = req.user.id;
      const now = new Date();

      const voided = await ManualRevenueEntry.findOneAndUpdate(
        { _id: id, status: 'ACTIVE' },
        {
          $set: {
            status: 'VOIDED',
            voidedBy: actorId,
            voidedAt: now,
            voidReason: reason,
            updatedBy: actorId,
          },
          $inc: { __v: 1 },
          $push: {
            auditTrail: {
              action: 'VOIDED',
              actor: actorId,
              timestamp: now,
              reason,
              previousValues: { status: 'ACTIVE' },
            },
          },
        },
        { new: true }
      );

      if (!voided) {
        const existing = await ManualRevenueEntry.findById(id).select('status').lean();
        if (!existing) {
          return res.status(404).json({
            success: false,
            message: 'Manual revenue entry not found.',
          });
        }
        return res.status(400).json({
          success: false,
          message: 'Manual revenue entry is already voided.',
        });
      }

      await redisDelPattern('cache:admin:dashboard:*').catch(() => {});

      return res.status(200).json({
        success: true,
        message: 'Manual revenue entry voided successfully.',
        data: formatEntry(voided),
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = AdminManualRevenueController;

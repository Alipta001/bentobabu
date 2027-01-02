const crypto = require('crypto');
const mongoose = require('mongoose');
const { MaterialItem, MaterialStockLog, Supplier, Purchase, OutflowPayment, Expense } = require('../models');
const { MATERIAL_CATEGORIES, MATERIAL_UNITS } = require('../models/MaterialItem');
const { OUTFLOW_PAYMENT_METHODS } = require('../models/OutflowPayment');

const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
const fromPaise = (paise) => Math.round(Number(paise) || 0) / 100;
const roundCurrency = (val) => fromPaise(toPaise(val));
const roundQty = (val) => Math.round((Number(val) || 0) * 1000) / 1000;
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isReplicaSetSupported() {
  try {
    const topoType = mongoose.connection?.client?.topology?.description?.type;
    return topoType === 'ReplicaSetWithPrimary' || topoType === 'Sharded';
  } catch {
    return false;
  }
}

function parsePositiveNumber(raw, allowZero = false) {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  if (allowZero ? num < 0 : num <= 0) return null;
  return num;
}

function parseOptionalDate(raw) {
  if (raw === undefined || raw === null || raw === '') return new Date();
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function computePaymentStatus(totalPaise, paidPaise) {
  if (totalPaise <= 0 || paidPaise >= totalPaise) return 'PAID';
  if (paidPaise > 0) return 'PARTIALLY_PAID';
  return 'UNPAID';
}

function formatPurchase(doc) {
  if (!doc) return null;
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  if (obj._id && !obj.id) {
    obj.id = obj._id.toString();
    delete obj._id;
  }
  const totalPaise = toPaise(obj.totalAmount);
  const paidPaise = toPaise(obj.paidAmount);
  obj.outstandingAmount = obj.status === 'VOIDED' ? 0 : fromPaise(Math.max(0, totalPaise - paidPaise));
  return obj;
}

function normalizePurchaseIdempotencyPayload({
  body,
  materialItemId,
  supplierId,
  quantity,
  unitPrice,
  initialPayPaise,
  initialPayMethod,
  initialPayRef,
}) {
  const rawDate = body.purchaseDate;
  let normalizedDate = null;
  if (rawDate !== undefined && rawDate !== null && String(rawDate).trim() !== '') {
    const d = new Date(rawDate);
    if (!Number.isNaN(d.getTime())) {
      normalizedDate = d.toISOString();
    }
  }
  return {
    itemName: typeof body.itemName === 'string' ? body.itemName.trim() : '',
    category: typeof body.category === 'string' ? body.category.trim().toUpperCase() : '',
    quantity: roundQty(quantity),
    unit: typeof body.unit === 'string' ? body.unit.trim() : '',
    unitPricePaise: toPaise(unitPrice),
    materialItemId: materialItemId || null,
    supplierId: supplierId || null,
    supplierNameSnapshot:
      typeof body.supplierNameSnapshot === 'string' ? body.supplierNameSnapshot.trim().slice(0, 150) : '',
    purchaseDate: normalizedDate,
    notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
    receiptUrl: typeof body.receiptUrl === 'string' ? body.receiptUrl.trim().slice(0, 500) : '',
    initialPayment:
      initialPayPaise > 0
        ? {
            amountPaise: initialPayPaise,
            paymentMethod: initialPayMethod || '',
            referenceNumber: initialPayRef || '',
          }
        : null,
  };
}

function buildPurchaseIdempotencyFingerprint(normalized) {
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function isPurchaseIdempotencyMatch(existing, normalized, fingerprint) {
  if (!existing) return false;
  if (existing.idempotencyFingerprint) {
    return existing.idempotencyFingerprint === fingerprint;
  }
  const existingMatId = existing.materialItem ? existing.materialItem.toString() : null;
  const existingSupId = existing.supplier ? existing.supplier.toString() : null;
  const reqPayPaise = normalized.initialPayment ? normalized.initialPayment.amountPaise : 0;
  return (
    roundQty(existing.quantity) === normalized.quantity &&
    toPaise(existing.unitPrice) === normalized.unitPricePaise &&
    existingMatId === normalized.materialItemId &&
    existingSupId === normalized.supplierId &&
    (!normalized.category || existing.category === normalized.category) &&
    (!normalized.itemName || existing.itemName === normalized.itemName) &&
    (!normalized.unit || existing.unit === normalized.unit) &&
    (existing.notes || '') === normalized.notes &&
    (existing.receiptUrl || '') === normalized.receiptUrl &&
    toPaise(existing.paidAmount || 0) === reqPayPaise
  );
}

class AdminPurchaseController {
  /**
   * GET /api/v1/admin/finance/purchases
   */
  static async listPurchases(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const { search, startDate, endDate, supplierId, materialItemId, paymentStatus, status } = req.query;

      const filter = {};
      if (status === 'VOIDED') filter.status = 'VOIDED';
      else if (status === 'ALL') {
        // include both
      } else {
        filter.status = 'ACTIVE';
      }

      if (typeof search === 'string' && search.trim()) {
        const regex = { $regex: escapeRegex(search.trim()), $options: 'i' };
        filter.$or = [{ itemName: regex }, { supplierNameSnapshot: regex }, { notes: regex }];
      }

      if (supplierId) {
        if (!mongoose.Types.ObjectId.isValid(supplierId)) {
          return res.status(400).json({ success: false, message: 'Invalid supplierId.' });
        }
        filter.supplier = new mongoose.Types.ObjectId(supplierId);
      }

      if (materialItemId) {
        if (!mongoose.Types.ObjectId.isValid(materialItemId)) {
          return res.status(400).json({ success: false, message: 'Invalid materialItemId.' });
        }
        filter.materialItem = new mongoose.Types.ObjectId(materialItemId);
      }

      if (paymentStatus && paymentStatus !== 'ALL') {
        const ps = String(paymentStatus).trim().toUpperCase();
        if (!['UNPAID', 'PARTIALLY_PAID', 'PAID'].includes(ps)) {
          return res.status(400).json({ success: false, message: 'Invalid paymentStatus filter.' });
        }
        filter.paymentStatus = ps;
      }

      if (startDate || endDate) {
        filter.purchaseDate = {};
        if (startDate) {
          const s = new Date(startDate);
          if (Number.isNaN(s.getTime())) {
            return res.status(400).json({ success: false, message: 'Invalid startDate.' });
          }
          filter.purchaseDate.$gte = s;
        }
        if (endDate) {
          const e = new Date(endDate);
          if (Number.isNaN(e.getTime())) {
            return res.status(400).json({ success: false, message: 'Invalid endDate.' });
          }
          if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
            e.setUTCHours(23, 59, 59, 999);
          }
          filter.purchaseDate.$lte = e;
        }
      }

      const summaryMatch = { ...filter, status: 'ACTIVE' };

      const [purchases, total, summaryAgg] = await Promise.all([
        Purchase.find(filter)
          .populate('supplier', 'name isActive')
          .populate('materialItem', 'name unit isActive')
          .sort({ purchaseDate: -1, createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Purchase.countDocuments(filter),
        Purchase.aggregate([
          { $match: summaryMatch },
          {
            $group: {
              _id: null,
              totalCount: { $sum: 1 },
              totalAmount: { $sum: '$totalAmount' },
              totalPaidAmount: { $sum: '$paidAmount' },
            },
          },
        ]),
      ]);

      const stats = summaryAgg[0] || {};
      const totalAmount = roundCurrency(stats.totalAmount || 0);
      const totalPaidAmount = roundCurrency(stats.totalPaidAmount || 0);
      const totalOutstandingAmount = fromPaise(Math.max(0, toPaise(totalAmount) - toPaise(totalPaidAmount)));

      return res.status(200).json({
        success: true,
        data: {
          purchases: purchases.map(formatPurchase),
          summary: {
            totalCount: stats.totalCount || 0,
            totalAmount,
            totalPaidAmount,
            totalOutstandingAmount,
          },
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/purchases
   */
  static async createPurchase(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required for purchase creation. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const body = req.body || {};
      const materialItemId = body.materialItemId ? String(body.materialItemId).trim() : null;
      const supplierId = body.supplierId ? String(body.supplierId).trim() : null;

      if (materialItemId && !mongoose.Types.ObjectId.isValid(materialItemId)) {
        return res.status(400).json({ success: false, message: 'Invalid materialItemId.' });
      }
      if (supplierId && !mongoose.Types.ObjectId.isValid(supplierId)) {
        return res.status(400).json({ success: false, message: 'Invalid supplierId.' });
      }

      const rawQty = parsePositiveNumber(body.quantity, false);
      if (rawQty === null) {
        return res.status(400).json({ success: false, message: 'Quantity must be a positive number.' });
      }
      const quantity = roundQty(rawQty);

      const rawUnitPrice = parsePositiveNumber(body.unitPrice, true);
      if (rawUnitPrice === null) {
        return res.status(400).json({ success: false, message: 'unitPrice must be a non-negative number.' });
      }
      const unitPrice = roundCurrency(rawUnitPrice);
      const totalPaise = Math.round(quantity * toPaise(unitPrice));
      const totalAmount = fromPaise(totalPaise);

      const purchaseDate = parseOptionalDate(body.purchaseDate);
      if (!purchaseDate) {
        return res.status(400).json({ success: false, message: 'Invalid purchaseDate provided.' });
      }

      const idempotencyKey =
        (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
        (typeof req.headers?.['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
        null;

      // Validate optional initialPayment before idempotency check so full payload is fingerprinted
      let initialPayPaise = 0;
      let initialPayMethod = null;
      let initialPayRef = '';
      let initialPayNotes = '';
      let initialPayDate = purchaseDate;
      if (body.initialPayment && body.initialPayment.amount !== undefined && Number(body.initialPayment.amount) > 0) {
        const rawPay = parsePositiveNumber(body.initialPayment.amount, false);
        if (rawPay === null) {
          return res.status(400).json({ success: false, message: 'Initial payment amount must be positive.' });
        }
        initialPayPaise = toPaise(rawPay);
        if (initialPayPaise > totalPaise) {
          return res.status(400).json({
            success: false,
            message: 'Initial payment amount cannot exceed total purchase amount.',
          });
        }
        initialPayMethod =
          typeof body.initialPayment.paymentMethod === 'string'
            ? body.initialPayment.paymentMethod.trim().toUpperCase()
            : '';
        if (!OUTFLOW_PAYMENT_METHODS.includes(initialPayMethod)) {
          return res.status(400).json({
            success: false,
            message: `Invalid initial payment method. Allowed: ${OUTFLOW_PAYMENT_METHODS.join(', ')}.`,
          });
        }
        initialPayRef =
          typeof body.initialPayment.referenceNumber === 'string'
            ? body.initialPayment.referenceNumber.trim().slice(0, 100)
            : '';
        initialPayNotes =
          typeof body.initialPayment.notes === 'string'
            ? body.initialPayment.notes.trim().slice(0, 300)
            : '';
        if (body.initialPayment.paymentDate) {
          const pd = parseOptionalDate(body.initialPayment.paymentDate);
          if (!pd) {
            return res.status(400).json({ success: false, message: 'Invalid initialPayment.paymentDate.' });
          }
          initialPayDate = pd;
        }
      }

      const normalizedIdemPayload = normalizePurchaseIdempotencyPayload({
        body,
        materialItemId,
        supplierId,
        quantity,
        unitPrice,
        initialPayPaise,
        initialPayMethod,
        initialPayRef,
      });
      const idempotencyFingerprint = idempotencyKey
        ? buildPurchaseIdempotencyFingerprint(normalizedIdemPayload)
        : null;

      if (idempotencyKey) {
        const existingPurchase = await Purchase.findOne({ idempotencyKey }).lean();
        if (existingPurchase) {
          if (!isPurchaseIdempotencyMatch(existingPurchase, normalizedIdemPayload, idempotencyFingerprint)) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key was already used with a different purchase payload.',
            });
          }
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate purchase request detected; returning existing purchase.',
            data: formatPurchase(existingPurchase),
          });
        }
      }

      const session = await mongoose.startSession();
      session.startTransaction();

      try {
        let supplierDoc = null;
        if (supplierId) {
          supplierDoc = await Supplier.findById(supplierId).session(session).lean();
          if (!supplierDoc) {
            await session.abortTransaction();
            session.endSession();
            return res.status(404).json({ success: false, message: 'Supplier not found.' });
          }
          if (!supplierDoc.isActive) {
            await session.abortTransaction();
            session.endSession();
            return res.status(400).json({
              success: false,
              message: 'Cannot record a purchase against an inactive supplier.',
            });
          }
        }

        let materialDoc = null;
        if (materialItemId) {
          materialDoc = await MaterialItem.findById(materialItemId).session(session).lean();
          if (!materialDoc) {
            await session.abortTransaction();
            session.endSession();
            return res.status(404).json({ success: false, message: 'Material item not found.' });
          }
          if (!materialDoc.isActive) {
            await session.abortTransaction();
            session.endSession();
            return res.status(400).json({
              success: false,
              message: 'Cannot record a purchase for an inactive material.',
            });
          }
        }

        const unit = materialDoc
          ? body.unit
            ? String(body.unit).trim()
            : materialDoc.unit
          : typeof body.unit === 'string'
            ? body.unit.trim()
            : '';

        if (!MATERIAL_UNITS.includes(unit)) {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: `Invalid unit. Allowed: ${MATERIAL_UNITS.join(', ')}.`,
          });
        }
        if (materialDoc && unit !== materialDoc.unit) {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: `Unit mismatch: material "${materialDoc.name}" uses "${materialDoc.unit}", got "${unit}".`,
          });
        }

        const category = materialDoc
          ? body.category
            ? String(body.category).trim().toUpperCase()
            : materialDoc.category
          : typeof body.category === 'string'
            ? body.category.trim().toUpperCase()
            : '';

        if (!MATERIAL_CATEGORIES.includes(category)) {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: `Invalid category. Allowed: ${MATERIAL_CATEGORIES.join(', ')}.`,
          });
        }

        const itemName = materialDoc
          ? typeof body.itemName === 'string' && body.itemName.trim()
            ? body.itemName.trim()
            : materialDoc.name
          : typeof body.itemName === 'string'
            ? body.itemName.trim()
            : '';

        if (!itemName || itemName.length > 150) {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: 'Item name is required and cannot exceed 150 characters.',
          });
        }

        const adminId = req.user.id;
        const purchaseId = new mongoose.Types.ObjectId();
        let stockLogId = null;

        if (materialDoc) {
          const existingStock = roundQty(materialDoc.currentStock);
          const existingAvgCost = roundCurrency(materialDoc.avgUnitCost);
          const newStock = roundQty(existingStock + quantity);
          const existingValuePaise = Math.round(existingStock * toPaise(existingAvgCost));
          const newAvgUnitCost =
            newStock > 0 ? Math.round((existingValuePaise + totalPaise) / newStock) / 100 : 0;

          const newTotalPurchasedQty = roundQty((Number(materialDoc.totalPurchasedQty) || 0) + quantity);
          const newTotalPurchasedValue = fromPaise(
            toPaise(materialDoc.totalPurchasedValue || 0) + totalPaise
          );

          await MaterialItem.findByIdAndUpdate(
            materialDoc._id,
            {
              $set: {
                currentStock: newStock,
                totalPurchasedQty: newTotalPurchasedQty,
                totalPurchasedValue: newTotalPurchasedValue,
                avgUnitCost: newAvgUnitCost,
                updatedBy: adminId,
              },
            },
            { session, returnDocument: 'after' }
          );

          const [createdLog] = await MaterialStockLog.create(
            [
              {
                materialItem: materialDoc._id,
                movementType: 'PURCHASE',
                quantityChange: quantity,
                previousStock: existingStock,
                newStock,
                unitCost: unitPrice,
                totalCost: totalAmount,
                movementDate: purchaseDate,
                reason: `Purchase recorded (${quantity} ${unit} @ ₹${unitPrice})`,
                referenceType: 'PURCHASE',
                referenceId: purchaseId,
                admin: adminId,
              },
            ],
            { session }
          );
          stockLogId = createdLog._id;
        }

        const paidAmount = fromPaise(initialPayPaise);
        const paymentStatus = computePaymentStatus(totalPaise, initialPayPaise);
        const supplierNameSnapshot = supplierDoc
          ? supplierDoc.name
          : typeof body.supplierNameSnapshot === 'string'
            ? body.supplierNameSnapshot.trim().slice(0, 150)
            : '';

        const [createdPurchase] = await Purchase.create(
          [
            {
              _id: purchaseId,
              itemName,
              materialItem: materialDoc ? materialDoc._id : null,
              category,
              quantity,
              unit,
              unitPrice,
              totalAmount,
              paidAmount,
              paymentStatus,
              purchaseDate,
              supplier: supplierDoc ? supplierDoc._id : null,
              supplierNameSnapshot,
              receiptUrl: typeof body.receiptUrl === 'string' ? body.receiptUrl.trim().slice(0, 500) : '',
              notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
              stockLogId,
              status: 'ACTIVE',
              ...(idempotencyKey ? { idempotencyKey, idempotencyFingerprint } : {}),
              auditTrail: [
                {
                  action: 'CREATED',
                  actor: adminId,
                  timestamp: new Date(),
                  reason: 'Purchase created',
                },
              ],
              createdBy: adminId,
            },
          ],
          { session }
        );

        if (initialPayPaise > 0) {
          await OutflowPayment.create(
            [
              {
                referenceType: 'PURCHASE',
                referenceId: purchaseId,
                amount: paidAmount,
                paymentMethod: initialPayMethod,
                paymentDate: initialPayDate,
                referenceNumber: initialPayRef,
                notes: initialPayNotes || 'Initial payment on purchase creation',
                status: 'ACTIVE',
                createdBy: adminId,
              },
            ],
            { session }
          );
        }

        await session.commitTransaction();
        session.endSession();

        return res.status(201).json({
          success: true,
          message: 'Purchase recorded successfully.',
          data: formatPurchase(createdPurchase),
        });
      } catch (error) {
        await session.abortTransaction().catch(() => {});
        session.endSession();
        if (error && error.code === 11000 && idempotencyKey) {
          const existingPurchase = await Purchase.findOne({ idempotencyKey }).lean();
          if (
            existingPurchase &&
            !isPurchaseIdempotencyMatch(existingPurchase, normalizedIdemPayload, idempotencyFingerprint)
          ) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key was already used with a different purchase payload.',
            });
          }
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate purchase request detected; returning existing purchase.',
            data: formatPurchase(existingPurchase),
          });
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/finance/purchases/:id
   */
  static async getPurchaseDetail(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid purchase ID.' });
      }

      const [purchase, payments] = await Promise.all([
        Purchase.findById(id)
          .populate('supplier', 'name phone email isActive')
          .populate('materialItem', 'name unit currentStock avgUnitCost isActive')
          .populate('createdBy', 'name email role')
          .populate('voidedBy', 'name email role')
          .populate('auditTrail.actor', 'name email role')
          .lean(),
        OutflowPayment.find({ referenceType: 'PURCHASE', referenceId: id })
          .populate('createdBy', 'name email')
          .populate('voidedBy', 'name email')
          .sort({ paymentDate: -1, createdAt: -1 })
          .lean(),
      ]);

      if (!purchase) {
        return res.status(404).json({ success: false, message: 'Purchase not found.' });
      }

      return res.status(200).json({
        success: true,
        data: {
          purchase: formatPurchase(purchase),
          payments: payments.map((p) => ({ ...p, id: p._id ? p._id.toString() : p.id })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/finance/purchases/:id
   * Controlled metadata editing only; prevents mutating quantity/price/material/supplier.
   */
  static async updatePurchase(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid purchase ID.' });
      }

      const body = req.body || {};
      const forbiddenFields = [
        'quantity',
        'unitPrice',
        'totalAmount',
        'materialItem',
        'materialItemId',
        'unit',
        'supplier',
        'supplierId',
        'paidAmount',
        'paymentStatus',
        'status',
      ];
      const attemptedForbidden = forbiddenFields.filter((f) => body[f] !== undefined);
      if (attemptedForbidden.length > 0) {
        return res.status(400).json({
          success: false,
          message: `Cannot directly edit ${attemptedForbidden.join(', ')}. Void this purchase and create a corrected entry instead.`,
        });
      }

      const existing = await Purchase.findById(id);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Purchase not found.' });
      }
      if (existing.status === 'VOIDED') {
        return res.status(400).json({ success: false, message: 'Cannot edit a voided purchase.' });
      }

      const previousValues = {};
      let changed = false;

      if (body.notes !== undefined) {
        const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
        if (notes !== existing.notes) {
          previousValues.notes = existing.notes;
          existing.notes = notes;
          changed = true;
        }
      }

      if (body.receiptUrl !== undefined) {
        const receiptUrl = typeof body.receiptUrl === 'string' ? body.receiptUrl.trim().slice(0, 500) : '';
        if (receiptUrl !== existing.receiptUrl) {
          previousValues.receiptUrl = existing.receiptUrl;
          existing.receiptUrl = receiptUrl;
          changed = true;
        }
      }

      if (body.purchaseDate !== undefined) {
        const pd = parseOptionalDate(body.purchaseDate);
        if (!pd) {
          return res.status(400).json({ success: false, message: 'Invalid purchaseDate.' });
        }
        if (pd.getTime() !== existing.purchaseDate.getTime()) {
          previousValues.purchaseDate = existing.purchaseDate;
          existing.purchaseDate = pd;
          changed = true;
        }
      }

      if (body.itemName !== undefined && !existing.materialItem) {
        const itemName = typeof body.itemName === 'string' ? body.itemName.trim() : '';
        if (!itemName || itemName.length > 150) {
          return res.status(400).json({
            success: false,
            message: 'itemName must be between 1 and 150 characters.',
          });
        }
        if (itemName !== existing.itemName) {
          previousValues.itemName = existing.itemName;
          existing.itemName = itemName;
          changed = true;
        }
      }

      if (!changed) {
        return res.status(400).json({ success: false, message: 'No valid changes provided.' });
      }

      const reason =
        typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim().slice(0, 300)
          : 'Metadata updated';

      existing.updatedBy = req.user.id;
      existing.auditTrail.push({
        action: 'CORRECTED',
        actor: req.user.id,
        timestamp: new Date(),
        reason,
        previousValues,
      });

      await existing.save();

      return res.status(200).json({
        success: true,
        message: 'Purchase updated successfully.',
        data: formatPurchase(existing),
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/purchases/:id/void
   */
  static async voidPurchase(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required to void purchases safely. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid purchase ID.' });
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason || reason.length > 300) {
        return res.status(400).json({
          success: false,
          message: 'A void reason (1–300 characters) is required.',
        });
      }

      const session = await mongoose.startSession();
      session.startTransaction();

      try {
        const purchase = await Purchase.findById(id).session(session);
        if (!purchase) {
          await session.abortTransaction();
          session.endSession();
          return res.status(404).json({ success: false, message: 'Purchase not found.' });
        }

        if (purchase.status === 'VOIDED') {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({ success: false, message: 'Purchase is already voided.' });
        }

        const adminId = req.user.id;
        const now = new Date();

        if (purchase.materialItem) {
          const material = await MaterialItem.findById(purchase.materialItem).session(session);
          if (!material) {
            await session.abortTransaction();
            session.endSession();
            return res.status(404).json({ success: false, message: 'Linked material item not found.' });
          }

          const currentStock = roundQty(material.currentStock);
          const purchaseQty = roundQty(purchase.quantity);

          if (currentStock < purchaseQty) {
            await session.abortTransaction();
            session.endSession();
            return res.status(409).json({
              success: false,
              message: `Cannot void purchase: current stock (${currentStock} ${material.unit}) is less than purchased quantity (${purchaseQty} ${material.unit}).`,
            });
          }

          if (purchase.stockLogId) {
            const purchaseLog = await MaterialStockLog.findById(purchase.stockLogId).session(session).lean();
            if (purchaseLog) {
              const laterMovement = await MaterialStockLog.exists({
                materialItem: material._id,
                _id: { $ne: purchaseLog._id },
                movementType: { $in: ['CONSUMPTION', 'WASTAGE', 'ADJUSTMENT'] },
                createdAt: { $gte: purchaseLog.createdAt },
              }).session(session);

              if (laterMovement) {
                await session.abortTransaction();
                session.endSession();
                return res.status(409).json({
                  success: false,
                  message:
                    'Cannot void purchase because stock consumption, wastage, or adjustment movements occurred after this purchase.',
                });
              }
            }
          }

          const remainingStock = roundQty(currentStock - purchaseQty);
          const currentValuePaise = Math.round(currentStock * toPaise(material.avgUnitCost));
          const purchaseTotalPaise = toPaise(purchase.totalAmount);
          const remainingValuePaise = Math.max(0, currentValuePaise - purchaseTotalPaise);
          const newAvgUnitCost =
            remainingStock > 0 ? Math.round(remainingValuePaise / remainingStock) / 100 : 0;

          const newTotalPurchasedQty = Math.max(
            0,
            roundQty((Number(material.totalPurchasedQty) || 0) - purchaseQty)
          );
          const newTotalPurchasedValue = fromPaise(
            Math.max(0, toPaise(material.totalPurchasedValue || 0) - purchaseTotalPaise)
          );

          await MaterialItem.findByIdAndUpdate(
            material._id,
            {
              $set: {
                currentStock: remainingStock,
                totalPurchasedQty: newTotalPurchasedQty,
                totalPurchasedValue: newTotalPurchasedValue,
                avgUnitCost: newAvgUnitCost,
                updatedBy: adminId,
              },
            },
            { session, returnDocument: 'after' }
          );

          await MaterialStockLog.create(
            [
              {
                materialItem: material._id,
                movementType: 'VOID_REVERSAL',
                quantityChange: -purchaseQty,
                previousStock: currentStock,
                newStock: remainingStock,
                unitCost: roundCurrency(purchase.unitPrice),
                totalCost: roundCurrency(purchase.totalAmount),
                movementDate: now,
                reason: `Voided purchase: ${reason}`,
                referenceType: 'PURCHASE',
                referenceId: purchase._id,
                admin: adminId,
              },
            ],
            { session }
          );
        }

        // Void any active linked payments
        const activePayments = await OutflowPayment.find({
          referenceType: 'PURCHASE',
          referenceId: purchase._id,
          status: 'ACTIVE',
        })
          .session(session)
          .lean();

        if (activePayments.length > 0) {
          await OutflowPayment.updateMany(
            { referenceType: 'PURCHASE', referenceId: purchase._id, status: 'ACTIVE' },
            {
              $set: {
                status: 'VOIDED',
                voidedAt: now,
                voidedBy: adminId,
                voidReason: `Purchase voided: ${reason}`.slice(0, 300),
              },
            },
            { session }
          );
        }

        const prevPaid = purchase.paidAmount;
        const prevPayStatus = purchase.paymentStatus;

        purchase.status = 'VOIDED';
        purchase.paidAmount = 0;
        purchase.paymentStatus = 'UNPAID';
        purchase.voidedAt = now;
        purchase.voidedBy = adminId;
        purchase.voidReason = reason;
        purchase.updatedBy = adminId;
        purchase.auditTrail.push({
          action: 'VOIDED',
          actor: adminId,
          timestamp: now,
          reason,
          previousValues: {
            paidAmount: prevPaid,
            paymentStatus: prevPayStatus,
            voidedPaymentsCount: activePayments.length,
          },
        });

        await purchase.save({ session });
        await session.commitTransaction();
        session.endSession();

        return res.status(200).json({
          success: true,
          message: 'Purchase voided successfully.',
          data: formatPurchase(purchase),
        });
      } catch (error) {
        await session.abortTransaction().catch(() => {});
        session.endSession();
        throw error;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/finance/purchases/:id/payments
   */
  static async listPurchasePayments(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid purchase ID.' });
      }

      const purchase = await Purchase.findById(id).lean();
      if (!purchase) {
        return res.status(404).json({ success: false, message: 'Purchase not found.' });
      }

      const payments = await OutflowPayment.find({
        referenceType: 'PURCHASE',
        referenceId: id,
      })
        .populate('createdBy', 'name email')
        .populate('voidedBy', 'name email')
        .sort({ paymentDate: -1, createdAt: -1 })
        .lean();

      return res.status(200).json({
        success: true,
        data: {
          purchase: formatPurchase(purchase),
          payments: payments.map((p) => ({ ...p, id: p._id ? p._id.toString() : p.id })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/purchases/:id/payments
   */
  static async recordPurchasePayment(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required to record supplier payments safely. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid purchase ID.' });
      }

      const body = req.body || {};
      const rawAmount = parsePositiveNumber(body.amount, false);
      if (rawAmount === null) {
        return res.status(400).json({ success: false, message: 'Payment amount must be greater than 0.' });
      }
      const payPaise = toPaise(rawAmount);
      const amount = fromPaise(payPaise);

      const paymentMethod =
        typeof body.paymentMethod === 'string' ? body.paymentMethod.trim().toUpperCase() : '';
      if (!OUTFLOW_PAYMENT_METHODS.includes(paymentMethod)) {
        return res.status(400).json({
          success: false,
          message: `Invalid payment method. Allowed: ${OUTFLOW_PAYMENT_METHODS.join(', ')}.`,
        });
      }

      const paymentDate = parseOptionalDate(body.paymentDate);
      if (!paymentDate) {
        return res.status(400).json({ success: false, message: 'Invalid paymentDate.' });
      }

      const idempotencyKey =
        (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
        (typeof req.headers?.['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
        null;

      if (idempotencyKey) {
        const existingPay = await OutflowPayment.findOne({ referenceId: id, idempotencyKey }).lean();
        if (existingPay) {
          if (toPaise(existingPay.amount) !== payPaise || existingPay.paymentMethod !== paymentMethod) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key was already used with a different payment payload.',
            });
          }
          const purchase = await Purchase.findById(id).lean();
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate payment request detected; returning existing payment.',
            data: {
              purchase: formatPurchase(purchase),
              payment: { ...existingPay, id: existingPay._id?.toString() },
            },
          });
        }
      }

      const session = await mongoose.startSession();
      session.startTransaction();

      try {
        const purchase = await Purchase.findById(id).session(session);
        if (!purchase) {
          await session.abortTransaction();
          session.endSession();
          return res.status(404).json({ success: false, message: 'Purchase not found.' });
        }

        if (purchase.status === 'VOIDED') {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: 'Cannot record payment against a voided purchase.',
          });
        }

        const activePayments = await OutflowPayment.find({
          referenceType: 'PURCHASE',
          referenceId: purchase._id,
          status: 'ACTIVE',
        })
          .session(session)
          .lean();

        const currentPaidPaise = activePayments.reduce((sum, p) => sum + toPaise(p.amount), 0);
        const totalPaise = toPaise(purchase.totalAmount);
        const outstandingPaise = Math.max(0, totalPaise - currentPaidPaise);

        if (payPaise > outstandingPaise) {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: `Payment (₹${amount}) exceeds outstanding balance (₹${fromPaise(outstandingPaise)}).`,
          });
        }

        const adminId = req.user.id;
        const [createdPayment] = await OutflowPayment.create(
          [
            {
              referenceType: 'PURCHASE',
              referenceId: purchase._id,
              amount,
              paymentMethod,
              paymentDate,
              referenceNumber:
                typeof body.referenceNumber === 'string' ? body.referenceNumber.trim().slice(0, 100) : '',
              notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '',
              status: 'ACTIVE',
              ...(idempotencyKey ? { idempotencyKey } : {}),
              createdBy: adminId,
            },
          ],
          { session }
        );

        const newPaidPaise = currentPaidPaise + payPaise;
        purchase.paidAmount = fromPaise(newPaidPaise);
        purchase.paymentStatus = computePaymentStatus(totalPaise, newPaidPaise);
        purchase.updatedBy = adminId;
        purchase.auditTrail.push({
          action: 'PAYMENT_RECORDED',
          actor: adminId,
          timestamp: new Date(),
          reason: `Payment ₹${amount} (${paymentMethod})`,
        });

        await purchase.save({ session });
        await session.commitTransaction();
        session.endSession();

        return res.status(201).json({
          success: true,
          message: 'Payment recorded successfully.',
          data: {
            purchase: formatPurchase(purchase),
            payment: createdPayment,
          },
        });
      } catch (error) {
        await session.abortTransaction().catch(() => {});
        session.endSession();
        if (error && error.code === 11000 && idempotencyKey) {
          const existingPay = await OutflowPayment.findOne({ referenceId: id, idempotencyKey }).lean();
          if (existingPay && (toPaise(existingPay.amount) !== payPaise || existingPay.paymentMethod !== paymentMethod)) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key was already used with a different payment payload.',
            });
          }
          const purchase = await Purchase.findById(id).lean();
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate payment request detected; returning existing payment.',
            data: {
              purchase: formatPurchase(purchase),
              payment: existingPay,
            },
          });
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/payments/:paymentId/void
   */
  static async voidPurchasePayment(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required to void supplier payments safely. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const { paymentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(paymentId)) {
        return res.status(400).json({ success: false, message: 'Invalid payment ID.' });
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason || reason.length > 300) {
        return res.status(400).json({
          success: false,
          message: 'A void reason (1–300 characters) is required.',
        });
      }

      const session = await mongoose.startSession();
      session.startTransaction();

      try {
        const payment = await OutflowPayment.findById(paymentId).session(session);
        if (!payment) {
          await session.abortTransaction();
          session.endSession();
          return res.status(404).json({ success: false, message: 'Payment record not found.' });
        }

        if (payment.status === 'VOIDED') {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({ success: false, message: 'Payment is already voided.' });
        }

        const adminId = req.user.id;
        const now = new Date();

        payment.status = 'VOIDED';
        payment.voidedAt = now;
        payment.voidedBy = adminId;
        payment.voidReason = reason;
        await payment.save({ session });

        if (payment.referenceType === 'EXPENSE') {
          const expense = await Expense.findById(payment.referenceId).session(session);
          if (!expense) {
            await session.abortTransaction();
            session.endSession();
            return res.status(404).json({ success: false, message: 'Linked expense not found.' });
          }

          const remainingActive = await OutflowPayment.find({
            referenceType: 'EXPENSE',
            referenceId: expense._id,
            status: 'ACTIVE',
          })
            .session(session)
            .lean();

          const newPaidPaise = remainingActive.reduce((sum, p) => sum + toPaise(p.amount), 0);
          expense.paidAmountPaise = newPaidPaise;
          expense.paymentStatus = computePaymentStatus(expense.amountPaise, newPaidPaise);
          expense.updatedBy = adminId;
          expense.auditTrail.push({
            action: 'PAYMENT_VOIDED',
            actor: adminId,
            timestamp: now,
            reason: `Voided payment ₹${payment.amount}: ${reason}`,
          });

          await expense.save({ session });
          await session.commitTransaction();
          session.endSession();

          const { formatExpense } = require('./adminExpenseController');
          return res.status(200).json({
            success: true,
            message: 'Payment voided successfully.',
            data: {
              expense: formatExpense(expense),
              payment,
            },
          });
        }

        const purchase = await Purchase.findById(payment.referenceId).session(session);
        if (!purchase) {
          await session.abortTransaction();
          session.endSession();
          return res.status(404).json({ success: false, message: 'Linked purchase not found.' });
        }

        const remainingActive = await OutflowPayment.find({
          referenceType: 'PURCHASE',
          referenceId: purchase._id,
          status: 'ACTIVE',
        })
          .session(session)
          .lean();

        const newPaidPaise = remainingActive.reduce((sum, p) => sum + toPaise(p.amount), 0);
        const totalPaise = toPaise(purchase.totalAmount);

        purchase.paidAmount = fromPaise(newPaidPaise);
        purchase.paymentStatus = computePaymentStatus(totalPaise, newPaidPaise);
        purchase.updatedBy = adminId;
        purchase.auditTrail.push({
          action: 'PAYMENT_VOIDED',
          actor: adminId,
          timestamp: now,
          reason: `Voided payment ₹${payment.amount}: ${reason}`,
        });

        await purchase.save({ session });
        await session.commitTransaction();
        session.endSession();

        return res.status(200).json({
          success: true,
          message: 'Payment voided successfully.',
          data: {
            purchase: formatPurchase(purchase),
            payment,
          },
        });
      } catch (error) {
        await session.abortTransaction().catch(() => {});
        session.endSession();
        throw error;
      }
    } catch (error) {
      next(error);
    }
  }
}

module.exports = AdminPurchaseController;

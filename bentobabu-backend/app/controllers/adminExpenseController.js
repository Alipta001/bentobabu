const crypto = require('crypto');
const mongoose = require('mongoose');
const { Expense, OutflowPayment, Supplier } = require('../models');
const { EXPENSE_CATEGORIES } = require('../models/Expense');
const { OUTFLOW_PAYMENT_METHODS } = require('../models/OutflowPayment');

const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
const fromPaise = (paise) => Math.round(Number(paise) || 0) / 100;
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

function isValidReceiptUrl(url) {
  if (!url) return true;
  return /^https?:\/\/.+/i.test(url);
}

function computePaymentStatus(amountPaise, paidPaise) {
  if (amountPaise <= 0 || paidPaise >= amountPaise) return 'PAID';
  if (paidPaise > 0) return 'PARTIALLY_PAID';
  return 'UNPAID';
}

function generateExpenseNumber(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `EXP-${y}${m}${d}-${rand}`;
}

function resolvePeriodRange(period, startDate, endDate) {
  const now = new Date();
  if (startDate || endDate) {
    const range = {};
    if (startDate) {
      const s = new Date(startDate);
      if (Number.isNaN(s.getTime())) return { error: 'Invalid startDate.' };
      range.$gte = s;
    }
    if (endDate) {
      const e = new Date(endDate);
      if (Number.isNaN(e.getTime())) return { error: 'Invalid endDate.' };
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
        e.setUTCHours(23, 59, 59, 999);
      }
      range.$lte = e;
    }
    return { range };
  }

  if (!period || period === 'all') return { range: null };

  const start = new Date(now);
  const end = new Date(now);
  end.setUTCHours(23, 59, 59, 999);

  if (period === 'today') {
    start.setUTCHours(0, 0, 0, 0);
  } else if (period === 'yesterday') {
    start.setUTCDate(start.getUTCDate() - 1);
    start.setUTCHours(0, 0, 0, 0);
    end.setUTCDate(end.getUTCDate() - 1);
    end.setUTCHours(23, 59, 59, 999);
  } else if (period === '7d') {
    start.setUTCDate(start.getUTCDate() - 6);
    start.setUTCHours(0, 0, 0, 0);
  } else if (period === '30d') {
    start.setUTCDate(start.getUTCDate() - 29);
    start.setUTCHours(0, 0, 0, 0);
  } else if (period === 'thisMonth') {
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
  } else if (period === 'lastMonth') {
    start.setUTCMonth(start.getUTCMonth() - 1, 1);
    start.setUTCHours(0, 0, 0, 0);
    end.setUTCDate(0);
    end.setUTCHours(23, 59, 59, 999);
  } else if (period === 'thisYear') {
    start.setUTCMonth(0, 1);
    start.setUTCHours(0, 0, 0, 0);
  } else {
    return { range: null };
  }

  return { range: { $gte: start, $lte: end } };
}

function formatExpense(doc) {
  if (!doc) return null;
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  if (obj._id && !obj.id) {
    obj.id = obj._id.toString();
    delete obj._id;
  }
  const amountPaise = Number(obj.amountPaise) || 0;
  const paidPaise = Number(obj.paidAmountPaise) || 0;
  const remainingPaise = obj.status === 'VOIDED' ? 0 : Math.max(0, amountPaise - paidPaise);
  obj.amount = fromPaise(amountPaise);
  obj.paidAmount = fromPaise(paidPaise);
  obj.remainingAmount = fromPaise(remainingPaise);
  obj.remainingAmountPaise = remainingPaise;
  return obj;
}

function normalizeExpenseIdempotencyPayload({
  body,
  title,
  category,
  amountPaise,
  supplierId,
  initialPayPaise,
  initialPayMethod,
  initialPayRef,
}) {
  const rawDate = body.expenseDate;
  let normalizedDate = null;
  if (rawDate !== undefined && rawDate !== null && String(rawDate).trim() !== '') {
    const d = new Date(rawDate);
    if (!Number.isNaN(d.getTime())) {
      normalizedDate = d.toISOString();
    }
  }
  return {
    title,
    category,
    description: typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '',
    amountPaise,
    expenseDate: normalizedDate,
    vendorName: typeof body.vendorName === 'string' ? body.vendorName.trim().slice(0, 150) : '',
    supplierId: supplierId || null,
    receiptUrl: typeof body.receiptUrl === 'string' ? body.receiptUrl.trim().slice(0, 500) : '',
    notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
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

function buildExpenseFingerprint(normalized) {
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function isExpenseIdempotencyMatch(existing, normalized, fingerprint) {
  if (!existing) return false;
  if (existing.idempotencyFingerprint) {
    return existing.idempotencyFingerprint === fingerprint;
  }
  const existingSupId = existing.supplierId ? existing.supplierId.toString() : null;
  const reqPayPaise = normalized.initialPayment ? normalized.initialPayment.amountPaise : 0;
  return (
    existing.title === normalized.title &&
    existing.category === normalized.category &&
    Number(existing.amountPaise) === normalized.amountPaise &&
    existingSupId === normalized.supplierId &&
    Number(existing.paidAmountPaise || 0) === reqPayPaise
  );
}

class AdminExpenseController {
  /**
   * GET /api/v1/admin/finance/expenses
   */
  static async listExpenses(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const { search, category, paymentStatus, status, supplierId, period, startDate, endDate } =
        req.query;

      const filter = {};
      if (status === 'VOIDED') filter.status = 'VOIDED';
      else if (status === 'ALL') {
        // include both
      } else {
        filter.status = 'ACTIVE';
      }

      if (typeof search === 'string' && search.trim()) {
        const regex = { $regex: escapeRegex(search.trim()), $options: 'i' };
        filter.$or = [
          { expenseNumber: regex },
          { title: regex },
          { description: regex },
          { vendorName: regex },
          { supplierNameSnapshot: regex },
          { notes: regex },
        ];
      }

      if (category && category !== 'ALL') {
        const cat = String(category).trim().toUpperCase();
        if (!EXPENSE_CATEGORIES.includes(cat)) {
          return res.status(400).json({ success: false, message: 'Invalid expense category filter.' });
        }
        filter.category = cat;
      }

      if (paymentStatus && paymentStatus !== 'ALL') {
        const ps = String(paymentStatus).trim().toUpperCase();
        if (!['UNPAID', 'PARTIALLY_PAID', 'PAID'].includes(ps)) {
          return res.status(400).json({ success: false, message: 'Invalid paymentStatus filter.' });
        }
        filter.paymentStatus = ps;
      }

      if (supplierId) {
        if (!mongoose.Types.ObjectId.isValid(supplierId)) {
          return res.status(400).json({ success: false, message: 'Invalid supplierId.' });
        }
        filter.supplierId = new mongoose.Types.ObjectId(supplierId);
      }

      const { range, error: rangeErr } = resolvePeriodRange(period, startDate, endDate);
      if (rangeErr) {
        return res.status(400).json({ success: false, message: rangeErr });
      }
      if (range) {
        filter.expenseDate = range;
      }

      const summaryMatch = { ...filter, status: 'ACTIVE' };

      const [expenses, total, summaryAgg] = await Promise.all([
        Expense.find(filter)
          .populate('supplierId', 'name isActive')
          .sort({ expenseDate: -1, createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Expense.countDocuments(filter),
        Expense.aggregate([
          { $match: summaryMatch },
          {
            $group: {
              _id: null,
              totalCount: { $sum: 1 },
              totalAmountPaise: { $sum: '$amountPaise' },
              totalPaidAmountPaise: { $sum: '$paidAmountPaise' },
            },
          },
        ]),
      ]);

      const stats = summaryAgg[0] || {};
      const totalAmountPaise = Number(stats.totalAmountPaise) || 0;
      const totalPaidAmountPaise = Number(stats.totalPaidAmountPaise) || 0;
      const totalOutstandingPaise = Math.max(0, totalAmountPaise - totalPaidAmountPaise);

      return res.status(200).json({
        success: true,
        data: {
          expenses: expenses.map(formatExpense),
          summary: {
            totalCount: stats.totalCount || 0,
            totalAmount: fromPaise(totalAmountPaise),
            totalPaidAmount: fromPaise(totalPaidAmountPaise),
            totalOutstandingAmount: fromPaise(totalOutstandingPaise),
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
   * POST /api/v1/admin/finance/expenses
   */
  static async createExpense(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required for expense creation. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const body = req.body || {};
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!title || title.length > 150) {
        return res.status(400).json({
          success: false,
          message: 'Expense title is required and cannot exceed 150 characters.',
        });
      }

      const category = typeof body.category === 'string' ? body.category.trim().toUpperCase() : '';
      if (!EXPENSE_CATEGORIES.includes(category)) {
        return res.status(400).json({
          success: false,
          message: `Invalid expense category. Allowed: ${EXPENSE_CATEGORIES.join(', ')}.`,
        });
      }

      const rawAmount = parsePositiveNumber(body.amount, false);
      if (rawAmount === null) {
        return res.status(400).json({
          success: false,
          message: 'Expense amount must be a positive number greater than 0.',
        });
      }
      const amountPaise = toPaise(rawAmount);
      if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Expense amount must be at least ₹0.01.',
        });
      }

      const expenseDate = parseOptionalDate(body.expenseDate);
      if (!expenseDate) {
        return res.status(400).json({ success: false, message: 'Invalid expenseDate provided.' });
      }

      const supplierId = body.supplierId ? String(body.supplierId).trim() : null;
      if (supplierId && !mongoose.Types.ObjectId.isValid(supplierId)) {
        return res.status(400).json({ success: false, message: 'Invalid supplierId.' });
      }

      const receiptUrl = typeof body.receiptUrl === 'string' ? body.receiptUrl.trim().slice(0, 500) : '';
      if (!isValidReceiptUrl(receiptUrl)) {
        return res.status(400).json({
          success: false,
          message: 'Receipt URL must be a valid HTTP or HTTPS URL.',
        });
      }

      const idempotencyKey =
        (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
        (typeof req.headers?.['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
        null;

      // Validate optional initialPayment before idempotency check
      let initialPayPaise = 0;
      let initialPayMethod = null;
      let initialPayRef = '';
      let initialPayNotes = '';
      let initialPayDate = expenseDate;

      if (body.initialPayment && body.initialPayment.amount !== undefined && Number(body.initialPayment.amount) > 0) {
        const rawPay = parsePositiveNumber(body.initialPayment.amount, false);
        if (rawPay === null) {
          return res.status(400).json({ success: false, message: 'Initial payment amount must be positive.' });
        }
        initialPayPaise = toPaise(rawPay);
        if (initialPayPaise <= 0) {
          return res.status(400).json({ success: false, message: 'Initial payment must be at least ₹0.01.' });
        }
        if (initialPayPaise > amountPaise) {
          return res.status(400).json({
            success: false,
            message: 'Initial payment amount cannot exceed total expense amount.',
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

      const normalizedIdem = normalizeExpenseIdempotencyPayload({
        body,
        title,
        category,
        amountPaise,
        supplierId,
        initialPayPaise,
        initialPayMethod,
        initialPayRef,
      });
      const idempotencyFingerprint = idempotencyKey ? buildExpenseFingerprint(normalizedIdem) : null;

      if (idempotencyKey) {
        const existingExpense = await Expense.findOne({ idempotencyKey }).lean();
        if (existingExpense) {
          if (!isExpenseIdempotencyMatch(existingExpense, normalizedIdem, idempotencyFingerprint)) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key was already used with a different expense payload.',
            });
          }
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate expense request detected; returning existing expense.',
            data: formatExpense(existingExpense),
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
              message: 'Cannot record an expense against an inactive supplier.',
            });
          }
        }

        const adminId = req.user.id;
        const expenseId = new mongoose.Types.ObjectId();
        const paymentStatus = computePaymentStatus(amountPaise, initialPayPaise);
        const supplierNameSnapshot = supplierDoc ? supplierDoc.name : '';
        const vendorName =
          typeof body.vendorName === 'string' && body.vendorName.trim()
            ? body.vendorName.trim().slice(0, 150)
            : supplierNameSnapshot;

        const [createdExpense] = await Expense.create(
          [
            {
              _id: expenseId,
              expenseNumber: generateExpenseNumber(expenseDate),
              title,
              category,
              description: typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '',
              amountPaise,
              paidAmountPaise: initialPayPaise,
              paymentStatus,
              expenseDate,
              vendorName,
              supplierId: supplierDoc ? supplierDoc._id : null,
              supplierNameSnapshot,
              receiptUrl,
              notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
              status: 'ACTIVE',
              ...(idempotencyKey ? { idempotencyKey, idempotencyFingerprint } : {}),
              auditTrail: [
                {
                  action: 'CREATED',
                  actor: adminId,
                  timestamp: new Date(),
                  reason: 'Expense recorded',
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
                referenceType: 'EXPENSE',
                referenceId: expenseId,
                amount: fromPaise(initialPayPaise),
                paymentMethod: initialPayMethod,
                paymentDate: initialPayDate,
                referenceNumber: initialPayRef,
                notes: initialPayNotes || 'Initial payment on expense creation',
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
          message: 'Expense recorded successfully.',
          data: formatExpense(createdExpense),
        });
      } catch (error) {
        await session.abortTransaction().catch(() => {});
        session.endSession();
        if (error && error.code === 11000 && idempotencyKey) {
          const existingExpense = await Expense.findOne({ idempotencyKey }).lean();
          if (
            existingExpense &&
            !isExpenseIdempotencyMatch(existingExpense, normalizedIdem, idempotencyFingerprint)
          ) {
            return res.status(409).json({
              success: false,
              message: 'Idempotency key was already used with a different expense payload.',
            });
          }
          if (existingExpense) {
            return res.status(200).json({
              success: true,
              duplicate: true,
              message: 'Duplicate expense request detected; returning existing expense.',
              data: formatExpense(existingExpense),
            });
          }
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/finance/expenses/:id
   */
  static async getExpenseDetail(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid expense ID.' });
      }

      const [expense, payments] = await Promise.all([
        Expense.findById(id)
          .populate('supplierId', 'name phone email isActive')
          .populate('createdBy', 'name email role')
          .populate('voidedBy', 'name email role')
          .populate('auditTrail.actor', 'name email role')
          .lean(),
        OutflowPayment.find({ referenceType: 'EXPENSE', referenceId: id })
          .populate('createdBy', 'name email')
          .populate('voidedBy', 'name email')
          .sort({ paymentDate: -1, createdAt: -1 })
          .lean(),
      ]);

      if (!expense) {
        return res.status(404).json({ success: false, message: 'Expense not found.' });
      }

      return res.status(200).json({
        success: true,
        data: {
          expense: formatExpense(expense),
          payments: payments.map((p) => ({ ...p, id: p._id ? p._id.toString() : p.id })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/finance/expenses/:id
   */
  static async updateExpense(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid expense ID.' });
      }

      const body = req.body || {};
      const forbiddenFields = [
        'paidAmount',
        'paidAmountPaise',
        'paymentStatus',
        'remainingAmount',
        'remainingAmountPaise',
        'status',
        'idempotencyKey',
        'idempotencyFingerprint',
        'auditTrail',
        'expenseNumber',
      ];
      const attemptedForbidden = forbiddenFields.filter((f) => body[f] !== undefined);
      if (attemptedForbidden.length > 0) {
        return res.status(400).json({
          success: false,
          message: `Cannot directly edit ${attemptedForbidden.join(', ')}.`,
        });
      }

      const hasAmountField = body.amount !== undefined;
      let nextAmountPaise = null;
      if (hasAmountField) {
        const rawAmount = parsePositiveNumber(body.amount, false);
        if (rawAmount === null) {
          return res.status(400).json({
            success: false,
            message: 'Expense amount must be a positive number.',
          });
        }
        nextAmountPaise = toPaise(rawAmount);
        if (nextAmountPaise <= 0) {
          return res.status(400).json({
            success: false,
            message: 'Expense amount must be at least ₹0.01.',
          });
        }
        if (!isReplicaSetSupported()) {
          return res.status(503).json({
            success: false,
            message:
              'Database transactions are required for expense amount edits. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
          });
        }
      }

      const session = hasAmountField ? await mongoose.startSession() : null;
      if (session) session.startTransaction();

      const abortAndEnd = async () => {
        if (session) {
          await session.abortTransaction().catch(() => {});
          session.endSession();
        }
      };

      try {
        const existing = session
          ? await Expense.findById(id).session(session)
          : await Expense.findById(id);
        if (!existing) {
          await abortAndEnd();
          return res.status(404).json({ success: false, message: 'Expense not found.' });
        }
        if (existing.status === 'VOIDED') {
          await abortAndEnd();
          return res.status(400).json({ success: false, message: 'Cannot edit a voided expense.' });
        }

        const previousValues = {};
        let changed = false;

        if (body.title !== undefined) {
          const title = typeof body.title === 'string' ? body.title.trim() : '';
          if (!title || title.length > 150) {
            await abortAndEnd();
            return res.status(400).json({
              success: false,
              message: 'Title must be between 1 and 150 characters.',
            });
          }
          if (title !== existing.title) {
            previousValues.title = existing.title;
            existing.title = title;
            changed = true;
          }
        }

        if (body.category !== undefined) {
          const category = typeof body.category === 'string' ? body.category.trim().toUpperCase() : '';
          if (!EXPENSE_CATEGORIES.includes(category)) {
            await abortAndEnd();
            return res.status(400).json({
              success: false,
              message: `Invalid category. Allowed: ${EXPENSE_CATEGORIES.join(', ')}.`,
            });
          }
          if (category !== existing.category) {
            previousValues.category = existing.category;
            existing.category = category;
            changed = true;
          }
        }

        if (body.description !== undefined) {
          const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
          if (description !== existing.description) {
            previousValues.description = existing.description;
            existing.description = description;
            changed = true;
          }
        }

        if (body.expenseDate !== undefined) {
          const ed = parseOptionalDate(body.expenseDate);
          if (!ed) {
            await abortAndEnd();
            return res.status(400).json({ success: false, message: 'Invalid expenseDate.' });
          }
          if (ed.getTime() !== existing.expenseDate.getTime()) {
            previousValues.expenseDate = existing.expenseDate;
            existing.expenseDate = ed;
            changed = true;
          }
        }

        if (body.vendorName !== undefined) {
          const vendorName = typeof body.vendorName === 'string' ? body.vendorName.trim().slice(0, 150) : '';
          if (vendorName !== existing.vendorName) {
            previousValues.vendorName = existing.vendorName;
            existing.vendorName = vendorName;
            changed = true;
          }
        }

        if (body.supplierId !== undefined) {
          const nextSupId = body.supplierId ? String(body.supplierId).trim() : null;
          const currSupId = existing.supplierId ? existing.supplierId.toString() : null;
          if (nextSupId !== currSupId) {
            if (nextSupId) {
              if (!mongoose.Types.ObjectId.isValid(nextSupId)) {
                await abortAndEnd();
                return res.status(400).json({ success: false, message: 'Invalid supplierId.' });
              }
              const supQuery = Supplier.findById(nextSupId);
              const sup = session ? await supQuery.session(session).lean() : await supQuery.lean();
              if (!sup) {
                await abortAndEnd();
                return res.status(404).json({ success: false, message: 'Supplier not found.' });
              }
              if (!sup.isActive) {
                await abortAndEnd();
                return res.status(400).json({
                  success: false,
                  message: 'Cannot link an inactive supplier.',
                });
              }
              previousValues.supplierId = existing.supplierId;
              previousValues.supplierNameSnapshot = existing.supplierNameSnapshot;
              existing.supplierId = sup._id;
              existing.supplierNameSnapshot = sup.name;
            } else {
              previousValues.supplierId = existing.supplierId;
              previousValues.supplierNameSnapshot = existing.supplierNameSnapshot;
              existing.supplierId = null;
              existing.supplierNameSnapshot = '';
            }
            changed = true;
          }
        }

        if (body.receiptUrl !== undefined) {
          const receiptUrl = typeof body.receiptUrl === 'string' ? body.receiptUrl.trim().slice(0, 500) : '';
          if (!isValidReceiptUrl(receiptUrl)) {
            await abortAndEnd();
            return res.status(400).json({
              success: false,
              message: 'Receipt URL must be a valid HTTP or HTTPS URL.',
            });
          }
          if (receiptUrl !== existing.receiptUrl) {
            previousValues.receiptUrl = existing.receiptUrl;
            existing.receiptUrl = receiptUrl;
            changed = true;
          }
        }

        if (body.notes !== undefined) {
          const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
          if (notes !== existing.notes) {
            previousValues.notes = existing.notes;
            existing.notes = notes;
            changed = true;
          }
        }

        if (hasAmountField && nextAmountPaise !== existing.amountPaise) {
          const hasActivePayments = await OutflowPayment.exists({
            referenceType: 'EXPENSE',
            referenceId: existing._id,
            status: 'ACTIVE',
          }).session(session);
          if (hasActivePayments || existing.paidAmountPaise > 0) {
            await abortAndEnd();
            return res.status(409).json({
              success: false,
              message:
                'Cannot edit expense amount after payments have been recorded. Void existing payments first or void and recreate the expense.',
            });
          }
          previousValues.amountPaise = existing.amountPaise;
          existing.amountPaise = nextAmountPaise;
          changed = true;
        }

        if (!changed) {
          await abortAndEnd();
          return res.status(400).json({ success: false, message: 'No valid changes provided.' });
        }

        const reason =
          typeof body.reason === 'string' && body.reason.trim()
            ? body.reason.trim().slice(0, 300)
            : 'Expense metadata updated';

        existing.updatedBy = req.user.id;
        existing.auditTrail.push({
          action: 'CORRECTED',
          actor: req.user.id,
          timestamp: new Date(),
          reason,
          previousValues,
        });

        await existing.save(session ? { session } : undefined);

        if (session) {
          await session.commitTransaction();
          session.endSession();
        }

        return res.status(200).json({
          success: true,
          message: 'Expense updated successfully.',
          data: formatExpense(existing),
        });
      } catch (error) {
        await abortAndEnd();
        throw error;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/expenses/:id/void
   */
  static async voidExpense(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required to void expenses safely. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid expense ID.' });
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
        const expense = await Expense.findById(id).session(session);
        if (!expense) {
          await session.abortTransaction();
          session.endSession();
          return res.status(404).json({ success: false, message: 'Expense not found.' });
        }

        if (expense.status === 'VOIDED') {
          await session.abortTransaction();
          session.endSession();
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Expense is already voided.',
            data: formatExpense(expense),
          });
        }

        const adminId = req.user.id;
        const now = new Date();

        const activePayments = await OutflowPayment.find({
          referenceType: 'EXPENSE',
          referenceId: expense._id,
          status: 'ACTIVE',
        })
          .session(session)
          .lean();

        if (activePayments.length > 0) {
          await OutflowPayment.updateMany(
            { referenceType: 'EXPENSE', referenceId: expense._id, status: 'ACTIVE' },
            {
              $set: {
                status: 'VOIDED',
                voidedAt: now,
                voidedBy: adminId,
                voidReason: `Expense voided: ${reason}`.slice(0, 300),
              },
            },
            { session }
          );
        }

        const prevPaidPaise = expense.paidAmountPaise;
        const prevPayStatus = expense.paymentStatus;

        expense.status = 'VOIDED';
        expense.paidAmountPaise = 0;
        expense.paymentStatus = 'UNPAID';
        expense.voidedAt = now;
        expense.voidedBy = adminId;
        expense.voidReason = reason;
        expense.updatedBy = adminId;
        expense.auditTrail.push({
          action: 'VOIDED',
          actor: adminId,
          timestamp: now,
          reason,
          previousValues: {
            paidAmountPaise: prevPaidPaise,
            paymentStatus: prevPayStatus,
            voidedPaymentsCount: activePayments.length,
          },
        });

        await expense.save({ session });
        await session.commitTransaction();
        session.endSession();

        return res.status(200).json({
          success: true,
          message: 'Expense voided successfully.',
          data: formatExpense(expense),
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
   * GET /api/v1/admin/finance/expenses/:id/payments
   */
  static async listExpensePayments(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid expense ID.' });
      }

      const expense = await Expense.findById(id).lean();
      if (!expense) {
        return res.status(404).json({ success: false, message: 'Expense not found.' });
      }

      const payments = await OutflowPayment.find({
        referenceType: 'EXPENSE',
        referenceId: id,
      })
        .populate('createdBy', 'name email')
        .populate('voidedBy', 'name email')
        .sort({ paymentDate: -1, createdAt: -1 })
        .lean();

      return res.status(200).json({
        success: true,
        data: {
          expense: formatExpense(expense),
          payments: payments.map((p) => ({ ...p, id: p._id ? p._id.toString() : p.id })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/expenses/:id/payments
   */
  static async recordExpensePayment(req, res, next) {
    try {
      if (!isReplicaSetSupported()) {
        return res.status(503).json({
          success: false,
          message:
            'Database transactions are required to record expense payments safely. Please configure MongoDB as a replica set (e.g., MongoDB Atlas).',
        });
      }

      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid expense ID.' });
      }

      const body = req.body || {};
      const rawAmount = parsePositiveNumber(body.amount, false);
      if (rawAmount === null) {
        return res.status(400).json({ success: false, message: 'Payment amount must be greater than 0.' });
      }
      const payPaise = toPaise(rawAmount);
      const amount = fromPaise(payPaise);
      if (payPaise <= 0) {
        return res.status(400).json({ success: false, message: 'Payment amount must be at least ₹0.01.' });
      }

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
          const expense = await Expense.findById(id).lean();
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate payment request detected; returning existing payment.',
            data: {
              expense: formatExpense(expense),
              payment: { ...existingPay, id: existingPay._id?.toString() },
            },
          });
        }
      }

      const session = await mongoose.startSession();
      session.startTransaction();

      try {
        const expense = await Expense.findById(id).session(session);
        if (!expense) {
          await session.abortTransaction();
          session.endSession();
          return res.status(404).json({ success: false, message: 'Expense not found.' });
        }

        if (expense.status === 'VOIDED') {
          await session.abortTransaction();
          session.endSession();
          return res.status(400).json({
            success: false,
            message: 'Cannot record payment against a voided expense.',
          });
        }

        const activePayments = await OutflowPayment.find({
          referenceType: 'EXPENSE',
          referenceId: expense._id,
          status: 'ACTIVE',
        })
          .session(session)
          .lean();

        const currentPaidPaise = activePayments.reduce((sum, p) => sum + toPaise(p.amount), 0);
        const outstandingPaise = Math.max(0, expense.amountPaise - currentPaidPaise);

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
              referenceType: 'EXPENSE',
              referenceId: expense._id,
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
        expense.paidAmountPaise = newPaidPaise;
        expense.paymentStatus = computePaymentStatus(expense.amountPaise, newPaidPaise);
        expense.updatedBy = adminId;
        expense.auditTrail.push({
          action: 'PAYMENT_RECORDED',
          actor: adminId,
          timestamp: new Date(),
          reason: `Payment ₹${amount} (${paymentMethod})`,
        });

        await expense.save({ session });
        await session.commitTransaction();
        session.endSession();

        return res.status(201).json({
          success: true,
          message: 'Payment recorded successfully.',
          data: {
            expense: formatExpense(expense),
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
          const expense = await Expense.findById(id).lean();
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Duplicate payment request detected; returning existing payment.',
            data: {
              expense: formatExpense(expense),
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
}

module.exports = AdminExpenseController;
module.exports.formatExpense = formatExpense;

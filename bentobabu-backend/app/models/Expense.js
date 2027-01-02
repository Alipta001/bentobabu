const mongoose = require('mongoose');

const EXPENSE_CATEGORIES = [
  'DIGITAL_MARKETING',
  'OFFLINE_MARKETING',
  'UTILITIES',
  'TRANSPORTATION',
  'KITCHEN_OPERATIONS',
  'SALARIES_LABOUR',
  'SOFTWARE_SUBSCRIPTIONS',
  'ADMINISTRATIVE',
  'MISCELLANEOUS',
];

const EXPENSE_PAYMENT_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID'];
const EXPENSE_STATUSES = ['ACTIVE', 'VOIDED'];

const expenseAuditEventSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['CREATED', 'CORRECTED', 'VOIDED', 'PAYMENT_RECORDED', 'PAYMENT_VOIDED'],
      required: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      required: true,
    },
    reason: {
      type: String,
      trim: true,
      default: '',
      maxlength: [300, 'Reason cannot exceed 300 characters'],
    },
    previousValues: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { _id: false }
);

const expenseSchema = new mongoose.Schema(
  {
    expenseNumber: {
      type: String,
      required: [true, 'Expense number is required'],
      trim: true,
      unique: true,
    },
    title: {
      type: String,
      required: [true, 'Expense title is required'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters'],
    },
    category: {
      type: String,
      enum: {
        values: EXPENSE_CATEGORIES,
        message: '{VALUE} is not a valid expense category',
      },
      required: [true, 'Category is required'],
      uppercase: true,
      index: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: [500, 'Description cannot exceed 500 characters'],
    },
    amountPaise: {
      type: Number,
      required: [true, 'Expense amount is required'],
      validate: {
        validator: (v) => typeof v === 'number' && Number.isInteger(v) && v > 0,
        message: 'Amount must be a positive integer in paise',
      },
    },
    paidAmountPaise: {
      type: Number,
      default: 0,
      validate: {
        validator: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0,
        message: 'Paid amount must be a non-negative integer in paise',
      },
    },
    paymentStatus: {
      type: String,
      enum: {
        values: EXPENSE_PAYMENT_STATUSES,
        message: '{VALUE} is not a valid payment status',
      },
      default: 'UNPAID',
      index: true,
    },
    expenseDate: {
      type: Date,
      required: [true, 'Expense date is required'],
      default: Date.now,
      index: true,
    },
    vendorName: {
      type: String,
      trim: true,
      default: '',
      maxlength: [150, 'Vendor name cannot exceed 150 characters'],
    },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Supplier',
      default: null,
      index: true,
    },
    supplierNameSnapshot: {
      type: String,
      trim: true,
      default: '',
      maxlength: [150, 'Supplier name snapshot cannot exceed 150 characters'],
    },
    receiptUrl: {
      type: String,
      trim: true,
      default: '',
      maxlength: [500, 'Receipt URL cannot exceed 500 characters'],
    },
    notes: {
      type: String,
      trim: true,
      default: '',
      maxlength: [500, 'Notes cannot exceed 500 characters'],
    },
    status: {
      type: String,
      enum: {
        values: EXPENSE_STATUSES,
        message: '{VALUE} is not a valid expense status',
      },
      default: 'ACTIVE',
      index: true,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: null,
    },
    idempotencyFingerprint: {
      type: String,
      default: null,
      immutable: true,
    },
    auditTrail: {
      type: [expenseAuditEventSchema],
      default: [],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Creator admin user is required'],
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    voidedAt: {
      type: Date,
      default: null,
    },
    voidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    voidReason: {
      type: String,
      trim: true,
      default: '',
      maxlength: [300, 'Void reason cannot exceed 300 characters'],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

expenseSchema.index({ status: 1, expenseDate: -1 });
expenseSchema.index({ category: 1, expenseDate: -1 });
expenseSchema.index({ paymentStatus: 1, status: 1 });
expenseSchema.index({ supplierId: 1, expenseDate: -1 });
expenseSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

const Expense = mongoose.model('Expense', expenseSchema);

module.exports = Expense;
module.exports.EXPENSE_CATEGORIES = EXPENSE_CATEGORIES;
module.exports.EXPENSE_PAYMENT_STATUSES = EXPENSE_PAYMENT_STATUSES;
module.exports.EXPENSE_STATUSES = EXPENSE_STATUSES;

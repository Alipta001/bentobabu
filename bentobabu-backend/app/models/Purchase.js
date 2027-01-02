const mongoose = require('mongoose');
const { MATERIAL_CATEGORIES, MATERIAL_UNITS } = require('./MaterialItem');

const PURCHASE_PAYMENT_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID'];
const PURCHASE_STATUSES = ['ACTIVE', 'VOIDED'];

const purchaseAuditEventSchema = new mongoose.Schema(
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

const purchaseSchema = new mongoose.Schema(
  {
    itemName: {
      type: String,
      required: [true, 'Item name is required'],
      trim: true,
      maxlength: [150, 'Item name cannot exceed 150 characters'],
    },
    materialItem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaterialItem',
      default: null,
      index: true,
    },
    category: {
      type: String,
      enum: {
        values: MATERIAL_CATEGORIES,
        message: '{VALUE} is not a valid purchase category',
      },
      required: [true, 'Category is required'],
      uppercase: true,
      index: true,
    },
    quantity: {
      type: Number,
      required: [true, 'Quantity is required'],
      validate: {
        validator: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
        message: 'Quantity must be a finite number greater than 0',
      },
    },
    unit: {
      type: String,
      enum: {
        values: MATERIAL_UNITS,
        message: '{VALUE} is not a valid unit of measurement',
      },
      required: [true, 'Unit is required'],
    },
    unitPrice: {
      type: Number,
      required: [true, 'Unit price is required'],
      min: [0, 'Unit price cannot be negative'],
    },
    totalAmount: {
      type: Number,
      required: [true, 'Total amount is required'],
      min: [0, 'Total amount cannot be negative'],
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: [0, 'Paid amount cannot be negative'],
    },
    paymentStatus: {
      type: String,
      enum: {
        values: PURCHASE_PAYMENT_STATUSES,
        message: '{VALUE} is not a valid payment status',
      },
      default: 'UNPAID',
      index: true,
    },
    purchaseDate: {
      type: Date,
      required: [true, 'Purchase date is required'],
      default: Date.now,
      index: true,
    },
    supplier: {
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
    stockLogId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaterialStockLog',
      default: null,
    },
    status: {
      type: String,
      enum: {
        values: PURCHASE_STATUSES,
        message: '{VALUE} is not a valid purchase status',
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
      type: [purchaseAuditEventSchema],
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

purchaseSchema.index({ status: 1, purchaseDate: -1 });
purchaseSchema.index({ supplier: 1, purchaseDate: -1 });
purchaseSchema.index({ materialItem: 1, purchaseDate: -1 });
purchaseSchema.index({ paymentStatus: 1, status: 1 });
purchaseSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

const Purchase = mongoose.model('Purchase', purchaseSchema);

module.exports = Purchase;
module.exports.PURCHASE_PAYMENT_STATUSES = PURCHASE_PAYMENT_STATUSES;
module.exports.PURCHASE_STATUSES = PURCHASE_STATUSES;

const mongoose = require('mongoose');

const OUTFLOW_REFERENCE_TYPES = ['PURCHASE', 'EXPENSE'];
const OUTFLOW_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD'];
const OUTFLOW_PAYMENT_STATUSES = ['ACTIVE', 'VOIDED'];

const outflowPaymentSchema = new mongoose.Schema(
  {
    referenceType: {
      type: String,
      enum: {
        values: OUTFLOW_REFERENCE_TYPES,
        message: '{VALUE} is not a valid outflow reference type',
      },
      required: [true, 'Reference type is required'],
      default: 'PURCHASE',
      uppercase: true,
    },
    referenceId: {
      type: mongoose.Schema.Types.ObjectId,
      required: [true, 'Reference ID is required'],
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Payment amount is required'],
      validate: {
        validator: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
        message: 'Payment amount must be a finite number greater than 0',
      },
    },
    paymentMethod: {
      type: String,
      enum: {
        values: OUTFLOW_PAYMENT_METHODS,
        message: '{VALUE} is not a valid payment method',
      },
      required: [true, 'Payment method is required'],
      uppercase: true,
    },
    paymentDate: {
      type: Date,
      required: [true, 'Payment date is required'],
      default: Date.now,
      index: true,
    },
    referenceNumber: {
      type: String,
      trim: true,
      default: '',
      maxlength: [100, 'Reference number cannot exceed 100 characters'],
    },
    notes: {
      type: String,
      trim: true,
      default: '',
      maxlength: [300, 'Notes cannot exceed 300 characters'],
    },
    status: {
      type: String,
      enum: {
        values: OUTFLOW_PAYMENT_STATUSES,
        message: '{VALUE} is not a valid payment status',
      },
      default: 'ACTIVE',
      index: true,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Creator admin user is required'],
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

outflowPaymentSchema.index({ referenceType: 1, referenceId: 1, status: 1, paymentDate: -1 });
outflowPaymentSchema.index(
  { referenceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

const OutflowPayment = mongoose.model('OutflowPayment', outflowPaymentSchema);

module.exports = OutflowPayment;
module.exports.OUTFLOW_REFERENCE_TYPES = OUTFLOW_REFERENCE_TYPES;
module.exports.OUTFLOW_PAYMENT_METHODS = OUTFLOW_PAYMENT_METHODS;
module.exports.OUTFLOW_PAYMENT_STATUSES = OUTFLOW_PAYMENT_STATUSES;

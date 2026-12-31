const mongoose = require('mongoose');

const auditEventSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['CREATED', 'CORRECTED', 'VOIDED'],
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

const manualRevenueEntrySchema = new mongoose.Schema(
  {
    amount: {
      type: Number,
      required: [true, 'Sale amount is required'],
      validate: {
        validator: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
        message: 'Amount must be a finite number greater than zero',
      },
      set: (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : v),
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
      enum: ['INR'],
    },
    saleDate: {
      type: Date,
      required: [true, 'Sale date is required'],
      default: Date.now,
    },
    paymentMethod: {
      type: String,
      required: [true, 'Payment method is required'],
      uppercase: true,
      enum: {
        values: ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'OTHER'],
        message: '{VALUE} is not a valid offline payment method',
      },
    },
    referenceNumber: {
      type: String,
      trim: true,
      default: '',
      maxlength: [100, 'Reference number cannot exceed 100 characters'],
    },
    customerName: {
      type: String,
      trim: true,
      default: '',
      maxlength: [100, 'Customer name cannot exceed 100 characters'],
    },
    customerPhone: {
      type: String,
      trim: true,
      default: '',
      maxlength: [20, 'Customer phone cannot exceed 20 characters'],
    },
    description: {
      type: String,
      required: [true, 'Description is required'],
      trim: true,
      maxlength: [250, 'Description cannot exceed 250 characters'],
    },
    notes: {
      type: String,
      trim: true,
      default: '',
      maxlength: [500, 'Notes cannot exceed 500 characters'],
    },
    items: {
      type: [
        new mongoose.Schema(
          {
            product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
            productName: { type: String, required: true, trim: true },
            variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
            variantName: { type: String, default: null, trim: true },
            quantity: {
              type: Number,
              required: true,
              min: [1, 'Item quantity must be at least 1'],
              validate: { validator: Number.isInteger, message: 'Item quantity must be an integer' },
            },
            unitPrice: { type: Number, required: true, min: [0, 'Unit price cannot be negative'] },
            profitPerUnit: { type: Number, required: true, min: [0, 'Profit per unit cannot be negative'], default: 0 },
            totalProfit: { type: Number, required: true, min: [0, 'Total profit cannot be negative'], default: 0 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    totalProfit: {
      type: Number,
      min: [0, 'Total profit cannot be negative'],
      default: 0,
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'VOIDED'],
      default: 'ACTIVE',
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
    voidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    voidedAt: {
      type: Date,
      default: null,
    },
    voidReason: {
      type: String,
      trim: true,
      default: '',
      maxlength: [300, 'Void reason cannot exceed 300 characters'],
    },
    idempotencyKey: {
      type: String,
      required: [true, 'Idempotency key is required'],
      trim: true,
      maxlength: [128, 'Idempotency key cannot exceed 128 characters'],
    },
    auditTrail: {
      type: [auditEventSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret._id;
        return ret;
      },
    },
  }
);

manualRevenueEntrySchema.index({ status: 1, saleDate: -1 });
manualRevenueEntrySchema.index({ paymentMethod: 1, saleDate: -1 });
manualRevenueEntrySchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

const ManualRevenueEntry = mongoose.model('ManualRevenueEntry', manualRevenueEntrySchema);

module.exports = ManualRevenueEntry;

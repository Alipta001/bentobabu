const mongoose = require('mongoose');

const MOVEMENT_TYPES = [
  'PURCHASE',
  'CONSUMPTION',
  'WASTAGE',
  'ADJUSTMENT',
  'RETURN',
  'VOID_REVERSAL',
];

const materialStockLogSchema = new mongoose.Schema(
  {
    materialItem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaterialItem',
      required: [true, 'Material item reference is required'],
      index: true,
    },
    movementType: {
      type: String,
      enum: {
        values: MOVEMENT_TYPES,
        message: '{VALUE} is not a valid movement type',
      },
      required: [true, 'Movement type is required'],
      uppercase: true,
      index: true,
    },
    quantityChange: {
      type: Number,
      required: [true, 'Quantity change is required'],
    },
    previousStock: {
      type: Number,
      required: [true, 'Previous stock is required'],
      min: [0, 'Previous stock cannot be negative'],
    },
    newStock: {
      type: Number,
      required: [true, 'New stock is required'],
      min: [0, 'New stock cannot be negative'],
    },
    unitCost: {
      type: Number,
      default: 0,
      min: [0, 'Unit cost cannot be negative'],
    },
    totalCost: {
      type: Number,
      default: 0,
      min: [0, 'Total cost cannot be negative'],
    },
    movementDate: {
      type: Date,
      default: Date.now,
      index: true,
    },
    reason: {
      type: String,
      required: [true, 'Reason is required'],
      trim: true,
      maxlength: [300, 'Reason cannot exceed 300 characters'],
    },
    referenceType: {
      type: String,
      enum: ['MANUAL', 'PURCHASE', 'ADJUSTMENT'],
      default: 'MANUAL',
    },
    referenceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    adjustmentType: {
      type: String,
      enum: ['ADD', 'REMOVE', 'SET', null],
      default: null,
    },
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Admin reference is required'],
      index: true,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: null,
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

materialStockLogSchema.index({ materialItem: 1, movementDate: -1 });
materialStockLogSchema.index({ movementType: 1, movementDate: -1 });
materialStockLogSchema.index(
  { materialItem: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

const MaterialStockLog = mongoose.model('MaterialStockLog', materialStockLogSchema);

module.exports = MaterialStockLog;
module.exports.MOVEMENT_TYPES = MOVEMENT_TYPES;

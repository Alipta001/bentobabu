const mongoose = require('mongoose');

const MATERIAL_CATEGORIES = ['INGREDIENT', 'PACKAGING', 'CLEANING', 'KITCHEN_SUPPLY', 'OTHER'];
const MATERIAL_UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'pack', 'box'];

const materialItemSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Material name is required'],
      trim: true,
      maxlength: [150, 'Material name cannot exceed 150 characters'],
    },
    category: {
      type: String,
      enum: {
        values: MATERIAL_CATEGORIES,
        message: '{VALUE} is not a valid material category',
      },
      required: [true, 'Material category is required'],
      uppercase: true,
      index: true,
    },
    unit: {
      type: String,
      enum: {
        values: MATERIAL_UNITS,
        message: '{VALUE} is not a valid unit of measurement',
      },
      required: [true, 'Unit of measurement is required'],
    },
    currentStock: {
      type: Number,
      default: 0,
      min: [0, 'Current stock cannot be negative'],
    },
    totalPurchasedQty: {
      type: Number,
      default: 0,
      min: [0, 'Total purchased quantity cannot be negative'],
    },
    totalConsumedQty: {
      type: Number,
      default: 0,
      min: [0, 'Total consumed quantity cannot be negative'],
    },
    totalWastageQty: {
      type: Number,
      default: 0,
      min: [0, 'Total wastage quantity cannot be negative'],
    },
    totalPurchasedValue: {
      type: Number,
      default: 0,
      min: [0, 'Total purchased value cannot be negative'],
    },
    avgUnitCost: {
      type: Number,
      default: 0,
      min: [0, 'Average unit cost cannot be negative'],
    },
    minStockThreshold: {
      type: Number,
      default: 0,
      min: [0, 'Minimum stock threshold cannot be negative'],
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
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

materialItemSchema.index({ category: 1, isActive: 1 });
materialItemSchema.index({ isActive: 1, currentStock: 1 });
materialItemSchema.index(
  { name: 1, unit: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);

const MaterialItem = mongoose.model('MaterialItem', materialItemSchema);

module.exports = MaterialItem;
module.exports.MATERIAL_CATEGORIES = MATERIAL_CATEGORIES;
module.exports.MATERIAL_UNITS = MATERIAL_UNITS;

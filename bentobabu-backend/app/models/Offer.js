const mongoose = require('mongoose');

const offerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Offer name is required'],
      trim: true,
      maxlength: [120, 'Offer name cannot exceed 120 characters'],
    },
    internalDescription: {
      type: String,
      default: '',
      trim: true,
      maxlength: [500, 'Internal description cannot exceed 500 characters'],
    },
    customerDescription: {
      type: String,
      default: '',
      trim: true,
      maxlength: [300, 'Customer description cannot exceed 300 characters'],
    },
    imageUrl: {
      type: String,
      default: '',
      trim: true,
      maxlength: [500, 'Image URL cannot exceed 500 characters'],
    },
    isFeatured: {
      type: Boolean,
      default: false,
      index: true,
    },
    offerType: {
      type: String,
      enum: {
        values: ['PERCENTAGE', 'FLAT', 'BOGO', 'MIN_ORDER', 'FIRST_ORDER', 'COMBO'],
        message: '{VALUE} is not a valid offer type',
      },
      required: [true, 'Offer type is required'],
      uppercase: true,
      index: true,
    },
    applicationMode: {
      type: String,
      enum: {
        values: ['AUTOMATIC', 'COUPON'],
        message: '{VALUE} is not a valid application mode',
      },
      default: 'AUTOMATIC',
      uppercase: true,
      index: true,
    },
    promoCode: {
      type: String,
      default: null,
      uppercase: true,
      trim: true,
    },
    // Discount configuration (for PERCENTAGE, FLAT, MIN_ORDER, FIRST_ORDER)
    discountValueType: {
      type: String,
      enum: ['PERCENTAGE', 'FLAT'],
      default: 'PERCENTAGE',
      uppercase: true,
    },
    discountValue: {
      type: Number,
      default: 0,
      min: [0, 'Discount value cannot be negative'],
      validate: {
        validator: function (val) {
          if (!['BOGO', 'COMBO'].includes(this.offerType) && this.discountValueType === 'PERCENTAGE') {
            return val <= 100;
          }
          return true;
        },
        message: 'Percentage discount cannot exceed 100%',
      },
    },
    minimumOrderAmount: {
      type: Number,
      default: 0,
      min: [0, 'Minimum order amount cannot be negative'],
    },
    maximumDiscount: {
      type: Number,
      default: null,
      min: [0, 'Maximum discount cannot be negative'],
    },
    maxApplicationsPerOrder: {
      type: Number,
      default: 1,
      min: [1, 'Max applications per order must be at least 1'],
    },
    // BOGO configuration
    bogoConfig: {
      buyQuantity: { type: Number, default: 1, min: [1, 'Buy quantity must be at least 1'] },
      getQuantity: { type: Number, default: 1, min: [1, 'Get quantity must be at least 1'] },
      sameProduct: { type: Boolean, default: true },
      rewardProducts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
      allowMultipleRewards: { type: Boolean, default: true },
      maxRewardsPerOrder: { type: Number, default: 5, min: [1, 'Max rewards per order must be at least 1'] },
    },
    // Fixed-price COMBO bundle configuration
    comboConfig: {
      type: {
        items: [
          {
            product: {
              type: mongoose.Schema.Types.ObjectId,
              ref: 'Product',
              required: [true, 'Combo product reference is required'],
            },
            quantity: {
              type: Number,
              default: 1,
              min: [1, 'Combo item quantity must be at least 1'],
              validate: {
                validator: Number.isInteger,
                message: 'Combo item quantity must be an integer',
              },
            },
            _id: false,
          },
        ],
        comboPrice: {
          type: Number,
          default: null,
          min: [0, 'Combo price cannot be negative'],
        },
      },
      default: () => ({ items: [], comboPrice: null }),
      validate: {
        validator: function (cfg) {
          if (this.offerType !== 'COMBO') return true;
          if (!cfg || !Array.isArray(cfg.items) || cfg.items.length < 2) {
            return false;
          }
          const seen = new Set();
          for (const entry of cfg.items) {
            if (!entry || !entry.product || !mongoose.Types.ObjectId.isValid(entry.product)) {
              return false;
            }
            const pid = entry.product.toString();
            if (seen.has(pid)) {
              return false;
            }
            seen.add(pid);
            if (!Number.isInteger(entry.quantity) || entry.quantity < 1) {
              return false;
            }
          }
          if (typeof cfg.comboPrice !== 'number' || !Number.isFinite(cfg.comboPrice) || cfg.comboPrice < 0) {
            return false;
          }
          return true;
        },
        message:
          'COMBO offers require at least 2 distinct products with positive integer quantities and a non-negative comboPrice',
      },
    },
    // Scope / Eligibility
    applicableProducts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
    applicableCategories: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
    isFirstOrderOnly: {
      type: Boolean,
      default: false,
      index: true,
    },
    // Timing
    startDate: {
      type: Date,
      default: Date.now,
      index: true,
    },
    expiryDate: {
      type: Date,
      required: [true, 'Expiration date is required'],
      index: true,
      validate: {
        validator: function (val) {
          if (!this.startDate) return true;
          return val > this.startDate;
        },
        message: 'Expiration date must be after start date',
      },
    },
    // Usage & Limits
    usageLimit: {
      type: Number,
      default: null,
      min: [1, 'Total usage limit must be at least 1'],
    },
    usageLimitPerUser: {
      type: Number,
      default: 1,
      min: [1, 'Per-customer usage limit must be at least 1'],
    },
    usedCount: {
      type: Number,
      default: 0,
      min: [0, 'Used count cannot be negative'],
    },
    totalDiscountGiven: {
      type: Number,
      default: 0,
      min: [0, 'Total discount given cannot be negative'],
    },
    // Stacking & Priority
    priority: {
      type: Number,
      default: 10,
      index: true,
    },
    isStackable: {
      type: Boolean,
      default: false,
    },
    canCombineWithCoupon: {
      type: Boolean,
      default: false,
    },
    canCombineWithAutomatic: {
      type: Boolean,
      default: false,
    },
    // Visibility & Status
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    isVisibleToCustomers: {
      type: Boolean,
      default: true,
      index: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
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

// Unique promoCode only when non-null string and not deleted
offerSchema.index(
  { promoCode: 1 },
  {
    unique: true,
    partialFilterExpression: { promoCode: { $type: 'string' }, isDeleted: false },
  }
);
offerSchema.index({ isDeleted: 1, isActive: 1, applicationMode: 1, startDate: 1, expiryDate: 1 });
offerSchema.index({ isFeatured: -1, priority: -1, createdAt: 1 });

const Offer = mongoose.model('Offer', offerSchema);

module.exports = Offer;

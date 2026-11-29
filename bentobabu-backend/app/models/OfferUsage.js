const mongoose = require('mongoose');

const offerUsageSchema = new mongoose.Schema(
  {
    offer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Offer',
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    usageIndex: {
      type: Number,
      required: true,
      min: 1,
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      index: true,
    },
    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    promoCode: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Enforces atomic per-customer usage limits under concurrent requests
offerUsageSchema.index({ offer: 1, user: 1, usageIndex: 1 }, { unique: true });

const OfferUsage = mongoose.model('OfferUsage', offerUsageSchema);

module.exports = OfferUsage;

const mongoose = require('mongoose');

const offerUserCounterSchema = new mongoose.Schema(
  {
    offer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Offer',
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    nextSeq: {
      type: Number,
      default: 0,
      min: 0,
    },
    activeCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

// Guarantees one atomic counter document per (offer, user) pair
offerUserCounterSchema.index({ offer: 1, user: 1 }, { unique: true });

const OfferUserCounter = mongoose.model('OfferUserCounter', offerUserCounterSchema);

module.exports = OfferUserCounter;

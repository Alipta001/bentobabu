const mongoose = require('mongoose');

const passwordResetChallengeSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    identifier: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    accountType: {
      type: String,
      enum: ['CUSTOMER', 'DELIVERY'],
      required: true,
      index: true,
    },
    otpHash: {
      type: String,
      required: true,
      select: false,
    },
    otpExpiresAt: {
      type: Date,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
    },
    lastSentAt: {
      type: Date,
      default: Date.now,
    },
    otpConsumed: {
      type: Boolean,
      default: false,
      index: true,
    },
    otpConsumedAt: {
      type: Date,
      default: null,
    },
    resetTokenHash: {
      type: String,
      default: undefined,
      unique: true,
      sparse: true,
      select: false,
    },
    resetTokenExpiresAt: {
      type: Date,
      default: null,
    },
    resetTokenConsumed: {
      type: Boolean,
      default: false,
      index: true,
    },
    resetTokenConsumedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.otpHash;
        delete ret.resetTokenHash;
        return ret;
      },
    },
  }
);

passwordResetChallengeSchema.index({ identifier: 1, accountType: 1, otpConsumed: 1, resetTokenConsumed: 1 });
passwordResetChallengeSchema.index(
  { identifier: 1, accountType: 1 },
  {
    unique: true,
    partialFilterExpression: { otpConsumed: false, resetTokenConsumed: false },
    name: 'uniq_active_pwreset_challenge',
  }
);

const PasswordResetChallenge = mongoose.model('PasswordResetChallenge', passwordResetChallengeSchema);

module.exports = PasswordResetChallenge;

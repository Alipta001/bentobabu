const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { User, OtpChallenge, PasswordResetChallenge, DeliveryApplication, RefreshSession } = require('../models');
const {
  AUTH_COOKIE_NAMES,
  resolveAuthContext,
  getCookieNamesForRole,
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
  parseDurationToMs,
  getAccessTokenCookieOptions,
  getRefreshCookieOptions,
  getClearCookieOptions,
} = require('../utils/token');
const {
  recordFailedLogin,
  checkFailedLoginStatus,
  clearFailedLogin,
  getRedisClient,
  isRedisReady,
  runWithTimeout,
  REDIS_COMMAND_TIMEOUT_MS,
} = require('../config/redis');
const { validateEnv } = require('../config/env');
const { sendSignupOtpEmail, sendPasswordResetOtpEmail } = require('../utils/email');
const { Msg91WidgetService } = require('../services/msg91WidgetService');
const { GoogleAuthService } = require('../services/googleAuthService');
const { invalidateAuthUserCache } = require('../services/authCacheService');
const {
  normalizePhone,
  maskEmail,
  maskPhoneNumber,
  generateNumericOtp,
  generateChallengeToken,
  hashChallengeToken,
  hashOtp,
  verifyOtpHash,
  sendSms,
} = require('../utils/sms');

const BCRYPT_ROUNDS = 12;

/**
 * Normalizes email address
 */
const normalizeEmail = (email) => {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
};

/**
 * Helper to resolve user by identifier, email, or phone
 */
const resolveUserFromIdentifier = async ({ identifier, email, phone }) => {
  const input = (identifier || email || phone || '').trim();
  if (!input) return null;

  const cleanEmail = normalizeEmail(input);
  const cleanPhone = normalizePhone(input);

  const conditions = [];
  if (cleanEmail && /^\S+@\S+\.\S+$/.test(cleanEmail)) {
    conditions.push({ email: cleanEmail });
  }
  if (cleanPhone && cleanPhone.length === 10) {
    conditions.push({ phone: cleanPhone });
  }

  if (conditions.length === 0) return null;
  return User.findOne({ $or: conditions });
};

/**
 * Helper to resolve challenge and associated user by challengeId (SHA-256 hashed lookup) or fallback credentials
 */
const resolveChallenge = async ({ challengeId, identifier, email, phone }) => {
  if (challengeId && typeof challengeId === 'string' && challengeId.trim()) {
    const challengeTokenHash = hashChallengeToken(challengeId.trim());
    const challenge = await OtpChallenge.findOne({ challengeTokenHash }).select('+otpHash');
    if (challenge) {
      const user = await User.findById(challenge.user);
      return { challenge, user };
    }
  }

  // Fallback to identifier lookup
  const user = await resolveUserFromIdentifier({ identifier, email, phone });
  if (!user) return { challenge: null, user: null };

  const challenge = await OtpChallenge.findOne({
    user: user._id,
    isConsumed: false,
  }).sort({ createdAt: -1 }).select('+otpHash');

  return { challenge, user };
};

class AuthController {
  /**
   * POST /api/v1/auth/register
   * Registers a customer account and initiates OTP verification (Email or SMS)
   */
  static async register(req, res, next) {
    try {
      const { name, email, phone, password } = req.body;
      const activeEnv = validateEnv();

      // 1. Validation
      if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Name is required and must be a valid string',
        });
      }

      const cleanEmail = normalizeEmail(email);
      if (!cleanEmail || !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address',
        });
      }

      const rawPhone = typeof phone === 'string' ? phone.trim() : '';
      const cleanPhone = normalizePhone(rawPhone);

      // In SMS mode, phone is strictly required
      if (activeEnv.otpSmsEnabled) {
        if (!cleanPhone || !/^\d{10}$/.test(cleanPhone)) {
          return res.status(400).json({
            success: false,
            message: 'Please provide a valid 10-digit Indian mobile number',
          });
        }
      } else {
        // In email-only mode, phone is optional; but if provided, it must be valid 10 digits
        if (rawPhone && (!cleanPhone || !/^\d{10}$/.test(cleanPhone))) {
          return res.status(400).json({
            success: false,
            message: 'Please provide a valid 10-digit Indian mobile number or leave the field blank',
          });
        }
      }

      const correlationId = req.headers['x-request-id'] || req.headers['x-correlation-id'] || `reg_${Date.now().toString(36)}`;
      console.log(`[Registration][${correlationId}] Registration request received for destination: ${maskEmail(cleanEmail)}`);

      if (!password || typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({
          success: false,
          message: 'Password must be at least 8 characters long',
        });
      }

      if (password.length > 128) {
        return res.status(400).json({
          success: false,
          message: 'Password cannot exceed 128 characters',
        });
      }

      // 2. Duplicate check
      const duplicateConditions = [{ email: cleanEmail }];
      if (cleanPhone) {
        duplicateConditions.push({ phone: cleanPhone });
      }

      const existingUser = await User.findOne({
        $or: duplicateConditions,
      });

      if (existingUser) {
        const isVerified = existingUser.isEmailVerified || existingUser.isPhoneVerified;
        if (isVerified) {
          if (existingUser.email === cleanEmail) {
            return res.status(409).json({
              success: false,
              message: 'An account with this email address already exists',
            });
          }
          if (cleanPhone && existingUser.phone === cleanPhone) {
            return res.status(409).json({
              success: false,
              message: 'An account with this mobile number already exists',
            });
          }
        }
      }

      // 3. Hash password
      const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);

      // 4. Mobile pre-verification policy
      // In SMS mode (otpSmsEnabled=true), mobile pre-verification via MSG91 OTP widget is strictly mandatory.
      // In email-only mode (otpSmsEnabled=false), mobile pre-verification is NOT required.
      let isPhoneVerified = false;
      let isMobilePreVerified = false;

      if (cleanPhone) {
        isMobilePreVerified = await Msg91WidgetService.consumePhonePreVerification(cleanPhone);
      }

      if (activeEnv.otpSmsEnabled) {
        if (!isMobilePreVerified) {
          console.warn(`[Registration][${correlationId}] Registration rejected: Mobile number not verified via MSG91 widget: ${maskPhoneNumber(cleanPhone)}`);
          return res.status(400).json({
            success: false,
            message: 'Mobile number must be verified via the OTP widget before registering.',
            code: 'MOBILE_VERIFICATION_REQUIRED',
          });
        }
        isPhoneVerified = true;
      } else if (isMobilePreVerified) {
        // In email-only mode, if mobile was pre-verified via MSG91 widget, honor it
        isPhoneVerified = true;
      }

      let user;
      if (existingUser && !(existingUser.isEmailVerified || existingUser.isPhoneVerified)) {
        existingUser.name = name.trim();
        existingUser.password = hashedPassword;
        if (cleanPhone) {
          existingUser.phone = cleanPhone;
        }
        if (isPhoneVerified) {
          existingUser.isPhoneVerified = true;
        }
        await existingUser.save();
        await OtpChallenge.deleteMany({ user: existingUser._id, isConsumed: false });
        user = existingUser;
        console.log(`[Registration][${correlationId}] Existing unverified customer account reused for destination: ${maskEmail(cleanEmail)}`);
      } else {
        user = await User.create({
          name: name.trim(),
          email: cleanEmail,
          ...(cleanPhone ? { phone: cleanPhone } : {}),
          password: hashedPassword,
          role: 'CUSTOMER',
          isActive: true,
          isEmailVerified: false,
          isPhoneVerified,
        });
        console.log(`[Registration][${correlationId}] New unverified customer account created for destination: ${maskEmail(cleanEmail)}`);
      }

      // 5. Generate opaque challenge token and hash OTP for email verification
      // Mobile verification is already completed via MSG91 OTP widget; registration challenge is strictly email OTP.
      // The backend does not independently generate or dispatch a second SMS OTP.
      const channel = 'email';
      const identifier = cleanEmail;
      const challengeToken = generateChallengeToken();
      const challengeTokenHash = hashChallengeToken(challengeToken);
      const otp = generateNumericOtp(activeEnv.otpLength);
      const otpHash = hashOtp(otp, activeEnv.otpHashSecret);
      const expiresAt = new Date(Date.now() + activeEnv.otpExpiryMinutes * 60 * 1000);

      await OtpChallenge.create({
        challengeTokenHash,
        user: user._id,
        identifier,
        channel,
        otpHash,
        expiresAt,
        attempts: 0,
        maxAttempts: activeEnv.otpMaxAttempts,
        resendCount: 0,
        lastSentAt: new Date(),
        isConsumed: false,
      });
      console.log(`[Registration][${correlationId}] OTP challenge created for channel: ${channel}`);

      // 6. Deliver OTP via email channel (Resend)
      const providerName = activeEnv.emailProvider === 'resend' ? 'resend-api' : (activeEnv.emailProvider || 'resend-api');
      console.log(`[Registration][${correlationId}] Email dispatch started via ${providerName} to: ${maskEmail(cleanEmail)}`);
      const sendResult = await sendSignupOtpEmail({
        to: cleanEmail,
        name: user.name,
        otp,
        expiryMinutes: activeEnv.otpExpiryMinutes,
      });

      if (!sendResult || !sendResult.success) {
        console.warn(`[Registration][${correlationId}] OTP delivery failed via ${channel}: ${sendResult?.error || 'Unknown error'}`);
        // Rollback challenge creation and unverified new user to prevent orphaned conflict
        await OtpChallenge.deleteOne({ challengeTokenHash });
        if (!existingUser) {
          await User.deleteOne({ _id: user._id });
        }

        // Restore mobile pre-verification so the customer can retry without needing another paid SMS OTP
        if (isMobilePreVerified && cleanPhone) {
          try {
            await Msg91WidgetService.recordPhonePreVerified(cleanPhone);
          } catch (restoreErr) {
            console.warn(`[Registration][${correlationId}] Failed to restore phone pre-verification:`, restoreErr.message);
          }
        }

        return res.status(502).json({
          success: false,
          message: `Failed to deliver verification code via email. Please try again later.`,
        });
      }

      console.log(`[Registration][${correlationId}] OTP delivery succeeded via ${channel}${sendResult?.messageId ? ` (ID: ${sendResult.messageId})` : ''}. Returning HTTP 201.`);

      // 7. Return 201 without session cookies and without PII in payload
      return res.status(201).json({
        success: true,
        message: 'Registration successful. Please verify your account.',
        data: {
          requiresVerification: true,
          challengeId: challengeToken,
          channel,
          destination: channel === 'email' ? maskEmail(cleanEmail) : maskPhoneNumber(cleanPhone),
          maskedDestination: channel === 'email' ? maskEmail(cleanEmail) : maskPhoneNumber(cleanPhone),
          cooldown: activeEnv.otpResendCooldownSeconds,
          cooldownSeconds: activeEnv.otpResendCooldownSeconds,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/auth/otp-config
   * Public configuration endpoint exposing active OTP verification policy
   */
  static async getOtpConfig(req, res, next) {
    try {
      const activeEnv = validateEnv();
      return res.status(200).json({
        success: true,
        data: {
          otpEmailEnabled: activeEnv.otpEmailEnabled,
          otpSmsEnabled: activeEnv.otpSmsEnabled,
          phoneRequired: activeEnv.otpSmsEnabled,
          phoneVerificationRequired: activeEnv.otpSmsEnabled,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/auth/otp-status
   * Safe status check for active OTP challenge using opaque challengeId (no PII exposed)
   */
  static async getOtpStatus(req, res, next) {
    try {
      const { challengeId } = req.query;
      if (!challengeId || typeof challengeId !== 'string' || !challengeId.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Challenge ID is required',
        });
      }

      const challengeTokenHash = hashChallengeToken(challengeId.trim());
      const challenge = await OtpChallenge.findOne({ challengeTokenHash });
      if (!challenge) {
        return res.status(404).json({
          success: false,
          message: 'Verification challenge not found or expired',
        });
      }

      const activeEnv = validateEnv();
      const elapsedSeconds = Math.floor((Date.now() - new Date(challenge.lastSentAt).getTime()) / 1000);
      const cooldownRemaining = Math.max(0, activeEnv.otpResendCooldownSeconds - elapsedSeconds);

      return res.status(200).json({
        success: true,
        data: {
          challengeId: challengeId.trim(),
          channel: challenge.channel,
          destination: challenge.channel === 'email' ? maskEmail(challenge.identifier) : maskPhoneNumber(challenge.identifier),
          maskedDestination: challenge.channel === 'email' ? maskEmail(challenge.identifier) : maskPhoneNumber(challenge.identifier),
          isConsumed: challenge.isConsumed,
          isExpired: new Date() > challenge.expiresAt,
          cooldownRemaining,
          cooldown: cooldownRemaining,
          resendCount: challenge.resendCount,
          maxResends: activeEnv.otpMaxResends,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/verify-signup-otp
   * Atomically verifies signup OTP and marks user verified. Does NOT issue session cookies.
   */
  static async verifySignupOtp(req, res, next) {
    try {
      const { challengeId, identifier, email, phone, otp } = req.body;
      const activeEnv = validateEnv();

      if (!otp || typeof otp !== 'string' || !/^\d{4,8}$/.test(otp.trim())) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid numeric verification code',
        });
      }

      const { challenge, user } = await resolveChallenge({ challengeId, identifier, email, phone });
      if (!challenge || !user) {
        return res.status(404).json({
          success: false,
          message: 'Verification challenge or user account not found. Please register first.',
        });
      }

      // Check if the specific channel for this challenge is already verified
      const isAlreadyVerified = challenge.channel === 'email' ? user.isEmailVerified : user.isPhoneVerified;
      if (isAlreadyVerified) {
        return res.status(400).json({
          success: false,
          message: 'Account is already verified. Please log in.',
        });
      }

      if (challenge.isConsumed) {
        return res.status(400).json({
          success: false,
          message: 'Verification code has already been used.',
        });
      }

      if (new Date() > challenge.expiresAt) {
        return res.status(400).json({
          success: false,
          message: 'Verification code has expired. Please request a new code.',
          data: { expired: true },
        });
      }

      if (challenge.attempts >= challenge.maxAttempts) {
        return res.status(400).json({
          success: false,
          message: 'Maximum verification attempts exceeded. Please request a new code.',
          data: { attemptsRemaining: 0 },
        });
      }

      // Step 1: Atomically increment attempt counter with concurrency protection
      const updatedChallenge = await OtpChallenge.findOneAndUpdate(
        {
          _id: challenge._id,
          isConsumed: false,
          attempts: { $lt: challenge.maxAttempts },
          expiresAt: { $gt: new Date() },
        },
        { $inc: { attempts: 1 } },
        { returnDocument: 'after' }
      ).select('+otpHash');

      if (!updatedChallenge) {
        return res.status(400).json({
          success: false,
          message: 'Verification code has expired, already been consumed, or exceeded maximum attempts.',
          data: { attemptsRemaining: 0 },
        });
      }

      // Step 2: Timing-safe comparison using dedicated OTP_HASH_SECRET
      const isMatch = verifyOtpHash(otp.trim(), updatedChallenge.otpHash, activeEnv.otpHashSecret);

      if (!isMatch) {
        const remaining = Math.max(0, updatedChallenge.maxAttempts - updatedChallenge.attempts);
        if (remaining === 0) {
          return res.status(400).json({
            success: false,
            message: 'Incorrect verification code. Maximum attempts exceeded. Please request a new code.',
            data: { attemptsRemaining: 0 },
          });
        }
        return res.status(400).json({
          success: false,
          message: `Incorrect verification code. You have ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
          data: { attemptsRemaining: remaining },
        });
      }

      // Step 3: Atomic conditional consumption ensuring exactly one concurrent request succeeds
      const consumedChallenge = await OtpChallenge.findOneAndUpdate(
        {
          _id: updatedChallenge._id,
          isConsumed: false,
          user: user._id,
        },
        {
          $set: {
            isConsumed: true,
            consumedAt: new Date(),
          },
        },
        { returnDocument: 'after' }
      );

      if (!consumedChallenge) {
        return res.status(400).json({
          success: false,
          message: 'Verification code has already been consumed or used by another request.',
        });
      }

      // Step 4: Authoritatively mark user as verified
      const updateFields = updatedChallenge.channel === 'email'
        ? { isEmailVerified: true }
        : { isPhoneVerified: true };
      await User.updateOne({ _id: user._id }, { $set: updateFields });

      // Invalidate any other pending unconsumed challenges for this user
      await OtpChallenge.updateMany(
        { user: user._id, _id: { $ne: updatedChallenge._id }, isConsumed: false },
        { $set: { isConsumed: true, consumedAt: new Date() } }
      );

      return res.status(200).json({
        success: true,
        message: 'Account verified successfully. You can now log in.',
        data: {
          verified: true,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/resend-signup-otp
   * Resends signup verification OTP respecting cooldown and persistent resend limits
   */
  static async resendSignupOtp(req, res, next) {
    try {
      const { challengeId, identifier, email, phone } = req.body;
      const activeEnv = validateEnv();

      const { challenge, user } = await resolveChallenge({ challengeId, identifier, email, phone });
      if (!challenge || !user) {
        return res.status(404).json({
          success: false,
          message: 'Verification challenge or user account not found. Please register first.',
        });
      }

      // Check if the specific channel for this challenge is already verified
      const isAlreadyVerified = challenge.channel === 'email' ? user.isEmailVerified : user.isPhoneVerified;
      if (isAlreadyVerified) {
        return res.status(400).json({
          success: false,
          message: 'Account is already verified. Please log in.',
        });
      }

      if (challenge.isConsumed) {
        return res.status(400).json({
          success: false,
          message: 'Verification code has already been used. Please log in.',
        });
      }

      // Persistent resend limit check
      if (challenge.resendCount >= activeEnv.otpMaxResends) {
        return res.status(429).json({
          success: false,
          message: 'Maximum verification code resend limit reached. Please register again later.',
          data: { maxResendsExceeded: true },
        });
      }

      // Cooldown check
      const cooldownSeconds = activeEnv.otpResendCooldownSeconds;
      if (challenge.lastSentAt) {
        const elapsedSeconds = Math.floor((Date.now() - new Date(challenge.lastSentAt).getTime()) / 1000);
        const cooldownRemaining = cooldownSeconds - elapsedSeconds;
        if (cooldownRemaining > 0) {
          return res.status(429).json({
            success: false,
            message: `Please wait ${cooldownRemaining} seconds before requesting a new code.`,
            data: { cooldownRemaining },
          });
        }
      }

      // Generate fresh OTP and new expiration
      const otp = generateNumericOtp(activeEnv.otpLength);
      const otpHash = hashOtp(otp, activeEnv.otpHashSecret);
      const expiresAt = new Date(Date.now() + activeEnv.otpExpiryMinutes * 60 * 1000);
      const cooldownDate = new Date(Date.now() - (cooldownSeconds * 1000));

      // Atomic conditional update on the challenge document to prevent concurrent resend bypass
      const updatedChallenge = await OtpChallenge.findOneAndUpdate(
        {
          _id: challenge._id,
          isConsumed: false,
          resendCount: { $lt: activeEnv.otpMaxResends },
          lastSentAt: { $lte: cooldownDate },
        },
        {
          $inc: { resendCount: 1 },
          $set: {
            otpHash,
            expiresAt,
            attempts: 0,
            lastSentAt: new Date(),
          },
        },
        { returnDocument: 'after' }
      );

      if (!updatedChallenge) {
        const latestCheck = await OtpChallenge.findById(challenge._id);
        if (latestCheck && latestCheck.resendCount >= activeEnv.otpMaxResends) {
          return res.status(429).json({
            success: false,
            message: 'Maximum verification code resend limit reached. Please register again later.',
            data: { maxResendsExceeded: true },
          });
        }
        return res.status(429).json({
          success: false,
          message: `Please wait ${cooldownSeconds} seconds before requesting a new code.`,
          data: { cooldownRemaining: cooldownSeconds },
        });
      }

      // Dispatch new OTP via configured channel
      let sendResult;
      if (updatedChallenge.channel === 'email') {
        const providerName = activeEnv.emailProvider === 'resend' ? 'resend-api' : (activeEnv.emailProvider || 'resend-api');
        console.log(`[OTP-Resend] Email dispatch started via ${providerName} to: ${maskEmail(user.email)}`);
        sendResult = await sendSignupOtpEmail({
          to: user.email,
          name: user.name,
          otp,
          expiryMinutes: activeEnv.otpExpiryMinutes,
        });
      } else {
        console.log(`[OTP-Resend] SMS dispatch started to: ${maskPhoneNumber(user.phone)}`);
        sendResult = await sendSms({
          to: user.phone,
          message: `Your BentoBabu verification code is ${otp}. Valid for ${activeEnv.otpExpiryMinutes} minutes. Do not share it with anyone.`,
        });
      }

      if (!sendResult || !sendResult.success) {
        console.warn(`[OTP-Resend] OTP delivery failed via ${updatedChallenge.channel}: ${sendResult?.error || 'Unknown error'}`);
        return res.status(502).json({
          success: false,
          message: `Failed to deliver verification code via ${updatedChallenge.channel}. Please try again later.`,
        });
      }

      console.log(`[OTP-Resend] OTP delivery succeeded via ${updatedChallenge.channel}${sendResult?.messageId ? ` (ID: ${sendResult.messageId})` : ''}. Returning HTTP 200.`);

      return res.status(200).json({
        success: true,
        message: `A fresh verification code has been sent to your registered ${updatedChallenge.channel}.`,
        data: {
          challengeId: (challengeId && typeof challengeId === 'string') ? challengeId.trim() : undefined,
          channel: updatedChallenge.channel,
          destination: updatedChallenge.channel === 'email' ? maskEmail(user.email) : maskPhoneNumber(user.phone),
          maskedDestination: updatedChallenge.channel === 'email' ? maskEmail(user.email) : maskPhoneNumber(user.phone),
          cooldownSeconds: activeEnv.otpResendCooldownSeconds,
          cooldown: activeEnv.otpResendCooldownSeconds,
          resendCount: updatedChallenge.resendCount,
          maxResends: activeEnv.otpMaxResends,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/login
   * Unified login with Redis failed-attempt counter & HttpOnly cookies
   */
  static async login(req, res, next) {
    try {
      const { identifier, email, phone, password } = req.body;
      const loginInput = identifier || email || phone;

      if (!loginInput || !password) {
        return res.status(400).json({
          success: false,
          message: 'Please provide email/phone and password',
        });
      }

      const cleanInput = loginInput.trim();
      const cleanEmail = cleanInput.toLowerCase();
      const cleanPhone = normalizePhone(cleanInput);

      // 1. Check Redis security lockout status
      const lockout = await checkFailedLoginStatus(cleanInput);
      if (lockout.isLocked) {
        return res.status(429).json({
          success: false,
          message: `Account is temporarily locked due to repeated failed login attempts. Please try again in ${Math.ceil(lockout.ttlSecondsRemaining / 60)} minutes.`,
        });
      }

      // 2. Find user (clean conditions, avoiding querying empty phone)
      const conditions = [{ email: cleanEmail }];
      if (cleanPhone && cleanPhone.length === 10) {
        conditions.push({ phone: cleanPhone });
      }
      const user = await User.findOne({
        $or: conditions,
      }).select('+password');

      if (!user) {
        console.warn(`[AuthController.login] User not found for identifier: "${cleanInput}"`);
        const attempt = await recordFailedLogin(cleanInput);
        if (attempt.isLocked) {
          return res.status(429).json({
            success: false,
            message: 'Too many failed login attempts. Account is temporarily locked for 15 minutes.',
          });
        }
        const requestedContext = (req.headers?.['x-auth-context'] || '').toLowerCase();
        if (requestedContext === 'customer') {
          return res.status(401).json({
            success: false,
            code: 'USER_NOT_REGISTERED',
            message: 'You are not registered yet. Please register first.',
          });
        }
        return res.status(401).json({
          success: false,
          message: 'Invalid credentials. Please check your email/phone and password.',
        });
      }

      // 3. Check account active status
      if (!user.isActive) {
        console.warn(`[AuthController.login] Inactive user login attempt: "${cleanInput}"`);
        if (user.role === 'DELIVERY') {
          const application = await DeliveryApplication.findOne({ user: user._id }).sort({ createdAt: -1 });
          const status = application ? application.status : 'PENDING_APPROVAL';
          let message = 'Your delivery partner application is currently under review by our onboarding team.';
          if (status === 'REJECTED') {
            message = `Your delivery partner application was not approved.${application?.rejectionReason ? ` Reason: ${application.rejectionReason}` : ''}`;
          } else if (status === 'CORRECTIONS_REQUESTED') {
            message = `Corrections requested on your delivery application: ${application?.requestedCorrections || 'Please review your application.'}`;
          } else if (status === 'SUSPENDED') {
            message = 'Your delivery partner account has been suspended. Please contact support.';
          }

          return res.status(403).json({
            success: false,
            message,
            data: {
              requiresOnboardingReview: true,
              applicationStatus: status,
              applicationNumber: application?.applicationNumber || null,
              rejectionReason: application?.rejectionReason || null,
              requestedCorrections: application?.requestedCorrections || null,
            },
          });
        }

        return res.status(403).json({
          success: false,
          message: 'Your account is inactive or has been suspended. Please contact support.',
        });
      }

      // 4. Verify password
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        console.warn(`[AuthController.login] Password mismatch for identifier: "${cleanInput}"`);
        const attempt = await recordFailedLogin(cleanInput);
        if (attempt.isLocked) {
          return res.status(429).json({
            success: false,
            message: 'Too many failed login attempts. Account is temporarily locked for 15 minutes.',
          });
        }
        return res.status(401).json({
          success: false,
          message: 'Invalid credentials. Please check your email/phone and password.',
        });
      }

      // 5. Successful login: clear failed attempts
      await clearFailedLogin(cleanInput);

      // 6. Verify customer account verification status
      const activeEnv = validateEnv();
      if (user.role === 'CUSTOMER') {
        const isVerified = user.isEmailVerified || user.isPhoneVerified;
        if (!isVerified) {
          const channel = activeEnv.otpEmailEnabled ? 'email' : 'sms';
          const destination = channel === 'email' ? maskEmail(user.email) : maskPhoneNumber(user.phone);
          return res.status(403).json({
            success: false,
            message: 'Account not verified. Please verify your account before logging in.',
            data: {
              requiresVerification: true,
              channel,
              destination,
              maskedDestination: destination,
            },
          });
        }
      }

      console.log(`[AuthController.login] Successful login for: "${cleanInput}" (${user.role})`);

      // 7. Generate session-tracked JWTs and persist RefreshSession
      const sessionId = new mongoose.Types.ObjectId();
      const refreshToken = generateRefreshToken(user, { sessionId: sessionId.toString() });
      const accessToken = generateAccessToken(user);

      const tokenHash = hashToken(refreshToken);
      const refreshExpiryMs = parseDurationToMs(activeEnv.refreshTokenExpiresIn, 7 * 24 * 60 * 60 * 1000);
      const expiresAt = new Date(Date.now() + refreshExpiryMs);

      await RefreshSession.create({
        _id: sessionId,
        user: user._id,
        tokenHash,
        expiresAt,
      });

      // Clear any legacy cookie lingering at /api/v1/auth/refresh only if present in request
      const rawCookies = req.headers?.cookie || '';
      if (rawCookies.includes(activeEnv.refreshTokenCookieName) || rawCookies.includes('refreshToken')) {
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth/refresh'));
      }

      // Clear stale admin refresh cookie variants (legacy paths & host-only fallback) for ADMIN/KITCHEN only
      if (resolveAuthContext(user.role) === 'ADMIN') {
        AuthController.clearStaleAdminRefreshCookies(res, activeEnv);
      }

      // 8. Set HttpOnly cookies with isolated names based on role (Customer vs Admin vs Delivery)
      const cookieNames = getCookieNamesForRole(user.role);
      res.cookie(cookieNames.access, accessToken, getAccessTokenCookieOptions());
      res.cookie(cookieNames.refresh, refreshToken, getRefreshCookieOptions('/api/v1/auth'));

      return res.status(200).json({
        success: true,
        message: 'Login successful',
        data: {
          user: user.toJSON(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/google
   * Authenticates or creates customer accounts using verified Google Identity Services ID tokens
   */
  static async googleAuth(req, res, next) {
    try {
      const activeEnv = validateEnv();
      const rawToken = req.body?.idToken || req.body?.credential || req.body?.token;

      if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Google ID token is required',
        });
      }

      // Verify Google token
      let payload;
      try {
        payload = await GoogleAuthService.verifyIdToken(rawToken);
      } catch (tokenErr) {
        return res.status(tokenErr.statusCode || 401).json({
          success: false,
          message: tokenErr.message || 'Google token verification failed',
        });
      }

      const { googleId, email, name, picture, emailVerified } = payload;

      // 1. Check if user already exists by googleId
      let user = await User.findOne({ googleId });

      if (user) {
        // Enforce role boundary: Google authentication is strictly for customers
        if (user.role !== 'CUSTOMER') {
          return res.status(403).json({
            success: false,
            message: 'Google authentication is only permitted for customer accounts.',
          });
        }

        // Account status check
        if (!user.isActive) {
          return res.status(403).json({
            success: false,
            message: 'Your account is inactive or has been suspended. Please contact support.',
          });
        }

        // Update profile picture and ensure email verification if needed
        let modified = false;
        if (!user.profileImage && picture) {
          user.profileImage = picture;
          modified = true;
        }
        if (!user.isEmailVerified && emailVerified) {
          user.isEmailVerified = true;
          modified = true;
        }
        if (!user.authProviders.includes('google')) {
          user.authProviders.push('google');
          modified = true;
        }
        if (modified) {
          await user.save();
        }
      } else {
        // 2. Check if user exists by email
        const existingEmailUser = await User.findOne({ email });

        if (existingEmailUser) {
          // If already bound to a different Google sub, reject conflict
          if (existingEmailUser.googleId && existingEmailUser.googleId !== googleId) {
            return res.status(409).json({
              success: false,
              message: 'This email is already associated with a different Google account.',
            });
          }

          // Enforce role boundary
          if (existingEmailUser.role !== 'CUSTOMER') {
            return res.status(403).json({
              success: false,
              message: 'Google authentication is only permitted for customer accounts.',
            });
          }

          // Account status check
          if (!existingEmailUser.isActive) {
            return res.status(403).json({
              success: false,
              message: 'Your account is inactive or has been suspended. Please contact support.',
            });
          }

          // Link Google identity to existing customer
          existingEmailUser.googleId = googleId;
          if (!existingEmailUser.authProviders.includes('google')) {
            existingEmailUser.authProviders.push('google');
          }
          if (emailVerified) {
            existingEmailUser.isEmailVerified = true;
          }
          if (!existingEmailUser.profileImage && picture) {
            existingEmailUser.profileImage = picture;
          }
          await existingEmailUser.save();
          user = existingEmailUser;
        } else {
          // 3. First-time registration: create new customer account
          user = await User.create({
            name,
            email,
            googleId,
            authProviders: ['google'],
            role: 'CUSTOMER',
            isActive: true,
            isEmailVerified: emailVerified,
            isPhoneVerified: false,
            profileImage: picture || null,
          });
        }
      }

      // 4. Session & Cookie creation
      const sessionId = new mongoose.Types.ObjectId();
      const refreshToken = generateRefreshToken(user, { sessionId: sessionId.toString() });
      const accessToken = generateAccessToken(user);

      const tokenHash = hashToken(refreshToken);
      const refreshExpiryMs = parseDurationToMs(activeEnv.refreshTokenExpiresIn, 7 * 24 * 60 * 60 * 1000);
      const expiresAt = new Date(Date.now() + refreshExpiryMs);

      await RefreshSession.create({
        _id: sessionId,
        user: user._id,
        tokenHash,
        expiresAt,
      });

      // Clear legacy cookie if present
      const rawCookies = req.headers?.cookie || '';
      if (rawCookies.includes(activeEnv.refreshTokenCookieName) || rawCookies.includes('refreshToken')) {
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth/refresh'));
      }

      // Set customer cookies
      const cookieNames = getCookieNamesForRole(user.role);
      res.cookie(cookieNames.access, accessToken, getAccessTokenCookieOptions());
      res.cookie(cookieNames.refresh, refreshToken, getRefreshCookieOptions('/api/v1/auth'));

      return res.status(200).json({
        success: true,
        message: 'Google authentication successful',
        data: {
          user: user.toJSON(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Helper: Extracts all candidate refresh tokens from cookies, headers, and body
   * Supports isolated cookie namespaces per role (customer, admin, delivery)
   */
  static extractCandidateRefreshTokens(req, cookieName) {
    const tokens = [];

    // 1. From request body
    if (req.body?.refreshToken && typeof req.body.refreshToken === 'string') {
      tokens.push(req.body.refreshToken.trim());
    }

    const requestedContext = (req.headers?.['x-auth-context'] || '').toLowerCase();
    const prioritizedNames = [];
    if (requestedContext === 'admin') {
      prioritizedNames.push('bb_admin_refresh_token');
    } else if (requestedContext === 'delivery') {
      prioritizedNames.push('bb_delivery_refresh_token');
    } else if (requestedContext === 'customer') {
      prioritizedNames.push('bb_customer_refresh_token');
    }

    const allNamesToCheck = Array.from(new Set([
      ...prioritizedNames,
      'bb_customer_refresh_token',
      'bb_admin_refresh_token',
      'bb_delivery_refresh_token',
      cookieName,
      'bb_refresh_token',
      'refreshToken',
    ])).filter(Boolean);

    // 2. From parsed cookies (cookie-parser)
    if (req.cookies) {
      for (const name of allNamesToCheck) {
        if (req.cookies[name] && typeof req.cookies[name] === 'string') {
          tokens.push(req.cookies[name].trim());
        }
      }
    }

    // 3. Raw header parsing to catch multi-path cookies with duplicate names
    const rawCookieHeader = req.headers?.cookie;
    if (rawCookieHeader && typeof rawCookieHeader === 'string') {
      const parts = rawCookieHeader.split(';');
      for (const part of parts) {
        const equalIndex = part.indexOf('=');
        if (equalIndex > 0) {
          const key = part.slice(0, equalIndex).trim();
          const val = part.slice(equalIndex + 1).trim();
          if (allNamesToCheck.includes(key)) {
            if (val && !tokens.includes(val)) {
              tokens.push(val);
            }
          }
        }
      }
    }

    return Array.from(new Set(tokens.filter(Boolean)));
  }

  /**
   * Helper: Clears stale bb_admin_refresh_token cookie variants on legacy paths and host-only domain
   * without touching customer or delivery-partner cookies.
   */
  static clearStaleAdminRefreshCookies(res, activeEnv = validateEnv()) {
    const adminRefreshName = AUTH_COOKIE_NAMES.ADMIN.refresh;
    for (const legacyPath of ['/api/v1/auth/refresh', '/']) {
      res.clearCookie(adminRefreshName, getClearCookieOptions(legacyPath));
    }
    if (activeEnv.cookieDomain) {
      for (const p of ['/api/v1/auth', '/api/v1/auth/refresh', '/']) {
        const { domain: _omittedDomain, ...hostOnlyOpts } = getClearCookieOptions(p);
        res.clearCookie(adminRefreshName, hostOnlyOpts);
      }
    }
  }

  /**
   * POST /api/v1/auth/refresh
   * Validates refresh JWT, detects reuse, rotates token & session, issues fresh access cookie
   */
  static async refresh(req, res, next) {
    try {
      const activeEnv = validateEnv();
      const env = activeEnv;
      const dbName = mongoose.connection?.name || 'unknown';
      const collectionName = RefreshSession.collection?.name || 'refreshsessions';

      const candidateTokens = AuthController.extractCandidateRefreshTokens(req, activeEnv.refreshTokenCookieName);

      // Diagnostic Logging: Entry
      console.log('[RefreshDiagnostics][entry]', {
        refreshCookieExists: candidateTokens.length > 0,
        candidateCount: candidateTokens.length,
        dbName,
        collectionName,
      });

      if (candidateTokens.length === 0) {
        console.warn('[RefreshDiagnostics][failure]', {
          failureReason: 'Refresh token is missing from cookies and body',
          dbName,
          collectionName,
        });
        return res.status(401).json({
          success: false,
          message: 'Refresh token is missing. Please log in again.',
        });
      }

      // Evaluate all candidate tokens and rank matches:
      // 1. Active, unexpired session with tokenHash === candidateHash
      // 2. Active, unexpired session with previousTokenHash === candidateHash
      // 3. Revoked or expired (or hash-mismatched) matching session
      let activeCurrentMatch = null;
      let activePreviousMatch = null;
      let fallbackSessionMatch = null;
      const otherActivePreviousMatches = [];
      let legacyCandidate = null;
      let legacyDecoded = null;
      let legacyUser = null;
      let lastJwtError = null;
      let inactiveUserFound = false;

      const nowMs = Date.now();

      for (const tokenStr of candidateTokens) {
        let decoded;
        try {
          decoded = verifyRefreshToken(tokenStr);
        } catch (err) {
          lastJwtError = err;
          continue;
        }

        const userId = decoded.userId || decoded.id;
        if (!userId) continue;

        // Role & context isolation: check token claims upfront
        const requestedContext = (req.headers?.['x-auth-context'] || '').toLowerCase();
        if (decoded.role) {
          if (requestedContext === 'admin' && decoded.role !== 'ADMIN' && decoded.role !== 'KITCHEN') {
            continue;
          }
          if (requestedContext === 'delivery' && decoded.role !== 'DELIVERY' && decoded.role !== 'ADMIN') {
            continue;
          }
          if (requestedContext === 'customer' && decoded.role !== 'CUSTOMER') {
            continue;
          }
        }

        const user = await User.findById(userId);
        if (!user) continue;
        if (!user.isActive) {
          inactiveUserFound = true;
          continue;
        }

        // Role & context isolation: database verification fallback
        if (requestedContext === 'admin' && user.role !== 'ADMIN' && user.role !== 'KITCHEN') {
          continue;
        }
        if (requestedContext === 'delivery' && user.role !== 'DELIVERY' && user.role !== 'ADMIN') {
          continue;
        }
        if (requestedContext === 'customer' && user.role !== 'CUSTOMER') {
          continue;
        }

        const tokenHashVal = hashToken(tokenStr);

        // Search for existing session by sessionId claim or tokenHash/previousTokenHash
        let session = null;
        if (decoded.sessionId && mongoose.Types.ObjectId.isValid(decoded.sessionId)) {
          session = await RefreshSession.findOne({ _id: decoded.sessionId, user: user._id });
        }
        if (!session) {
          session = await RefreshSession.findOne({
            user: user._id,
            $or: [
              { tokenHash: tokenHashVal },
              { previousTokenHash: tokenHashVal },
            ],
          });
        }

        if (session) {
          const isRevoked = Boolean(session.revokedAt);
          const isExpired = Boolean(session.expiresAt && nowMs > new Date(session.expiresAt).getTime());
          const matchObj = {
            tokenStr,
            decoded,
            user,
            session,
            hash: tokenHashVal,
          };

          if (!isRevoked && !isExpired && session.tokenHash === tokenHashVal) {
            if (!activeCurrentMatch) {
              activeCurrentMatch = matchObj;
            }
          } else if (!isRevoked && !isExpired && session.previousTokenHash === tokenHashVal) {
            if (!activePreviousMatch) {
              activePreviousMatch = matchObj;
            }
            otherActivePreviousMatches.push(matchObj);
          } else if (!fallbackSessionMatch) {
            fallbackSessionMatch = matchObj;
          }
        } else if (!decoded.sessionId && !legacyCandidate) {
          // Valid legacy token from before session migration
          legacyCandidate = tokenStr;
          legacyDecoded = decoded;
          legacyUser = user;
        }
      }

      // If both a valid current-token match and a previous-token match from a DIFFERENT
      // active session are present outside the 10s grace window, preserve replay protection
      // by revoking that other replayed session while allowing the valid current session to proceed.
      if (activeCurrentMatch && otherActivePreviousMatches.length > 0) {
        const CONCURRENCY_GRACE_WINDOW_MS = 10000;
        const currentSessionId = activeCurrentMatch.session._id?.toString?.() || String(activeCurrentMatch.session._id);
        for (const prevMatch of otherActivePreviousMatches) {
          const prevSessionId = prevMatch.session._id?.toString?.() || String(prevMatch.session._id);
          if (prevSessionId !== currentSessionId) {
            const isWithinGraceWindow =
              prevMatch.session.rotatedAt &&
              (nowMs - new Date(prevMatch.session.rotatedAt).getTime() <= CONCURRENCY_GRACE_WINDOW_MS);
            if (!isWithinGraceWindow && !prevMatch.session.revokedAt) {
              prevMatch.session.revokedAt = new Date();
              await prevMatch.session.save();
            }
          }
        }
      }

      const chosenMatch = activeCurrentMatch || activePreviousMatch || fallbackSessionMatch;
      let selectedCandidate = chosenMatch ? chosenMatch.tokenStr : null;
      let selectedDecoded = chosenMatch ? chosenMatch.decoded : null;
      let selectedUser = chosenMatch ? chosenMatch.user : null;
      let selectedSession = chosenMatch ? chosenMatch.session : null;
      let selectedHash = chosenMatch ? chosenMatch.hash : null;

      // If no session-backed token matched, but a valid legacy token exists, use legacy candidate
      if (!selectedCandidate && legacyCandidate) {
        selectedCandidate = legacyCandidate;
        selectedDecoded = legacyDecoded;
        selectedUser = legacyUser;
        selectedHash = hashToken(legacyCandidate);
      }

      // Diagnostic Logging: Evaluation stage
      const hasVerifiedJwt = Boolean(selectedCandidate);
      console.log('[RefreshDiagnostics][evaluation]', {
        jwtVerificationSuccess: hasVerifiedJwt,
        decodedHasSessionId: Boolean(selectedDecoded?.sessionId),
        matchingSessionExists: Boolean(selectedSession),
        isSessionRevoked: Boolean(selectedSession?.revokedAt),
        isSessionExpired: Boolean(selectedSession?.expiresAt && new Date() > selectedSession.expiresAt),
        hashMatch: selectedSession
          ? (selectedSession.tokenHash === selectedHash ? 'current' : (selectedSession.previousTokenHash === selectedHash ? 'previous' : 'none'))
          : 'no_session',
        dbName,
        collectionName,
      });

      if (!selectedCandidate) {
        if (inactiveUserFound) {
          console.warn('[RefreshDiagnostics][failure]', {
            failureReason: 'Account is inactive or no longer exists',
            dbName,
            collectionName,
          });
          return res.status(401).json({
            success: false,
            message: 'Account is inactive or no longer exists.',
          });
        }

        console.warn('[RefreshDiagnostics][failure]', {
          failureReason: lastJwtError ? `JWT verification failed: ${lastJwtError.message}` : 'No valid candidate token found',
          dbName,
          collectionName,
        });
        return res.status(401).json({
          success: false,
          message: 'Invalid or expired refresh token. Please log in again.',
        });
      }

      // Case 1: Session found in database
      if (selectedSession) {
        if (selectedSession.revokedAt) {
          console.warn('[RefreshDiagnostics][failure]', {
            failureReason: 'Session has been revoked',
            dbName,
            collectionName,
          });
          return res.status(401).json({
            success: false,
            message: 'Session has been revoked. Please log in again.',
          });
        }

        if (selectedSession.expiresAt && new Date() > selectedSession.expiresAt) {
          console.warn('[RefreshDiagnostics][failure]', {
            failureReason: 'Refresh session expired in DB',
            dbName,
            collectionName,
          });
          return res.status(401).json({
            success: false,
            message: 'Refresh token has expired. Please log in again.',
          });
        }

        // Token reuse check with concurrency grace window (10 seconds)
        if (selectedSession.tokenHash !== selectedHash) {
          if (selectedSession.previousTokenHash === selectedHash) {
            const CONCURRENCY_GRACE_WINDOW_MS = 10000;
            const isWithinGraceWindow =
              selectedSession.rotatedAt &&
              (Date.now() - new Date(selectedSession.rotatedAt).getTime() <= CONCURRENCY_GRACE_WINDOW_MS);

            if (isWithinGraceWindow) {
              console.warn('[RefreshDiagnostics][concurrency_in_flight]', {
                message: 'In-flight concurrent refresh presented previous token within grace window. Returning 409 concurrent status without revoking active session.',
                dbName,
                collectionName,
              });
              // Return 409 Conflict with code CONCURRENT_REFRESH_IN_PROGRESS so secondary tabs/requests do NOT terminate the session
              return res.status(409).json({
                success: false,
                code: 'CONCURRENT_REFRESH_IN_PROGRESS',
                message: 'Refresh token has already been rotated by a concurrent request. Please retry with active session.',
              });
            }

            console.warn('[RefreshDiagnostics][failure]', {
              failureReason: 'Token reuse detected outside grace window. Revoking session.',
              dbName,
              collectionName,
            });
            selectedSession.revokedAt = new Date();
            await selectedSession.save();
            return res.status(401).json({
              success: false,
              code: 'SESSION_REVOKED_REUSE_DETECTED',
              message: 'Refresh token has already been used and rotated. Session revoked for security.',
            });
          }

          console.warn('[RefreshDiagnostics][failure]', {
            failureReason: 'Invalid refresh token hash mismatch',
            dbName,
            collectionName,
          });
          return res.status(401).json({
            success: false,
            code: 'INVALID_REFRESH_TOKEN',
            message: 'Invalid refresh token.',
          });
        }

        // Standard rotation: generate new tokens and update session document
        const newRefreshToken = generateRefreshToken(selectedUser, { sessionId: selectedSession._id.toString() });
        const newAccessToken = generateAccessToken(selectedUser);
        const newHash = hashToken(newRefreshToken);
        const refreshExpiryMs = parseDurationToMs(activeEnv.refreshTokenExpiresIn, 7 * 24 * 60 * 60 * 1000);

        selectedSession.previousTokenHash = selectedHash;
        selectedSession.tokenHash = newHash;
        selectedSession.rotatedAt = new Date();
        selectedSession.expiresAt = new Date(Date.now() + refreshExpiryMs);
        await selectedSession.save();

        // Clear any old duplicate cookie at /api/v1/auth/refresh to resolve path collision
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth/refresh'));
        if (resolveAuthContext(selectedUser.role) === 'ADMIN') {
          AuthController.clearStaleAdminRefreshCookies(res, activeEnv);
        }

        // Set rotated cookies with isolated role namespace
        const cookieNames = getCookieNamesForRole(selectedUser.role);
        res.cookie(cookieNames.access, newAccessToken, getAccessTokenCookieOptions());
        res.cookie(cookieNames.refresh, newRefreshToken, getRefreshCookieOptions('/api/v1/auth'));

        return res.status(200).json({
          success: true,
          message: 'Token refreshed successfully',
          data: {
            user: selectedUser.toJSON(),
          },
        });
      }

      // Case 2: No session found, but candidate is a valid legacy stateless token (without sessionId)
      if (!selectedDecoded.sessionId) {
        console.log('[RefreshDiagnostics][legacy_transition]', {
          message: 'Bootstrapping new RefreshSession for valid legacy stateless token',
          dbName,
          collectionName,
        });

        const newSessionId = new mongoose.Types.ObjectId();
        const newRefreshToken = generateRefreshToken(selectedUser, { sessionId: newSessionId.toString() });
        const newAccessToken = generateAccessToken(selectedUser);
        const newHash = hashToken(newRefreshToken);
        const refreshExpiryMs = parseDurationToMs(activeEnv.refreshTokenExpiresIn, 7 * 24 * 60 * 60 * 1000);

        await RefreshSession.create({
          _id: newSessionId,
          user: selectedUser._id,
          tokenHash: newHash,
          previousTokenHash: selectedHash,
          rotatedAt: new Date(),
          expiresAt: new Date(Date.now() + refreshExpiryMs),
        });

        // Clear legacy path cookie and set new session-tracked cookie
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth/refresh'));
        if (resolveAuthContext(selectedUser.role) === 'ADMIN') {
          AuthController.clearStaleAdminRefreshCookies(res, activeEnv);
        }

        // Set rotated cookies with isolated role namespace
        const cookieNames = getCookieNamesForRole(selectedUser.role);
        res.cookie(cookieNames.access, newAccessToken, getAccessTokenCookieOptions());
        res.cookie(cookieNames.refresh, newRefreshToken, getRefreshCookieOptions('/api/v1/auth'));

        return res.status(200).json({
          success: true,
          message: 'Token refreshed successfully',
          data: {
            user: selectedUser.toJSON(),
          },
        });
      }

      // Case 3: Token claimed a sessionId, but no session document exists in DB
      console.warn('[RefreshDiagnostics][failure]', {
        failureReason: 'Token contained sessionId but session document not found in DB',
        dbName,
        collectionName,
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh session. Please log in again.',
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/logout
   * Revokes current refresh session and clears authentication cookies
   */
  static async logout(req, res, next) {
    try {
      const activeEnv = validateEnv();
      const requestedContext = (req.headers?.['x-auth-context'] || '').toLowerCase();

      // Prioritize extracting the refresh token belonging to the logging-out context
      let rawRefreshToken = null;
      if (requestedContext === 'admin') {
        rawRefreshToken = req.cookies?.bb_admin_refresh_token;
      } else if (requestedContext === 'delivery') {
        rawRefreshToken = req.cookies?.bb_delivery_refresh_token;
      } else if (requestedContext === 'customer') {
        rawRefreshToken = req.cookies?.bb_customer_refresh_token;
      }

      if (!rawRefreshToken) {
        rawRefreshToken =
          req.cookies?.bb_customer_refresh_token ||
          req.cookies?.bb_admin_refresh_token ||
          req.cookies?.bb_delivery_refresh_token ||
          req.cookies?.[activeEnv.refreshTokenCookieName] ||
          req.cookies?.refreshToken ||
          req.cookies?.['bb_refresh_token'] ||
          req.body?.refreshToken;
      }

      if (rawRefreshToken && typeof rawRefreshToken === 'string') {
        try {
          const tokenHash = hashToken(rawRefreshToken);
          let sessionId = null;
          try {
            const decoded = verifyRefreshToken(rawRefreshToken);
            sessionId = decoded?.sessionId;
          } catch {
            const decoded = jwt.decode(rawRefreshToken);
            sessionId = decoded?.sessionId;
          }

          const query = {
            $or: [{ tokenHash }, { previousTokenHash: tokenHash }],
          };
          if (sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
            query.$or.push({ _id: sessionId });
          }

          await RefreshSession.updateMany(query, {
            $set: { revokedAt: new Date() },
          });
        } catch (sessionErr) {
          console.warn(`[AuthController.logout] Failed to revoke refresh session: ${sessionErr.message}`);
        }
      }

      // Clear isolated cookies based on requested context
      const cookiesToClear = [];
      if (requestedContext === 'admin') {
        cookiesToClear.push(AUTH_COOKIE_NAMES.ADMIN);
      } else if (requestedContext === 'delivery') {
        cookiesToClear.push(AUTH_COOKIE_NAMES.DELIVERY);
      } else if (requestedContext === 'customer') {
        cookiesToClear.push(AUTH_COOKIE_NAMES.CUSTOMER);
      } else {
        // Fallback: clear whatever specific cookies are present
        if (req.cookies?.bb_admin_refresh_token || req.cookies?.bb_admin_access_token) {
          cookiesToClear.push(AUTH_COOKIE_NAMES.ADMIN);
        }
        if (req.cookies?.bb_delivery_refresh_token || req.cookies?.bb_delivery_access_token) {
          cookiesToClear.push(AUTH_COOKIE_NAMES.DELIVERY);
        }
        if (req.cookies?.bb_customer_refresh_token || req.cookies?.bb_customer_access_token) {
          cookiesToClear.push(AUTH_COOKIE_NAMES.CUSTOMER);
        }
        if (cookiesToClear.length === 0) {
          cookiesToClear.push(AUTH_COOKIE_NAMES.CUSTOMER);
        }
      }

      for (const pair of cookiesToClear) {
        res.clearCookie(pair.access, getClearCookieOptions('/'));
        res.clearCookie(pair.refresh, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie(pair.refresh, getClearCookieOptions('/api/v1/auth'));
        res.clearCookie(pair.refresh, getClearCookieOptions('/'));
      }

      // Clear legacy cookie names if present in request
      const rawCookieHeader = req.headers?.cookie || '';
      if (rawCookieHeader.includes(activeEnv.refreshTokenCookieName) || rawCookieHeader.includes('refreshToken')) {
        res.clearCookie(activeEnv.accessTokenCookieName, getClearCookieOptions('/'));
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/'));
        res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth'));
        res.clearCookie('accessToken', getClearCookieOptions('/'));
        res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie('refreshToken', getClearCookieOptions('/'));
        res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth'));
      }
      res.clearCookie('bb_csrf_token', getClearCookieOptions('/'));

      return res.status(200).json({
        success: true,
        message: 'Logged out successfully',
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/logout-all
   * Revokes all active refresh sessions for the authenticated user and clears cookies
   */
  static async logoutAll(req, res, next) {
    try {
      const activeEnv = validateEnv();
      const userId = req.user?.id || req.user?._id;

      if (userId) {
        await RefreshSession.updateMany(
          { user: userId, revokedAt: null },
          { $set: { revokedAt: new Date() } }
        );
        await invalidateAuthUserCache(userId);
      }

      // Clear all role-specific auth cookies
      for (const pair of Object.values(AUTH_COOKIE_NAMES)) {
        res.clearCookie(pair.access, getClearCookieOptions('/'));
        res.clearCookie(pair.refresh, getClearCookieOptions('/api/v1/auth/refresh'));
        res.clearCookie(pair.refresh, getClearCookieOptions('/api/v1/auth'));
        res.clearCookie(pair.refresh, getClearCookieOptions('/'));
      }

      res.clearCookie(activeEnv.accessTokenCookieName, getClearCookieOptions('/'));
      res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth/refresh'));
      res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/'));
      res.clearCookie(activeEnv.refreshTokenCookieName, getClearCookieOptions('/api/v1/auth'));
      res.clearCookie('accessToken', getClearCookieOptions('/'));
      res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth/refresh'));
      res.clearCookie('refreshToken', getClearCookieOptions('/'));
      res.clearCookie('refreshToken', getClearCookieOptions('/api/v1/auth'));
      res.clearCookie('bb_csrf_token', getClearCookieOptions('/'));

      return res.status(200).json({
        success: true,
        message: 'Logged out from all devices successfully',
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/auth/me
   * Retrieves profile of authenticated user
   */
  static async getMe(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'User session not found',
        });
      }
      return res.status(200).json({
        success: true,
        data: {
          user: typeof req.user.toJSON === 'function' ? req.user.toJSON() : req.user,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * PATCH /api/v1/auth/profile
   * Updates allowed profile fields
   */
  static async updateProfile(req, res, next) {
    try {
      const { name, profileImage } = req.body;

      if (
        req.body.role ||
        req.body.isActive !== undefined ||
        req.body.isEmailVerified !== undefined ||
        req.body.isPhoneVerified !== undefined
      ) {
        return res.status(403).json({
          success: false,
          message: 'Modifying role, account status, or verification flags is forbidden.',
        });
      }

      if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
          return res.status(400).json({
            success: false,
            message: 'Name must be a valid non-empty string',
          });
        }
        req.user.name = name.trim();
      }

      if (profileImage !== undefined) {
        req.user.profileImage = profileImage;
      }

      await req.user.save();
      await invalidateAuthUserCache(req.user._id);

      return res.status(200).json({
        success: true,
        message: 'Profile updated successfully',
        data: {
          user: req.user.toJSON(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/verify-mobile-widget
   * Verifies mobile number using MSG91 OTP Widget access token
   */
  static async verifyMobileWidget(req, res, next) {
    const correlationId =
      req.headers['x-request-id'] ||
      req.headers['x-correlation-id'] ||
      `mwv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    try {
      const { mobile, accessToken } = req.body || {};

      if (!mobile) {
        return res.status(400).json({
          success: false,
          message: 'Mobile number is required.',
          code: 'MOBILE_REQUIRED',
        });
      }

      const cleanPhone = normalizePhone(mobile);
      if (!cleanPhone || cleanPhone.length !== 10 || !/^\d{10}$/.test(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid 10-digit Indian mobile number.',
          code: 'INVALID_MOBILE',
        });
      }

      if (!accessToken || typeof accessToken !== 'string' || !accessToken.trim()) {
        return res.status(400).json({
          success: false,
          message: 'MSG91 widget access token is required.',
          code: 'TOKEN_REQUIRED',
        });
      }

      try {
        const result = await Msg91WidgetService.verifyAccessToken({
          accessToken,
          expectedMobile: cleanPhone,
          correlationId,
        });

        // 1. If an existing user matches this phone, update their verification status
        const existingUser = await User.findOne({ phone: cleanPhone });
        if (existingUser) {
          existingUser.isPhoneVerified = true;
          await existingUser.save();
          await invalidateAuthUserCache(existingUser._id);
        }

        // 2. If authenticated user matches, update their verification status as well
        if (req.user && req.user._id) {
          await User.updateOne(
            { _id: req.user._id },
            { $set: { isPhoneVerified: true } }
          );
          await invalidateAuthUserCache(req.user._id);
        }

        return res.status(200).json({
          success: true,
          message: 'Mobile number verified successfully.',
          data: {
            verified: true,
            phone: cleanPhone,
            correlationId,
          },
        });
      } catch (verifyErr) {
        const statusCode = verifyErr.statusCode || (verifyErr.code === 'CONFIG_MISSING' ? 500 : 400);
        return res.status(statusCode).json({
          success: false,
          message: verifyErr.message || 'Mobile verification failed. Please try again.',
          code: verifyErr.code || 'VERIFICATION_FAILED',
          correlationId,
        });
      }
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/forgot-password
   * Public: Initiates role-scoped password recovery via Zoho Mail 6-digit OTP
   */
  static async forgotPassword(req, res, next) {
    try {
      const cleanEmail = normalizeEmail(req.body?.email);
      const accountType = typeof req.body?.accountType === 'string'
        ? req.body.accountType.trim().toUpperCase()
        : '';

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
        });
      }

      if (accountType !== 'CUSTOMER' && accountType !== 'DELIVERY') {
        return res.status(400).json({
          success: false,
          message: 'Account type must be CUSTOMER or DELIVERY.',
        });
      }

      const activeEnv = validateEnv();
      const cooldownSeconds = Math.max(15, parseInt(activeEnv.otpResendCooldownSeconds || '60', 10) || 60);
      const otpExpirySeconds = 5 * 60;

      // Per-email + role rate limit and resend cooldown via Redis (with DB fallback)
      const cooldownKey = `pwreset:cooldown:${accountType}:${cleanEmail}`;
      const reqCountKey = `pwreset:req:${accountType}:${cleanEmail}`;

      if (isRedisReady()) {
        try {
          const client = getRedisClient();
          const [cooldownTtl, reqCountStr] = await Promise.all([
            runWithTimeout(client.ttl(cooldownKey), REDIS_COMMAND_TIMEOUT_MS, 'TTL pwreset cooldown'),
            runWithTimeout(client.get(reqCountKey), REDIS_COMMAND_TIMEOUT_MS, 'GET pwreset reqCount'),
          ]);
          if (cooldownTtl > 0) {
            return res.status(429).json({
              success: false,
              message: `Please wait ${cooldownTtl} seconds before requesting another verification code.`,
              retryAfterSeconds: cooldownTtl,
            });
          }
          if (parseInt(reqCountStr || '0', 10) >= 5) {
            return res.status(429).json({
              success: false,
              message: 'Too many password reset requests. Please try again after 15 minutes.',
            });
          }
        } catch (redisErr) {
          console.warn('[PasswordReset] Redis rate-limit check warning:', redisErr.message);
        }
      }

      const genericResponse = {
        success: true,
        message: 'If an eligible account exists for this email, a 6-digit verification code has been sent.',
        data: {
          expiresInSeconds: otpExpirySeconds,
          resendCooldownSeconds: cooldownSeconds,
        },
      };

      // DB-backed cooldown fallback even when Redis is offline.
      // Return genericResponse (200) instead of 429 so account existence is never leaked when Redis is down.
      const recentChallenge = await PasswordResetChallenge.findOne({
        identifier: cleanEmail,
        accountType,
        otpConsumed: false,
        resetTokenConsumed: false,
      })
        .sort({ createdAt: -1 })
        .lean();

      if (recentChallenge && recentChallenge.lastSentAt) {
        const elapsedSec = Math.floor((Date.now() - new Date(recentChallenge.lastSentAt).getTime()) / 1000);
        if (elapsedSec < cooldownSeconds) {
          return res.status(200).json(genericResponse);
        }
      }

      // Record per-email request count & cooldown in Redis regardless of account existence (anti-enumeration)
      if (isRedisReady()) {
        try {
          const client = getRedisClient();
          const count = await runWithTimeout(client.incr(reqCountKey), REDIS_COMMAND_TIMEOUT_MS, 'INCR pwreset reqCount');
          if (count === 1) {
            await runWithTimeout(client.expire(reqCountKey, 15 * 60), REDIS_COMMAND_TIMEOUT_MS, 'EXPIRE pwreset reqCount');
          }
          await runWithTimeout(
            client.set(cooldownKey, '1', { EX: cooldownSeconds }),
            REDIS_COMMAND_TIMEOUT_MS,
            'SET pwreset cooldown'
          );
        } catch (redisErr) {
          console.warn('[PasswordReset] Redis rate-limit update warning:', redisErr.message);
        }
      }

      const user = await User.findOne({ email: cleanEmail }).select('_id name email role');

      // Never allow ADMIN/KITCHEN recovery or cross-role recovery; return generic response to prevent enumeration
      if (!user || user.role !== accountType) {
        return res.status(200).json(genericResponse);
      }

      const otp = generateNumericOtp(6);
      const otpSecret = activeEnv.otpSecret || activeEnv.jwtAccessSecret;
      const otpHash = hashOtp(otp, otpSecret);
      const now = new Date();
      const otpExpiresAt = new Date(now.getTime() + otpExpirySeconds * 1000);
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
      const cooldownCutoff = new Date(now.getTime() - cooldownSeconds * 1000);

      // Atomically claim either an expired-cooldown active challenge or create a new active challenge.
      // Combined with the partial unique index on (identifier, accountType) for active challenges,
      // simultaneous requests cannot bypass MongoDB cooldown or send duplicate OTP emails when Redis is offline.
      let challenge = await PasswordResetChallenge.findOneAndUpdate(
        {
          identifier: cleanEmail,
          accountType,
          otpConsumed: false,
          resetTokenConsumed: false,
          lastSentAt: { $lte: cooldownCutoff },
        },
        {
          $set: {
            user: user._id,
            otpHash,
            otpExpiresAt,
            attempts: 0,
            lastSentAt: now,
            expiresAt,
          },
        },
        { new: true }
      );

      if (!challenge) {
        const activeWithinCooldown = await PasswordResetChallenge.findOne({
          identifier: cleanEmail,
          accountType,
          otpConsumed: false,
          resetTokenConsumed: false,
        })
          .select('_id')
          .lean();

        if (activeWithinCooldown) {
          return res.status(200).json(genericResponse);
        }

        try {
          challenge = await PasswordResetChallenge.create({
            user: user._id,
            identifier: cleanEmail,
            accountType,
            otpHash,
            otpExpiresAt,
            lastSentAt: now,
            expiresAt,
          });
        } catch (createErr) {
          if (createErr && createErr.code === 11000) {
            return res.status(200).json(genericResponse);
          }
          throw createErr;
        }
      }

      const sendResult = await sendPasswordResetOtpEmail({
        to: cleanEmail,
        name: user.name,
        otp,
        expiryMinutes: 5,
      });

      if (!sendResult || !sendResult.success) {
        await PasswordResetChallenge.deleteOne({ _id: challenge._id }).catch(() => {});
        console.error(`[PasswordReset] Email delivery failed for ${maskEmail(cleanEmail)} (${accountType})`);
        return res.status(200).json(genericResponse);
      }

      return res.status(200).json(genericResponse);
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/verify-reset-otp
   * Public: Verifies 6-digit password reset OTP and issues a single-use short-lived reset token
   */
  static async verifyResetOtp(req, res, next) {
    try {
      const cleanEmail = normalizeEmail(req.body?.email);
      const accountType = typeof req.body?.accountType === 'string'
        ? req.body.accountType.trim().toUpperCase()
        : '';
      const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : String(req.body?.otp || '').trim();

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
        });
      }

      if (accountType !== 'CUSTOMER' && accountType !== 'DELIVERY') {
        return res.status(400).json({
          success: false,
          message: 'Account type must be CUSTOMER or DELIVERY.',
        });
      }

      if (!/^\d{6}$/.test(otp)) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a valid 6-digit verification code.',
        });
      }

      const failKey = `pwreset:verify:fail:${accountType}:${cleanEmail}`;
      if (isRedisReady()) {
        try {
          const client = getRedisClient();
          const failCount = parseInt(
            (await runWithTimeout(client.get(failKey), REDIS_COMMAND_TIMEOUT_MS, 'GET pwreset verify fail')) || '0',
            10
          );
          if (failCount >= 5) {
            return res.status(429).json({
              success: false,
              message: 'Too many incorrect verification attempts. Please request a new code after 15 minutes.',
            });
          }
        } catch (redisErr) {
          console.warn('[PasswordReset] Redis verify-fail check warning:', redisErr.message);
        }
      }

      const recordFail = async () => {
        if (!isRedisReady()) return;
        try {
          const client = getRedisClient();
          const cnt = await runWithTimeout(client.incr(failKey), REDIS_COMMAND_TIMEOUT_MS, 'INCR pwreset verify fail');
          if (cnt === 1) {
            await runWithTimeout(client.expire(failKey, 15 * 60), REDIS_COMMAND_TIMEOUT_MS, 'EXPIRE pwreset verify fail');
          }
        } catch {
          // safe fallback to MongoDB challenge attempts
        }
      };

      const now = new Date();
      // Atomically reserve an attempt slot before verifying the OTP hash to prevent concurrent brute-force races
      const challenge = await PasswordResetChallenge.findOneAndUpdate(
        {
          identifier: cleanEmail,
          accountType,
          otpConsumed: false,
          resetTokenConsumed: false,
          otpExpiresAt: { $gt: now },
          attempts: { $lt: 5 },
        },
        { $inc: { attempts: 1 } },
        { new: true, sort: { createdAt: -1 } }
      ).select('+otpHash');

      if (!challenge) {
        const latest = await PasswordResetChallenge.findOne({
          identifier: cleanEmail,
          accountType,
          otpConsumed: false,
          resetTokenConsumed: false,
        })
          .sort({ createdAt: -1 })
          .lean();

        if (latest && latest.attempts >= latest.maxAttempts) {
          await recordFail();
          return res.status(429).json({
            success: false,
            message: 'Maximum verification attempts exceeded. Please request a new code.',
          });
        }

        if (latest && latest.otpExpiresAt <= now) {
          await PasswordResetChallenge.updateOne(
            { _id: latest._id, otpConsumed: false },
            { $set: { otpConsumed: true, otpConsumedAt: now } }
          );
          await recordFail();
          return res.status(400).json({
            success: false,
            message: 'Verification code has expired. Please request a new code.',
          });
        }

        await recordFail();
        return res.status(400).json({
          success: false,
          message: 'Invalid or expired verification code.',
        });
      }

      const activeEnv = validateEnv();
      const otpSecret = activeEnv.otpSecret || activeEnv.jwtAccessSecret;
      const isMatch = verifyOtpHash(otp, challenge.otpHash, otpSecret);

      if (!isMatch) {
        await recordFail();
        return res.status(400).json({
          success: false,
          message: 'Invalid verification code. Please check and try again.',
        });
      }

      const resetToken = generateChallengeToken();
      const resetTokenHash = hashChallengeToken(resetToken);
      const resetTokenExpiresAt = new Date(now.getTime() + 10 * 60 * 1000);

      const consumedOtp = await PasswordResetChallenge.findOneAndUpdate(
        {
          _id: challenge._id,
          otpConsumed: false,
          attempts: { $lte: challenge.maxAttempts },
        },
        {
          $set: {
            otpConsumed: true,
            otpConsumedAt: now,
            resetTokenHash,
            resetTokenExpiresAt,
            expiresAt: resetTokenExpiresAt,
          },
        },
        { new: true }
      );

      if (!consumedOtp) {
        return res.status(400).json({
          success: false,
          message: 'Verification code has already been used.',
        });
      }

      if (isRedisReady()) {
        try {
          await runWithTimeout(getRedisClient().del(failKey), REDIS_COMMAND_TIMEOUT_MS, 'DEL pwreset verify fail');
        } catch {
          // ignore
        }
      }

      return res.status(200).json({
        success: true,
        message: 'Verification code confirmed. You may now create a new password.',
        data: {
          resetToken,
          expiresInSeconds: 600,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/reset-password
   * Public: Atomically consumes resetToken, updates password, and revokes sessions/caches
   */
  static async resetPassword(req, res, next) {
    try {
      const cleanEmail = normalizeEmail(req.body?.email);
      const accountType = typeof req.body?.accountType === 'string'
        ? req.body.accountType.trim().toUpperCase()
        : '';
      const resetToken = typeof req.body?.resetToken === 'string' ? req.body.resetToken.trim() : '';
      const newPassword = req.body?.newPassword;
      const confirmPassword = req.body?.confirmPassword;

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
        });
      }

      if (accountType !== 'CUSTOMER' && accountType !== 'DELIVERY') {
        return res.status(400).json({
          success: false,
          message: 'Account type must be CUSTOMER or DELIVERY.',
        });
      }

      if (!resetToken) {
        return res.status(400).json({
          success: false,
          message: 'Reset authorization token is required.',
        });
      }

      if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
        return res.status(400).json({
          success: false,
          message: 'Password must be at least 8 characters long.',
        });
      }

      if (newPassword.length > 128) {
        return res.status(400).json({
          success: false,
          message: 'Password cannot exceed 128 characters.',
        });
      }

      if (newPassword !== confirmPassword) {
        return res.status(400).json({
          success: false,
          message: 'Passwords do not match.',
        });
      }

      const resetTokenHash = hashChallengeToken(resetToken);
      const now = new Date();

      const consumedChallenge = await PasswordResetChallenge.findOneAndUpdate(
        {
          identifier: cleanEmail,
          accountType,
          otpConsumed: true,
          resetTokenHash,
          resetTokenConsumed: false,
          resetTokenExpiresAt: { $gt: now },
        },
        {
          $set: {
            resetTokenConsumed: true,
            resetTokenConsumedAt: now,
          },
        },
        { new: true }
      );

      if (!consumedChallenge) {
        return res.status(400).json({
          success: false,
          message: 'Reset session is invalid or has expired. Please start password recovery again.',
        });
      }

      const user = await User.findOne({
        _id: consumedChallenge.user,
        email: cleanEmail,
        role: accountType,
      }).select('_id email phone role');

      if (!user) {
        return res.status(400).json({
          success: false,
          message: 'Unable to reset password for this account.',
        });
      }

      const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      await User.updateOne(
        { _id: user._id, role: accountType },
        { $set: { password: hashedPassword } }
      );

      // Revoke all active refresh sessions, invalidate auth cache, and clear login lockouts
      await Promise.all([
        RefreshSession.updateMany(
          { user: user._id, revokedAt: null },
          { $set: { revokedAt: new Date() } }
        ),
        invalidateAuthUserCache(user._id),
        clearFailedLogin(cleanEmail),
        user.phone ? clearFailedLogin(user.phone) : Promise.resolve(),
      ]);

      return res.status(200).json({
        success: true,
        message: 'Password has been reset successfully. Please sign in with your new password.',
      });
    } catch (err) {
      next(err);
    }
  }
}

// Ensure both class methods and legacy property destructurings work seamlessly
AuthController.register = AuthController.register;
AuthController.login = AuthController.login;
AuthController.refresh = AuthController.refresh;
AuthController.logout = AuthController.logout;
AuthController.logoutAll = AuthController.logoutAll;
AuthController.getMe = AuthController.getMe;
AuthController.updateProfile = AuthController.updateProfile;
AuthController.verifyMobileWidget = AuthController.verifyMobileWidget;
AuthController.forgotPassword = AuthController.forgotPassword;
AuthController.verifyResetOtp = AuthController.verifyResetOtp;
AuthController.resetPassword = AuthController.resetPassword;

module.exports = AuthController;

/**
 * BentoBabu — Secure One-Time Production Admin Bootstrap / Restoration Script
 *
 * Creates ONE active ADMIN account when zero active ADMIN accounts exist and
 * the target normalized email does not already exist in `users`.
 *
 * Schema notes (verified against app/models/User.js):
 * - User model has NO pre-save password hashing hook; password is hashed once
 *   via bcryptjs (cost 12) matching AuthController and scripts/createAdmin.js.
 * - isEmailVerified and isPhoneVerified preserve schema defaults (false) and
 *   are never fabricated as true.
 * - phone is optional (sparse unique index) and omitted unless explicitly provided.
 *
 * Dry-run:
 *   DRY_RUN=true RECOVERY_ADMIN_EMAIL="aliptaghosh7@gmail.com" node scripts/restoreProductionAdmin.js
 *
 * Execute:
 *   CONFIRM_PRODUCTION_ADMIN_RESTORE=YES_CREATE_PRODUCTION_ADMIN \
 *   RECOVERY_ADMIN_EMAIL="aliptaghosh7@gmail.com" \
 *   RECOVERY_NEW_PASSWORD="<strong-password>" \
 *   node scripts/restoreProductionAdmin.js
 */

const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const localEnvPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(localEnvPath)) {
  require('dotenv').config({ path: localEnvPath });
} else {
  require('dotenv').config();
}

const { User } = require('../app/models');
const {
  initRedis,
  disconnectRedis,
  isRedisReady,
  checkFailedLoginStatus,
  clearFailedLogin,
} = require('../app/config/redis');

const BCRYPT_ROUNDS = 12;
const CONFIRMATION_TOKEN = 'YES_CREATE_PRODUCTION_ADMIN';

function maskEmail(email) {
  if (!email || !email.includes('@')) return '(invalid)';
  const [local, domain] = email.split('@');
  const maskedLocal =
    local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}***${local.slice(-1)}`;
  return `${maskedLocal}@${domain}`;
}

function isDisallowedHost(host = '') {
  const h = String(host).toLowerCase();
  return (
    h.includes('localhost') ||
    h.includes('127.0.0.1') ||
    h.includes('::1') ||
    h.includes('0.0.0.0')
  );
}

function isDisallowedDatabaseName(dbName = '') {
  const n = String(dbName).trim().toLowerCase();
  if (!n) return true;
  return (
    n === 'bentobabu_testing' ||
    n === 'bentobabu_test' ||
    n === 'test' ||
    n.endsWith('_test') ||
    n.endsWith('_testing') ||
    n.endsWith('-test') ||
    n.endsWith('-testing')
  );
}

function parseMongoUriTarget(uri) {
  const withoutScheme = uri.replace(/^mongodb(\+srv)?:\/\//i, '');
  const atIdx = withoutScheme.indexOf('@');
  const hostAndPath = atIdx >= 0 ? withoutScheme.slice(atIdx + 1) : withoutScheme;
  const slashIdx = hostAndPath.indexOf('/');
  const hostPart = slashIdx >= 0 ? hostAndPath.slice(0, slashIdx) : hostAndPath;
  const pathPart = slashIdx >= 0 ? hostAndPath.slice(slashIdx + 1) : '';
  const dbName = pathPart.split('?')[0].trim();
  return { hostPart, dbName };
}

async function runRestore(options = {}) {
  const env = options.env || process.env;
  const argv = options.argv || process.argv.slice(2);

  const isDryRun = env.DRY_RUN === 'true' || argv.includes('--dry-run');
  const allowTestDb = env.ALLOW_TEST_DB_FOR_RESTORE_TEST === 'true';

  const rawEmail = env.RECOVERY_ADMIN_EMAIL || '';
  const normalizedEmail = rawEmail.trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('RECOVERY_ADMIN_EMAIL must be set to a valid email address.');
  }

  const adminName = (env.RECOVERY_ADMIN_NAME || 'BentoBabu Administrator').trim();
  if (!adminName || adminName.length > 100) {
    throw new Error('RECOVERY_ADMIN_NAME must be 1–100 characters.');
  }

  const rawPhone = env.RECOVERY_ADMIN_PHONE ? String(env.RECOVERY_ADMIN_PHONE).trim() : '';
  if (rawPhone && !/^\d{10}$/.test(rawPhone)) {
    throw new Error('RECOVERY_ADMIN_PHONE, if provided, must be a valid 10-digit mobile number.');
  }

  const newPassword = env.RECOVERY_NEW_PASSWORD || '';
  if (!isDryRun) {
    if (env.CONFIRM_PRODUCTION_ADMIN_RESTORE !== CONFIRMATION_TOKEN) {
      throw new Error(
        `Write aborted: CONFIRM_PRODUCTION_ADMIN_RESTORE must equal "${CONFIRMATION_TOKEN}" (or run with DRY_RUN=true).`
      );
    }
    if (!newPassword || newPassword.length < 8) {
      throw new Error('RECOVERY_NEW_PASSWORD must be at least 8 characters long.');
    }
  }

  const mongoUri = env.MONGODB_URI || env.MONGO_URI || '';
  if (!mongoUri) {
    throw new Error('MONGODB_URI (or MONGO_URI) is not set. Refusing local fallback.');
  }

  const parsedTarget = parseMongoUriTarget(mongoUri);
  if (!allowTestDb) {
    if (isDisallowedHost(parsedTarget.hostPart)) {
      throw new Error('Safety abort: Refusing to connect to localhost/loopback MongoDB host.');
    }
    if (isDisallowedDatabaseName(parsedTarget.dbName)) {
      throw new Error(
        `Safety abort: Refusing to run against test/unspecified database "${parsedTarget.dbName || '(none)'}".`
      );
    }
  }

  let connectedHere = false;
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(mongoUri, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 30000,
    });
    connectedHere = true;
  }

  try {
    const activeDbName = mongoose.connection.name;
    const activeHost = mongoose.connection.host;

    if (!allowTestDb) {
      if (isDisallowedHost(activeHost) || isDisallowedDatabaseName(activeDbName)) {
        throw new Error(
          `Safety abort: Connected database "${activeDbName}" on host "${activeHost}" is not allowed.`
        );
      }
    }

    await initRedis();

    const [activeAdminCount, existingEmailDoc, existingPhoneDoc, lockoutBefore, userIndexes] =
      await Promise.all([
        User.countDocuments({ role: 'ADMIN', isActive: true }),
        User.exists({ email: normalizedEmail }),
        rawPhone ? User.exists({ phone: rawPhone }) : Promise.resolve(null),
        checkFailedLoginStatus(normalizedEmail),
        User.collection.indexes().catch(() => []),
      ]);

    const phoneIndex = userIndexes.find((idx) => idx.name === 'phone_1') || null;
    const isPhoneIndexSafeForNull = Boolean(
      !phoneIndex || phoneIndex.sparse === true || phoneIndex.partialFilterExpression
    );

    if (activeAdminCount > 0) {
      throw new Error(
        `Abort: ${activeAdminCount} active ADMIN account(s) already exist in "${activeDbName}". Refusing duplicate admin creation.`
      );
    }
    if (existingEmailDoc) {
      throw new Error(
        `Abort: A user record already exists for ${maskEmail(normalizedEmail)}. Use recoverAdminAccess.js instead of creating a duplicate.`
      );
    }
    if (existingPhoneDoc) {
      throw new Error('Abort: A user record already exists with the supplied RECOVERY_ADMIN_PHONE.');
    }

    const preflightAudit = {
      timestamp: new Date().toISOString(),
      action: 'PRODUCTION_ADMIN_BOOTSTRAP_PREFLIGHT',
      mode: isDryRun ? 'DRY_RUN' : 'EXECUTE',
      database: activeDbName,
      email: maskEmail(normalizedEmail),
      role: 'ADMIN',
      hasPhoneProvided: Boolean(rawPhone),
      phoneIndexSafeForMissing: isPhoneIndexSafeForNull,
      activeAdminCount,
      redisReady: isRedisReady(),
      lockoutBefore,
    };
    console.log('[AdminRestore]', JSON.stringify(preflightAudit));

    if (!rawPhone && !isPhoneIndexSafeForNull) {
      const msg =
        'phone_1 index on users is unique but non-sparse (missing/null phones collide). Either supply RECOVERY_ADMIN_PHONE or migrate phone_1 to a partial unique index first.';
      if (isDryRun) {
        console.warn('[AdminRestore][WARN]', msg);
      } else {
        throw new Error(`Abort: ${msg}`);
      }
    }

    if (isDryRun) {
      return {
        mode: 'DRY_RUN',
        database: activeDbName,
        email: maskEmail(normalizedEmail),
        created: false,
        lockoutBefore,
      };
    }

    // User schema has no pre-save hashing hook; hash once with bcrypt cost 12
    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    const userPayload = {
      name: adminName,
      email: normalizedEmail,
      password: hashedPassword,
      role: 'ADMIN',
      isActive: true,
      isEmailVerified: false,
      isPhoneVerified: false,
      authProviders: ['local'],
    };
    if (rawPhone) {
      userPayload.phone = rawPhone;
    }

    const createdAdmin = await User.create(userPayload);

    // Clear only the failed-login lockout for the exact normalized email AFTER successful creation
    await clearFailedLogin(normalizedEmail);
    const lockoutAfter = await checkFailedLoginStatus(normalizedEmail);

    const auditRecord = {
      timestamp: new Date().toISOString(),
      action: 'PRODUCTION_ADMIN_BOOTSTRAP',
      database: activeDbName,
      userId: String(createdAdmin._id),
      email: maskEmail(normalizedEmail),
      role: createdAdmin.role,
      isActive: createdAdmin.isActive,
      isEmailVerified: createdAdmin.isEmailVerified,
      isPhoneVerified: createdAdmin.isPhoneVerified,
      lockoutCleared: !lockoutAfter.isLocked && lockoutAfter.count === 0,
      lockoutAfter,
    };
    console.log('[AdminRestore][AUDIT]', JSON.stringify(auditRecord));

    return {
      mode: 'EXECUTE',
      database: activeDbName,
      userId: String(createdAdmin._id),
      role: createdAdmin.role,
      isActive: createdAdmin.isActive,
      isEmailVerified: createdAdmin.isEmailVerified,
      isPhoneVerified: createdAdmin.isPhoneVerified,
      created: true,
      lockoutAfter,
    };
  } finally {
    await disconnectRedis();
    if (connectedHere && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  runRestore()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('[AdminRestore] FAILED:', err.message);
      process.exit(1);
    });
}

module.exports = {
  runRestore,
  isDisallowedHost,
  isDisallowedDatabaseName,
  parseMongoUriTarget,
  CONFIRMATION_TOKEN,
};

/**
 * BentoBabu — Secure One-Time Production Admin Password & Lockout Recovery
 *
 * Strictly scoped to resetting the password and clearing the Redis login-lockout
 * key (`auth:failed:<email>`) for ONE existing, active ADMIN or KITCHEN user.
 *
 * Never creates users, never changes roles/isActive, never touches business data,
 * and never prints credentials, hashes, or connection URIs.
 *
 * Dry-run:
 *   DRY_RUN=true RECOVERY_ADMIN_EMAIL="admin@bentobabu.in" node scripts/recoverAdminAccess.js
 *
 * Execute:
 *   CONFIRM_PRODUCTION_ADMIN_RECOVERY=YES_RESET_ADMIN_PASSWORD \
 *   RECOVERY_ADMIN_EMAIL="admin@bentobabu.in" \
 *   RECOVERY_NEW_PASSWORD="<new-strong-password>" \
 *   node scripts/recoverAdminAccess.js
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
const CONFIRMATION_TOKEN = 'YES_RESET_ADMIN_PASSWORD';
const ALLOWED_ROLES = ['ADMIN', 'KITCHEN'];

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
  // Extract host list and db path without ever logging credentials
  const withoutScheme = uri.replace(/^mongodb(\+srv)?:\/\//i, '');
  const atIdx = withoutScheme.indexOf('@');
  const hostAndPath = atIdx >= 0 ? withoutScheme.slice(atIdx + 1) : withoutScheme;
  const slashIdx = hostAndPath.indexOf('/');
  const hostPart = slashIdx >= 0 ? hostAndPath.slice(0, slashIdx) : hostAndPath;
  const pathPart = slashIdx >= 0 ? hostAndPath.slice(slashIdx + 1) : '';
  const dbName = pathPart.split('?')[0].trim();
  return { hostPart, dbName };
}

async function runRecovery(options = {}) {
  const env = options.env || process.env;
  const argv = options.argv || process.argv.slice(2);

  const isDryRun =
    env.DRY_RUN === 'true' ||
    argv.includes('--dry-run');

  const allowTestDb = env.ALLOW_TEST_DB_FOR_RECOVERY_TEST === 'true';

  const rawEmail = env.RECOVERY_ADMIN_EMAIL || '';
  const normalizedEmail = rawEmail.trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('RECOVERY_ADMIN_EMAIL must be set to a valid email address.');
  }

  const newPassword = env.RECOVERY_NEW_PASSWORD || '';
  if (!isDryRun) {
    if (env.CONFIRM_PRODUCTION_ADMIN_RECOVERY !== CONFIRMATION_TOKEN) {
      throw new Error(
        `Write aborted: CONFIRM_PRODUCTION_ADMIN_RECOVERY must equal "${CONFIRMATION_TOKEN}" (or run with DRY_RUN=true).`
      );
    }
    if (!newPassword || newPassword.length < 8) {
      throw new Error('RECOVERY_NEW_PASSWORD must be at least 8 characters long.');
    }
  }

  const mongoUri = env.MONGODB_URI || env.MONGO_URI || '';
  if (!mongoUri) {
    throw new Error('MONGODB_URI (or MONGO_URI) is not set. Refusing to fall back to a local database.');
  }

  const parsedTarget = parseMongoUriTarget(mongoUri);
  if (!allowTestDb) {
    if (isDisallowedHost(parsedTarget.hostPart)) {
      throw new Error('Safety abort: Refusing to connect to a localhost/loopback MongoDB host.');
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
          `Safety abort: Connected database "${activeDbName}" on host "${activeHost}" is not an allowed production database.`
        );
      }
    }

    await initRedis();

    const matches = await User.find({ email: normalizedEmail })
      .select('_id email role isActive isEmailVerified isPhoneVerified')
      .lean();

    if (matches.length === 0) {
      throw new Error(`Abort: No user account found for ${maskEmail(normalizedEmail)}.`);
    }
    if (matches.length > 1) {
      throw new Error(`Abort: Multiple user records (${matches.length}) matched ${maskEmail(normalizedEmail)}.`);
    }

    const target = matches[0];
    if (!ALLOWED_ROLES.includes(target.role)) {
      throw new Error(
        `Abort: Account ${maskEmail(normalizedEmail)} has unexpected role "${target.role}". Expected ADMIN or KITCHEN.`
      );
    }
    if (target.isActive !== true) {
      throw new Error(
        `Abort: Account ${maskEmail(normalizedEmail)} is inactive (isActive=${target.isActive}).`
      );
    }

    const lockoutBefore = await checkFailedLoginStatus(normalizedEmail);

    console.log('[AdminRecovery] Target verified:', {
      database: activeDbName,
      userId: String(target._id),
      email: maskEmail(normalizedEmail),
      role: target.role,
      isActive: target.isActive,
      redisReady: isRedisReady(),
      lockoutBefore,
      mode: isDryRun ? 'DRY_RUN' : 'EXECUTE',
    });

    if (isDryRun) {
      return {
        mode: 'DRY_RUN',
        database: activeDbName,
        userId: String(target._id),
        role: target.role,
        lockoutBefore,
        updated: false,
      };
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const updateResult = await User.updateOne(
      {
        _id: target._id,
        email: normalizedEmail,
        role: target.role,
        isActive: true,
      },
      {
        $set: { password: hashedPassword },
      }
    );

    if (!updateResult || updateResult.matchedCount !== 1 || updateResult.modifiedCount !== 1) {
      throw new Error('Abort: Password update did not match/modify the verified account.');
    }

    await clearFailedLogin(normalizedEmail);
    const lockoutAfter = await checkFailedLoginStatus(normalizedEmail);

    console.log('[AdminRecovery] Recovery completed:', {
      database: activeDbName,
      userId: String(target._id),
      email: maskEmail(normalizedEmail),
      passwordUpdated: true,
      lockoutCleared: !lockoutAfter.isLocked && lockoutAfter.count === 0,
      lockoutAfter,
    });

    return {
      mode: 'EXECUTE',
      database: activeDbName,
      userId: String(target._id),
      role: target.role,
      passwordUpdated: true,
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
  runRecovery()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('[AdminRecovery] FAILED:', err.message);
      process.exit(1);
    });
}

module.exports = {
  runRecovery,
  isDisallowedHost,
  isDisallowedDatabaseName,
  parseMongoUriTarget,
  CONFIRMATION_TOKEN,
};

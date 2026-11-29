/**
 * BentoBabu Auth User Cache Service (F2)
 *
 * Caches a minimal, non-secret user projection in Redis for fast JWT authorization
 * checks while preserving immediate invalidation on account/role mutations,
 * bypass on security-sensitive routes, stampede coalescing, and safe DB fallback.
 */

const { User } = require('../models');
const { redisGet, redisSet, redisDel, isRedisReady } = require('../config/redis');

const AUTH_USER_CACHE_PREFIX = 'auth:user:v1:';
const AUTH_USER_CACHE_TTL_SEC = Math.max(
  5,
  parseInt(process.env.AUTH_USER_CACHE_TTL_SEC || '30', 10) || 30
);

// Single-flight map to coalesce concurrent DB lookups for the same userId on cache miss
const inFlightUserLoads = new Map();

const SENSITIVE_BYPASS_PREFIXES = [
  '/api/v1/auth/update-profile',
  '/api/v1/auth/verify-mobile-widget',
  '/api/v1/auth/logout-all',
  '/api/v1/admin/users',
  '/api/v1/admin/delivery-operations',
  '/api/v1/admin/delivery-applications',
  '/api/v1/orders',
  '/api/v1/payments',
];

function getAuthUserCacheKey(userId) {
  return `${AUTH_USER_CACHE_PREFIX}${String(userId)}`;
}

function isSensitiveAuthBypassRoute(urlPath = '') {
  const normalized = String(urlPath).split('?')[0];
  return SENSITIVE_BYPASS_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/**
 * Strips all secrets, tokens, and unnecessary fields before caching in Redis.
 */
function toSafeAuthProjection(userDoc) {
  if (!userDoc) return null;
  const plain = typeof userDoc.toObject === 'function' ? userDoc.toObject() : userDoc;
  return {
    _id: plain._id ? String(plain._id) : String(plain.id),
    name: plain.name || '',
    email: plain.email || '',
    phone: plain.phone || undefined,
    role: plain.role || 'CUSTOMER',
    isActive: plain.isActive !== false,
    isEmailVerified: Boolean(plain.isEmailVerified),
    isPhoneVerified: Boolean(plain.isPhoneVerified),
    profileImage: plain.profileImage || null,
    authProviders: Array.isArray(plain.authProviders) ? plain.authProviders : ['local'],
    notificationPreferences: plain.notificationPreferences || undefined,
    createdAt: plain.createdAt || undefined,
    updatedAt: plain.updatedAt || undefined,
  };
}

async function getCachedAuthUser(userId) {
  if (!userId || !isRedisReady()) return null;
  const cached = await redisGet(getAuthUserCacheKey(userId));
  if (!cached || !cached._id) return null;
  return cached;
}

async function setCachedAuthUser(userDoc) {
  if (!userDoc || !isRedisReady()) return false;
  const projection = toSafeAuthProjection(userDoc);
  if (!projection || !projection._id) return false;
  return redisSet(getAuthUserCacheKey(projection._id), projection, AUTH_USER_CACHE_TTL_SEC);
}

async function invalidateAuthUserCache(userId) {
  if (!userId) return 0;
  return redisDel(getAuthUserCacheKey(userId));
}

/**
 * Loads authoritative user state, using Redis cache when allowed and falling back
 * to MongoDB whenever cache misses, Redis is unavailable, or route is sensitive.
 */
async function loadAuthorizedUser(userId, { bypassCache = false } = {}) {
  if (!userId) return { user: null, source: 'none' };
  const idStr = String(userId);

  if (!bypassCache) {
    const cached = await getCachedAuthUser(idStr);
    if (cached) {
      return { user: User.hydrate(cached), source: 'cache' };
    }
  }

  if (bypassCache) {
    const user = await User.findById(idStr);
    if (user) {
      setCachedAuthUser(user).catch(() => {});
    }
    return { user, source: 'db' };
  }

  let pending = inFlightUserLoads.get(idStr);
  if (!pending) {
    pending = User.findById(idStr)
      .then((user) => {
        if (user) {
          setCachedAuthUser(user).catch(() => {});
        }
        return user;
      })
      .finally(() => {
        inFlightUserLoads.delete(idStr);
      });
    inFlightUserLoads.set(idStr, pending);
  }

  const user = await pending;
  return { user, source: 'db' };
}

module.exports = {
  AUTH_USER_CACHE_PREFIX,
  AUTH_USER_CACHE_TTL_SEC,
  getAuthUserCacheKey,
  isSensitiveAuthBypassRoute,
  toSafeAuthProjection,
  getCachedAuthUser,
  setCachedAuthUser,
  invalidateAuthUserCache,
  loadAuthorizedUser,
};

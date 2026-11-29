process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const redisConfig = require('../app/config/redis');
const { User, DeliveryApplication } = require('../app/models');
const { generateAccessToken } = require('../app/utils/token');
const { authenticate } = require('../app/middleware/authMiddleware');
const AdminUserController = require('../app/controllers/adminUserController');
const AuthController = require('../app/controllers/authController');
const DeliveryOnboardingController = require('../app/controllers/deliveryOnboardingController');
const {
  getAuthUserCacheKey,
  invalidateAuthUserCache,
  toSafeAuthProjection,
} = require('../app/services/authCacheService');

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    cookies: {},
    clearedCookies: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
    cookie(name, val) {
      this.cookies[name] = val;
      return this;
    },
    clearCookie(name) {
      this.clearedCookies.push(name);
      return this;
    },
  };
}

function makeReq(token, url = '/api/v1/menu') {
  return {
    originalUrl: url,
    url,
    cookies: {},
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: {},
  };
}

async function invokeAuth(req) {
  const res = createMockRes();
  let nextCalled = false;
  let nextErr = null;
  await authenticate(req, res, (err) => {
    if (err) nextErr = err;
    else nextCalled = true;
  });
  return { res, nextCalled, nextErr };
}

async function runTests() {
  console.log('\n================================================================');
  console.log('   BENTO BABU — PHASE 3 F2 AUTH CACHE VERIFICATION SUITE        ');
  console.log('================================================================\n');

  await connectDB();
  await redisConfig.initRedis();
  assert.strictEqual(redisConfig.isRedisReady(), true, 'Redis must be connected for F2 tests');

  const ts = Date.now();
  let user = null;
  let admin = null;
  let onboardingUser = null;

  try {
    user = await User.create({
      name: `F2 Auth User ${ts}`,
      email: `f2_auth_${ts}@example.com`,
      phone: `97${String(ts).slice(-8)}`,
      password: 'HashedPasswordSecret123',
      role: 'CUSTOMER',
      isActive: true,
      isVerified: true,
    });

    admin = await User.create({
      name: `F2 Admin ${ts}`,
      email: `f2_admin_${ts}@example.com`,
      phone: `96${String(ts).slice(-8)}`,
      password: 'AdminPasswordSecret123',
      role: 'ADMIN',
      isActive: true,
      isVerified: true,
    });

    const userId = user._id.toString();
    const token = generateAccessToken(user);

    // Ensure clean cache
    await invalidateAuthUserCache(userId);

    // Count User.findById calls
    let dbLookups = 0;
    const origFindById = User.findById.bind(User);
    User.findById = function spiedFindById(...args) {
      dbLookups += 1;
      return origFindById(...args);
    };

    try {
      // 1. First authenticated request -> DB lookup (cache miss) + caches safe projection
      const missStart = performance.now();
      const req1 = makeReq(token, '/api/v1/products');
      const r1 = await invokeAuth(req1);
      const missMs = performance.now() - missStart;
      assert.strictEqual(r1.nextCalled, true, 'First auth request must succeed');
      assert.strictEqual(dbLookups, 1, 'First request should hit MongoDB once');
      assert.strictEqual(req1.user.role, 'CUSTOMER');
      assert.strictEqual(typeof req1.user.toJSON, 'function');

      // Wait briefly for non-blocking setCachedAuthUser
      await new Promise((r) => setTimeout(r, 30));

      // Verify no secrets in cached projection
      const rawCached = await redisConfig.redisGet(getAuthUserCacheKey(userId));
      assert.ok(rawCached, 'Safe projection should be cached in Redis');
      assert.strictEqual(rawCached.password, undefined, 'Password must NEVER be cached');
      assert.strictEqual(rawCached.googleId, undefined, 'googleId must NEVER be cached');

      // 2. Repeated request cache hit -> 0 DB lookups
      const hitStart = performance.now();
      const req2 = makeReq(token, '/api/v1/products');
      const r2 = await invokeAuth(req2);
      const hitMs = performance.now() - hitStart;
      assert.strictEqual(r2.nextCalled, true, 'Cached auth request must succeed');
      assert.strictEqual(dbLookups, 1, 'Second request must hit Redis cache with 0 DB lookups');
      assert.strictEqual(typeof req2.user.save, 'function', 'Hydrated user must support Mongoose .save()');

      console.log(
        `[Measurement F2] Cache miss (MongoDB): ${missMs.toFixed(2)}ms (1 DB lookup) | Cache hit (Redis): ${hitMs.toFixed(2)}ms (0 DB lookups)`
      );

      // 3 & 4. Redis unavailable / error fallback -> falls back to MongoDB safely
      const origRedisGet = redisConfig.getRedisClient().get.bind(redisConfig.getRedisClient());
      redisConfig.getRedisClient().get = () => Promise.reject(new Error('Simulated Redis timeout'));
      const reqFallback = makeReq(token, '/api/v1/products');
      const rFallback = await invokeAuth(reqFallback);
      assert.strictEqual(rFallback.nextCalled, true, 'Redis error must fall back cleanly to MongoDB');
      assert.strictEqual(dbLookups, 2, 'Redis error fallback should query MongoDB');
      redisConfig.getRedisClient().get = origRedisGet;

      // 5. User not found -> 401
      const ghostId = new mongoose.Types.ObjectId().toString();
      const ghostToken = generateAccessToken({ _id: ghostId, role: 'CUSTOMER' });
      const rGhost = await invokeAuth(makeReq(ghostToken, '/api/v1/products'));
      assert.strictEqual(rGhost.nextCalled, false);
      assert.strictEqual(rGhost.res.statusCode, 401);

      // 6. Disabled user via AdminUserController -> cache immediately invalidated, next request rejected 401!
      await AdminUserController.updateUserStatus(
        {
          user: admin,
          params: { id: userId },
          body: { isActive: false },
        },
        createMockRes(),
        (e) => {
          if (e) throw e;
        }
      );
      const cachedAfterDisable = await redisConfig.redisGet(getAuthUserCacheKey(userId));
      assert.strictEqual(cachedAfterDisable, null, 'Disabling user must invalidate auth cache immediately');
      const rDisabled = await invokeAuth(makeReq(token, '/api/v1/products'));
      assert.strictEqual(rDisabled.nextCalled, false);
      assert.strictEqual(rDisabled.res.statusCode, 401);

      // 7. Account reactivation -> cache invalidated, next request succeeds
      await AdminUserController.updateUserStatus(
        {
          user: admin,
          params: { id: userId },
          body: { isActive: true },
        },
        createMockRes(),
        (e) => {
          if (e) throw e;
        }
      );
      const rReactivated = await invokeAuth(makeReq(token, '/api/v1/products'));
      assert.strictEqual(rReactivated.nextCalled, true, 'Reactivated user must be authorized immediately');

      // 8. Role change & privilege revocation -> cache invalidated immediately
      await AdminUserController.updateUserRole(
        {
          user: admin,
          params: { id: userId },
          body: { role: 'KITCHEN' },
        },
        createMockRes(),
        (e) => {
          if (e) throw e;
        }
      );
      const cachedAfterRole = await redisConfig.redisGet(getAuthUserCacheKey(userId));
      assert.strictEqual(cachedAfterRole, null, 'Role change must invalidate auth cache immediately');
      const kitchenReq = makeReq(generateAccessToken({ _id: userId, role: 'KITCHEN' }), '/api/v1/admin/orders');
      const rRole = await invokeAuth(kitchenReq);
      assert.strictEqual(rRole.nextCalled, true);
      assert.strictEqual(kitchenReq.user.role, 'KITCHEN');

      // 9 & 10. Profile update & logoutAll invalidate cache
      await new Promise((r) => setTimeout(r, 20));
      const profileReq = makeReq(token, '/api/v1/auth/update-profile');
      // Sensitive route bypasses cache!
      const beforeSensitiveDb = dbLookups;
      await invokeAuth(profileReq);
      assert.strictEqual(dbLookups, beforeSensitiveDb + 1, 'Sensitive route must bypass cache and hit MongoDB');

      profileReq.body = { name: `Updated F2 ${ts}` };
      await AuthController.updateProfile(profileReq, createMockRes(), (e) => {
        if (e) throw e;
      });
      assert.strictEqual(
        await redisConfig.redisGet(getAuthUserCacheKey(userId)),
        null,
        'updateProfile must invalidate auth cache'
      );

      // LogoutAll invalidates cache
      await AuthController.logoutAll(
        { user: { id: userId, _id: user._id }, cookies: {}, headers: {} },
        createMockRes(),
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(
        await redisConfig.redisGet(getAuthUserCacheKey(userId)),
        null,
        'logoutAll must invalidate auth cache'
      );

      // 11. Concurrent requests on cold cache -> single-flight coalescing (1 DB lookup total)
      await invalidateAuthUserCache(userId);
      const beforeBurst = dbLookups;
      const burstResults = await Promise.all(
        Array.from({ length: 10 }, () => invokeAuth(makeReq(generateAccessToken({ _id: userId, role: 'KITCHEN' }), '/api/v1/products')))
      );
      for (const br of burstResults) {
        assert.strictEqual(br.nextCalled, true);
      }
      assert.strictEqual(
        dbLookups - beforeBurst,
        1,
        `10 concurrent cold auth requests must coalesce to 1 DB lookup, got ${dbLookups - beforeBurst}`
      );

      // 12. Invalid / expired JWT -> 401
      const rInvalidJwt = await invokeAuth(makeReq('invalid.jwt.token', '/api/v1/products'));
      assert.strictEqual(rInvalidJwt.nextCalled, false);
      assert.strictEqual(rInvalidJwt.res.statusCode, 401);

      // 13. Projection check
      const proj = toSafeAuthProjection(user);
      assert.strictEqual(proj.password, undefined);

      // 14. Delivery onboarding existing-user mutation invalidates auth cache only after successful save
      onboardingUser = await User.create({
        name: `F2 Onboarding User ${ts}`,
        email: `f2_onboard_${ts}@example.com`,
        phone: `95${String(ts).slice(-8)}`,
        password: 'CustomerPassword123',
        role: 'CUSTOMER',
        isActive: true,
        isVerified: true,
      });
      const onboardId = onboardingUser._id.toString();
      const onboardToken = generateAccessToken(onboardingUser);
      const rOnboardWarm = await invokeAuth(makeReq(onboardToken, '/api/v1/products'));
      assert.strictEqual(rOnboardWarm.nextCalled, true);
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(
        await redisConfig.redisGet(getAuthUserCacheKey(onboardId)),
        'Onboarding user auth projection must be cached before mutation'
      );

      const onboardBody = {
        termsAccepted: true,
        personalInfo: {
          fullName: `F2 Onboarding User ${ts}`,
          phone: onboardingUser.phone,
          email: onboardingUser.email,
          password: 'NewPassword123',
          dateOfBirth: '1995-05-15',
        },
        address: {
          houseNo: '12A',
          street: 'Park Street',
          city: 'Kolkata',
          state: 'West Bengal',
          pincode: '700016',
        },
        vehicleInfo: { vehicleType: 'BICYCLE' },
        documents: {
          profilePhoto: { secureUrl: 'https://example.com/photo.jpg' },
          idProof: { document: { secureUrl: 'https://example.com/id.jpg' } },
        },
      };

      // 14a. Failed user.save() must not report success or falsely invalidate cache
      const origProtoSave = User.prototype.save;
      User.prototype.save = function failOnceSave() {
        User.prototype.save = origProtoSave;
        return Promise.reject(new Error('Simulated DB write failure'));
      };
      let failedSaveErr = null;
      const failRes = createMockRes();
      await DeliveryOnboardingController.submitApplication(
        { body: onboardBody },
        failRes,
        (err) => {
          failedSaveErr = err;
        }
      );
      User.prototype.save = origProtoSave;
      assert.ok(failedSaveErr, 'Failed DB save must pass error to next()');
      assert.ok(
        await redisConfig.redisGet(getAuthUserCacheKey(onboardId)),
        'Cache must remain untouched when DB save fails'
      );

      // 14b. Successful onboarding save must invalidate auth cache and block cached JWT
      const okRes = createMockRes();
      let okErr = null;
      await DeliveryOnboardingController.submitApplication(
        { body: onboardBody },
        okRes,
        (err) => {
          okErr = err;
        }
      );
      assert.strictEqual(okErr, null);
      assert.strictEqual(okRes.statusCode, 201);
      assert.strictEqual(
        await redisConfig.redisGet(getAuthUserCacheKey(onboardId)),
        null,
        'Successful delivery onboarding on existing user must invalidate auth cache'
      );
      const rAfterOnboard = await invokeAuth(makeReq(onboardToken, '/api/v1/products'));
      assert.strictEqual(rAfterOnboard.nextCalled, false);
      assert.strictEqual(rAfterOnboard.res.statusCode, 401);

      console.log('PASS F2: All 14 auth cache, onboarding invalidation, security, bypass, and stampede tests passed.');
    } finally {
      User.findById = origFindById;
    }
  } finally {
    if (onboardingUser) {
      await DeliveryApplication.deleteMany({ user: onboardingUser._id });
      await invalidateAuthUserCache(onboardingUser._id.toString());
      await User.deleteOne({ _id: onboardingUser._id });
    }
    if (user) {
      await invalidateAuthUserCache(user._id.toString());
      await User.deleteOne({ _id: user._id });
    }
    if (admin) {
      await invalidateAuthUserCache(admin._id.toString());
      await User.deleteOne({ _id: admin._id });
    }
    await redisConfig.disconnectRedis();
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('F2 TEST FAILURE:', err);
  process.exit(1);
});

process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const assert = require('assert');
const mongoose = require('mongoose');
const AuthController = require('../app/controllers/authController');
const { User, RefreshSession } = require('../app/models');
const { generateRefreshToken, hashToken, AUTH_COOKIE_NAMES } = require('../app/utils/token');

function createMockRes() {
  const cookiesSet = [];
  const cookiesCleared = [];
  return {
    statusCode: 200,
    body: null,
    cookiesSet,
    cookiesCleared,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    cookie(name, value, opts) {
      cookiesSet.push({ name, value, opts });
      return this;
    },
    clearCookie(name, opts) {
      cookiesCleared.push({ name, opts });
      return this;
    },
  };
}

async function runTests() {
  const origUserFindById = User.findById;
  const origSessionFindOne = RefreshSession.findOne;
  const origSessionCreate = RefreshSession.create;
  const origCookieDomain = process.env.COOKIE_DOMAIN;

  const adminId = new mongoose.Types.ObjectId();
  const adminUser = {
    _id: adminId,
    id: adminId.toString(),
    name: 'Admin Tester',
    email: 'admin@bentobabu.com',
    role: 'ADMIN',
    isActive: true,
    toJSON() {
      return { id: this.id, name: this.name, email: this.email, role: this.role };
    },
  };

  let sessionStore = [];

  function wrapSessionDoc(raw) {
    raw.save = async function () {
      const idx = sessionStore.findIndex((s) => s._id.toString() === this._id.toString());
      if (idx >= 0) sessionStore[idx] = this;
      return this;
    };
    return raw;
  }

  try {
    User.findById = async (id) => (String(id) === adminId.toString() ? adminUser : null);
    RefreshSession.findOne = async (query) => {
      if (query._id) {
        const found = sessionStore.find(
          (s) => s._id.toString() === String(query._id) && s.user.toString() === String(query.user)
        );
        return found ? wrapSessionDoc(found) : null;
      }
      if (query.$or) {
        const hashes = query.$or.map((c) => c.tokenHash || c.previousTokenHash).filter(Boolean);
        const found = sessionStore.find(
          (s) =>
            s.user.toString() === String(query.user) &&
            (hashes.includes(s.tokenHash) || hashes.includes(s.previousTokenHash))
        );
        return found ? wrapSessionDoc(found) : null;
      }
      return null;
    };
    RefreshSession.create = async (doc) => {
      const created = wrapSessionDoc({ ...doc, revokedAt: null, rotatedAt: null });
      sessionStore.push(created);
      return created;
    };

    // 1 & 6: Normal active refresh-token rotation (single valid token)
    {
      const sid = new mongoose.Types.ObjectId();
      const r0 = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      const h0 = hashToken(r0);
      sessionStore = [
        wrapSessionDoc({
          _id: sid,
          user: adminId,
          tokenHash: h0,
          previousTokenHash: null,
          rotatedAt: null,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: { 'x-auth-context': 'admin', cookie: `bb_admin_refresh_token=${r0}` },
          cookies: { bb_admin_refresh_token: r0 },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(sessionStore[0].previousTokenHash, h0);
      assert.notStrictEqual(sessionStore[0].tokenHash, h0);
      assert.ok(sessionStore[0].rotatedAt instanceof Date);
      assert.strictEqual(sessionStore[0].revokedAt, null);
      console.log('✓ Test 1 & 6 PASS: Normal active refresh-token rotation');
    }

    // 2: Revoked old session followed by valid active session candidate
    {
      const oldSid = new mongoose.Types.ObjectId();
      const activeSid = new mongoose.Types.ObjectId();
      const rOld = generateRefreshToken(adminUser, { sessionId: oldSid.toString() });
      const rActive = generateRefreshToken(adminUser, { sessionId: activeSid.toString() });
      const hOld = hashToken(rOld);
      const hActive = hashToken(rActive);

      sessionStore = [
        wrapSessionDoc({
          _id: oldSid,
          user: adminId,
          tokenHash: hOld,
          previousTokenHash: null,
          rotatedAt: null,
          revokedAt: new Date(Date.now() - 60000),
          expiresAt: new Date(Date.now() + 86400000),
        }),
        wrapSessionDoc({
          _id: activeSid,
          user: adminId,
          tokenHash: hActive,
          previousTokenHash: null,
          rotatedAt: null,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: {
            'x-auth-context': 'admin',
            cookie: `bb_admin_refresh_token=${rOld}; bb_admin_refresh_token=${rActive}`,
          },
          cookies: { bb_admin_refresh_token: rOld },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(sessionStore[1].previousTokenHash, hActive);
      assert.strictEqual(sessionStore[1].revokedAt, null);
      console.log('✓ Test 2 PASS: Revoked old session shadowed by active session refreshes cleanly');
    }

    // 3: Same-session previous-token duplicate followed by current token
    {
      const sid = new mongoose.Types.ObjectId();
      const rPrev = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      const rCurr = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      const hPrev = hashToken(rPrev);
      const hCurr = hashToken(rCurr);

      sessionStore = [
        wrapSessionDoc({
          _id: sid,
          user: adminId,
          tokenHash: hCurr,
          previousTokenHash: hPrev,
          rotatedAt: new Date(Date.now() - 120000), // > 10s ago
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: {
            'x-auth-context': 'admin',
            cookie: `bb_admin_refresh_token=${rPrev}; bb_admin_refresh_token=${rCurr}`,
          },
          cookies: { bb_admin_refresh_token: rPrev },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(sessionStore[0].previousTokenHash, hCurr);
      assert.strictEqual(sessionStore[0].revokedAt, null);
      console.log('✓ Test 3 PASS: Same-session previous+current duplicate refreshes without self-revocation');
    }

    // 4: Single previous token presented beyond 10s still revokes session
    {
      const sid = new mongoose.Types.ObjectId();
      const rPrev = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      const rCurr = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      const hPrev = hashToken(rPrev);
      const hCurr = hashToken(rCurr);

      sessionStore = [
        wrapSessionDoc({
          _id: sid,
          user: adminId,
          tokenHash: hCurr,
          previousTokenHash: hPrev,
          rotatedAt: new Date(Date.now() - 30000),
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: { 'x-auth-context': 'admin', cookie: `bb_admin_refresh_token=${rPrev}` },
          cookies: { bb_admin_refresh_token: rPrev },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.body.code, 'SESSION_REVOKED_REUSE_DETECTED');
      assert.ok(sessionStore[0].revokedAt instanceof Date);
      console.log('✓ Test 4 PASS: Single previous token >10s revokes session');
    }

    // 5: Single revoked session still returns existing revoked-session error
    {
      const sid = new mongoose.Types.ObjectId();
      const r0 = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      sessionStore = [
        wrapSessionDoc({
          _id: sid,
          user: adminId,
          tokenHash: hashToken(r0),
          previousTokenHash: null,
          rotatedAt: null,
          revokedAt: new Date(),
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: { 'x-auth-context': 'admin', cookie: `bb_admin_refresh_token=${r0}` },
          cookies: { bb_admin_refresh_token: r0 },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.body.message, 'Session has been revoked. Please log in again.');
      console.log('✓ Test 5 PASS: Single revoked session returns revoked-session error');
    }

    // 7 & 8: Admin cookie cleanup uses correct domain/path combinations and never clears customer/delivery cookies
    {
      process.env.COOKIE_DOMAIN = '.bentobabu.com';
      const sid = new mongoose.Types.ObjectId();
      const r0 = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      sessionStore = [
        wrapSessionDoc({
          _id: sid,
          user: adminId,
          tokenHash: hashToken(r0),
          previousTokenHash: null,
          rotatedAt: null,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: { 'x-auth-context': 'admin', cookie: `bb_admin_refresh_token=${r0}` },
          cookies: { bb_admin_refresh_token: r0 },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 200);
      const adminClears = res.cookiesCleared.filter((c) => c.name === AUTH_COOKIE_NAMES.ADMIN.refresh);
      assert.ok(adminClears.some((c) => c.opts.path === '/api/v1/auth/refresh' && c.opts.domain === '.bentobabu.com'));
      assert.ok(adminClears.some((c) => c.opts.path === '/' && c.opts.domain === '.bentobabu.com'));
      assert.ok(adminClears.some((c) => c.opts.path === '/api/v1/auth' && !c.opts.domain));
      assert.ok(adminClears.some((c) => c.opts.path === '/api/v1/auth/refresh' && !c.opts.domain));
      assert.ok(adminClears.some((c) => c.opts.path === '/' && !c.opts.domain));
      assert.strictEqual(
        res.cookiesCleared.some((c) => c.name === AUTH_COOKIE_NAMES.CUSTOMER.refresh),
        false
      );
      assert.strictEqual(
        res.cookiesCleared.some((c) => c.name === AUTH_COOKIE_NAMES.DELIVERY.refresh),
        false
      );
      console.log('✓ Test 7 & 8 PASS: Admin cookie cleanup clears legacy paths/host-only without touching customer/delivery');
    }

    // 9: Concurrent refresh within 10s grace period returns 409 without revoking
    {
      const sid = new mongoose.Types.ObjectId();
      const rPrev = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      const rCurr = generateRefreshToken(adminUser, { sessionId: sid.toString() });
      sessionStore = [
        wrapSessionDoc({
          _id: sid,
          user: adminId,
          tokenHash: hashToken(rCurr),
          previousTokenHash: hashToken(rPrev),
          rotatedAt: new Date(Date.now() - 2000), // within 10s
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: { 'x-auth-context': 'admin', cookie: `bb_admin_refresh_token=${rPrev}` },
          cookies: { bb_admin_refresh_token: rPrev },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 409);
      assert.strictEqual(res.body.code, 'CONCURRENT_REFRESH_IN_PROGRESS');
      assert.strictEqual(sessionStore[0].revokedAt, null);
      console.log('✓ Test 9 PASS: Concurrent refresh within 10s returns 409 without revoking');
    }

    // 10: Mixed candidates (current token of S2 + old previous token of DIFFERENT active session S1 >10s)
    // preserves replay protection by revoking S1 while allowing valid S2 to refresh.
    {
      const s1Id = new mongoose.Types.ObjectId();
      const s2Id = new mongoose.Types.ObjectId();
      const r1Prev = generateRefreshToken(adminUser, { sessionId: s1Id.toString() });
      const r1Curr = generateRefreshToken(adminUser, { sessionId: s1Id.toString() });
      const r2Curr = generateRefreshToken(adminUser, { sessionId: s2Id.toString() });

      sessionStore = [
        wrapSessionDoc({
          _id: s1Id,
          user: adminId,
          tokenHash: hashToken(r1Curr),
          previousTokenHash: hashToken(r1Prev),
          rotatedAt: new Date(Date.now() - 60000), // > 10s
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
        wrapSessionDoc({
          _id: s2Id,
          user: adminId,
          tokenHash: hashToken(r2Curr),
          previousTokenHash: null,
          rotatedAt: null,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400000),
        }),
      ];

      const res = createMockRes();
      await AuthController.refresh(
        {
          headers: {
            'x-auth-context': 'admin',
            cookie: `bb_admin_refresh_token=${r1Prev}; bb_admin_refresh_token=${r2Curr}`,
          },
          cookies: { bb_admin_refresh_token: r1Prev },
          body: {},
        },
        res,
        (e) => { throw e; }
      );

      assert.strictEqual(res.statusCode, 200);
      assert.ok(sessionStore[0].revokedAt instanceof Date, 'Different replayed session S1 must be revoked');
      assert.strictEqual(sessionStore[1].revokedAt, null, 'Valid active session S2 must remain active');
      assert.strictEqual(sessionStore[1].previousTokenHash, hashToken(r2Curr));
      console.log('✓ Test 10 PASS: Mixed candidates preserve replay protection on S1 while refreshing S2');
    }

    console.log('\nALL ADMIN REFRESH SESSION SELECTION TESTS PASSED! ✓');
  } finally {
    User.findById = origUserFindById;
    RefreshSession.findOne = origSessionFindOne;
    RefreshSession.create = origSessionCreate;
    if (origCookieDomain === undefined) {
      delete process.env.COOKIE_DOMAIN;
    } else {
      process.env.COOKIE_DOMAIN = origCookieDomain;
    }
  }
}

runTests().catch((err) => {
  console.error('ADMIN REFRESH SESSION SELECTION TEST FAILURE:', err);
  process.exit(1);
});

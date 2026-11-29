process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const redisConfig = require('../app/config/redis');
const AdminDashboardController = require('../app/controllers/adminDashboardController');
const ServiceExpansionController = require('../app/controllers/serviceExpansionController');
const { ServiceExpansionVote } = require('../app/models');
const { authorize } = require('../app/middleware/authMiddleware');

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
  };
}

async function callHandler(handler, query = {}) {
  const req = { query, user: { role: 'ADMIN', _id: new mongoose.Types.ObjectId() } };
  const res = createMockRes();
  await handler(req, res, (err) => {
    if (err) throw err;
  });
  return res;
}

async function runTests() {
  console.log('\n================================================================');
  console.log('   BENTO BABU — PHASE 3 F5 ADMIN DASHBOARD VERIFICATION SUITE   ');
  console.log('================================================================\n');

  await connectDB();
  await redisConfig.initRedis();

  try {
    const query = { period: 'custom', startDate: '2026-10-30', endDate: '2026-11-29' };
    const range = AdminDashboardController.parseDateRange(query);
    const summaryCacheKey = `cache:admin:dashboard:summary:${range.period}:${range.startDate.getTime()}:${range.endDate.getTime()}`;

    // Clear summary cache before cold measurement
    await redisConfig.redisDel(summaryCacheKey);

    // 1. Measure Before: 9 separate dashboard endpoints
    const beforeStart = performance.now();
    const [
      ovRes,
      revRes,
      ordRes,
      prodRes,
      custRes,
      locRes,
      payRes,
      delRes,
      peakRes,
    ] = await Promise.all([
      callHandler(AdminDashboardController.getOverview, query),
      callHandler(AdminDashboardController.getRevenue, query),
      callHandler(AdminDashboardController.getOrders, query),
      callHandler(AdminDashboardController.getProducts, query),
      callHandler(AdminDashboardController.getCustomers, query),
      callHandler(AdminDashboardController.getLocations, query),
      callHandler(AdminDashboardController.getPayments, query),
      callHandler(AdminDashboardController.getDelivery, query),
      callHandler(AdminDashboardController.getPeakHours, query),
    ]);
    const beforeMs = performance.now() - beforeStart;

    // 2. Measure After: 1 consolidated getDashboardSummary (cold + warm)
    const afterColdStart = performance.now();
    const summaryColdRes = await callHandler(AdminDashboardController.getDashboardSummary, query);
    const afterColdMs = performance.now() - afterColdStart;

    const afterWarmStart = performance.now();
    const summaryWarmRes = await callHandler(AdminDashboardController.getDashboardSummary, query);
    const afterWarmMs = performance.now() - afterWarmStart;

    assert.strictEqual(summaryColdRes.statusCode, 200);
    assert.strictEqual(summaryColdRes.data.success, true);
    assert.strictEqual(summaryWarmRes.statusCode, 200);

    // 3. Verify 100% HTTP JSON parity between consolidated /summary and all 9 endpoints
    const norm = (obj) => JSON.parse(JSON.stringify(obj));
    const s = norm(summaryColdRes.data.data);
    assert.deepStrictEqual(s.overview, norm(ovRes.data.data), 'overview parity');
    assert.deepStrictEqual(s.revenue, norm(revRes.data.data), 'revenue parity');
    assert.deepStrictEqual(s.orders, norm(ordRes.data.data), 'orders parity');
    assert.deepStrictEqual(s.products, norm(prodRes.data.data), 'products parity');
    assert.deepStrictEqual(s.customers, norm(custRes.data.data), 'customers parity');
    assert.deepStrictEqual(s.locations, norm(locRes.data.data), 'locations parity');
    assert.deepStrictEqual(s.payments, norm(payRes.data.data), 'payments parity');
    assert.deepStrictEqual(s.delivery, norm(delRes.data.data), 'delivery parity');
    assert.deepStrictEqual(s.peakHours, norm(peakRes.data.data), 'peakHours parity');

    const payloadBytes = Buffer.byteLength(JSON.stringify(summaryColdRes.data), 'utf8');
    console.log(
      `[Measurement F5] 9 separate endpoints: ${beforeMs.toFixed(2)}ms | Consolidated /summary (cold): ${afterColdMs.toFixed(2)}ms | Consolidated /summary (warm Redis): ${afterWarmMs.toFixed(2)}ms | Payload: ${payloadBytes} bytes`
    );

    // 4. Empty date-range boundary (future custom range in IST)
    const emptyRes = await callHandler(AdminDashboardController.getDashboardSummary, {
      period: 'custom',
      startDate: '2099-01-01',
      endDate: '2099-01-02',
    });
    assert.strictEqual(emptyRes.statusCode, 200);
    assert.strictEqual(emptyRes.data.data.overview.kpis.totalOrders.value, 0);
    assert.strictEqual(emptyRes.data.data.overview.kpis.totalRevenue.value, 0);

    // 5. Admin authorization check
    const adminAuthMw = authorize('ADMIN');
    const forbiddenRes = createMockRes();
    let forbiddenNext = false;
    adminAuthMw({ user: { role: 'CUSTOMER' } }, forbiddenRes, () => {
      forbiddenNext = true;
    });
    assert.strictEqual(forbiddenNext, false);
    assert.strictEqual(forbiddenRes.statusCode, 403);

    // 6. Concurrent dashboard requests
    const concRes = await Promise.all(
      Array.from({ length: 5 }, () => callHandler(AdminDashboardController.getDashboardSummary, query))
    );
    for (const r of concRes) {
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.data.success, true);
    }

    // 7. Verify bentobabu-admin uses single useDashboardSummary (1 dashboard request vs 9)
    const adminPageSrc = fs.readFileSync(
      path.resolve(__dirname, '../../bentobabu-admin/app/page.tsx'),
      'utf8'
    );
    assert.ok(adminPageSrc.includes('useDashboardSummary('), 'Admin page must use useDashboardSummary');
    assert.ok(!adminPageSrc.includes('useDashboardOverview('), 'Admin page must not fire 9 separate hooks');

    // 8. Service expansion mutations (vote create, vote update, status update) must invalidate dashboard summary cache
    const testPin = `79${String(Date.now()).slice(-4)}`;
    const anonId = `anon_f5_${Date.now()}`;
    try {
      // Populate summary cache first
      await callHandler(AdminDashboardController.getDashboardSummary, query);
      assert.ok(await redisConfig.redisGet(summaryCacheKey), 'Summary cache should be populated before vote');

      // 8a. New vote creation invalidates dashboard cache
      const voteCreateRes = createMockRes();
      await ServiceExpansionController.vote(
        {
          body: { pincode: testPin, locality: 'Test Sector 1', city: 'Kolkata', state: 'WB', anonymousIdentifier: anonId },
          user: null,
        },
        voteCreateRes,
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(voteCreateRes.statusCode, 201);
      assert.strictEqual(
        await redisConfig.redisGet(summaryCacheKey),
        null,
        'New service-expansion vote must invalidate dashboard summary cache'
      );

      // Re-populate summary cache, then update existing vote
      await callHandler(AdminDashboardController.getDashboardSummary, query);
      assert.ok(await redisConfig.redisGet(summaryCacheKey));

      const voteUpdateRes = createMockRes();
      await ServiceExpansionController.vote(
        {
          body: { pincode: testPin, locality: 'Test Sector 2', city: 'Kolkata', state: 'WB', anonymousIdentifier: anonId },
          user: null,
        },
        voteUpdateRes,
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(voteUpdateRes.statusCode, 200);
      assert.strictEqual(
        await redisConfig.redisGet(summaryCacheKey),
        null,
        'Existing service-expansion vote update must invalidate dashboard summary cache'
      );

      // Re-populate summary cache, then updateLocationStatus
      await callHandler(AdminDashboardController.getDashboardSummary, query);
      assert.ok(await redisConfig.redisGet(summaryCacheKey));

      const statusRes = createMockRes();
      await ServiceExpansionController.updateLocationStatus(
        {
          params: { id: voteCreateRes.data.data.id.toString() },
          body: { status: 'UNDER_CONSIDERATION', internalNotes: 'F5 test' },
        },
        statusRes,
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(statusRes.statusCode, 200);
      assert.strictEqual(
        await redisConfig.redisGet(summaryCacheKey),
        null,
        'Service-expansion updateLocationStatus must invalidate dashboard summary cache'
      );
    } finally {
      await ServiceExpansionVote.deleteMany({ pincode: testPin });
    }

    await redisConfig.redisDel(summaryCacheKey);
    console.log('PASS F5: Dashboard /summary parity, IST range, empty state, auth, concurrency, service-expansion invalidation, and 9->1 admin hook verified.');
  } finally {
    await redisConfig.disconnectRedis();
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('F5 TEST FAILURE:', err);
  process.exit(1);
});

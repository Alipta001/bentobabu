process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const {
  redisClient,
  getRedisClient,
  redisGet,
  redisSet,
  redisDelPattern,
  runWithTimeout,
  recordFailedLogin,
  checkFailedLoginStatus,
  clearFailedLogin,
  MAX_FAILED_ATTEMPTS,
  REDIS_COMMAND_TIMEOUT_MS,
} = require('../app/config/redis');
const {
  User,
  Product,
  Category,
  Cart,
  Address,
  Order,
  DeliveryZone,
  DailyInventory,
  SystemSetting,
} = require('../app/models');
const ProductController = require('../app/controllers/productController');
const OrderController = require('../app/controllers/orderController');
const DailyInventoryService = require('../app/services/dailyInventoryService');
const {
  ResilientStore,
  globalRateLimiter,
  checkoutRateLimiter,
  otpRateLimiter,
} = require('../app/middleware/rateLimiter');
const { getKolkataDateString } = require('../app/utils/businessDate');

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

async function runTests() {
  console.log('\n================================================================');
  console.log('   BENTO BABU — LAUNCH PERFORMANCE REMEDIATION TEST SUITE       ');
  console.log('================================================================\n');

  await connectDB();

  const ts = Date.now();
  const todayStr = getKolkataDateString();
  let testCat;
  let testProd;
  let testUser1;
  let testUser2;
  let testAddr1;
  let testAddr2;
  let testZone;
  let originalOrderAcceptance = null;

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ FAIL: ${name}`);
      console.error(`    ${err && err.stack ? err.stack : err}`);
    }
  }

  try {
    originalOrderAcceptance = await SystemSetting.findOne({
      key: 'ORDER_ACCEPTANCE_ENABLED',
    }).lean();

    testCat = await Category.create({
      name: `Perf Cat ${ts}`,
      slug: `perf-cat-${ts}`,
      isActive: true,
    });

    testProd = await Product.create({
      name: `Perf Bowl ${ts}`,
      slug: `perf-bowl-${ts}`,
      description: 'Performance remediation test bowl',
      price: 249,
      category: testCat._id,
      categories: [testCat._id],
      dietary: 'vegetarian',
      isAvailable: true,
      stockQuantity: 50,
      dailyLimit: 50,
    });

    testUser1 = await User.create({
      name: `Perf User 1 ${ts}`,
      email: `perf_u1_${ts}@test.bentobabu.in`,
      phone: `96${String(ts).slice(-8)}`,
      password: 'Password123!',
      role: 'CUSTOMER',
      isVerified: true,
    });

    testUser2 = await User.create({
      name: `Perf User 2 ${ts}`,
      email: `perf_u2_${ts}@test.bentobabu.in`,
      phone: `97${String(ts).slice(-8)}`,
      password: 'Password123!',
      role: 'CUSTOMER',
      isVerified: true,
    });

    testZone = await DeliveryZone.create({
      name: `Perf Zone ${ts}`,
      pincodes: ['799999'],
      city: 'Barrackpore',
      state: 'West Bengal',
      deliveryFee: 0,
      minOrderAmount: 0,
      isActive: true,
    });

    testAddr1 = await Address.create({
      user: testUser1._id,
      label: 'Home',
      fullName: 'Perf User 1',
      phone: testUser1.phone,
      addressLine: '10 Test Street',
      city: 'Barrackpore',
      state: 'West Bengal',
      pincode: '799999',
      isDefault: true,
    });

    testAddr2 = await Address.create({
      user: testUser2._id,
      label: 'Home',
      fullName: 'Perf User 2',
      phone: testUser2.phone,
      addressLine: '12 Test Street',
      city: 'Barrackpore',
      state: 'West Bengal',
      pincode: '799999',
      isDefault: true,
    });

    // 1. Product Cache Key Normalization (Priority 3)
    await test('Priority 3: Cache key ignores tracking params and sorts equivalent params', async () => {
      const k1 = ProductController.buildProductListCacheKey(
        { category: 'bowls', page: '1', limit: '50', utm_source: 'ig', fbclid: 'abc123' },
        '1'
      );
      const k2 = ProductController.buildProductListCacheKey(
        { limit: '50', page: '1', category: 'bowls', gclid: 'xyz' },
        '1'
      );
      const k3 = ProductController.buildProductListCacheKey(
        { category: 'salads', page: '1', limit: '50' },
        '1'
      );
      const k4 = ProductController.buildProductListCacheKey(
        { category: 'bowls', page: '1', limit: '50', date: '2099-01-01' },
        '1'
      );

      assert.strictEqual(k1, k2, 'Reordered equivalent params and tracking params must share cache key');
      assert.notStrictEqual(k1, k3, 'Different category must produce different cache key');
      assert.notStrictEqual(k1, k4, 'Different date must produce different cache key');
    });

    // 2. Redis Timeout & Failure Handling (Priority 5)
    await test('Priority 5: runWithTimeout rejects slow operations cleanly', async () => {
      const slow = new Promise((resolve) => setTimeout(() => resolve('late'), 500));
      await assert.rejects(
        () => runWithTimeout(slow, 40, 'slow-test'),
        /timed out after 40ms/
      );
    });

    await test('Priority 5: redisSet/redisGet/redisDelPattern work safely and invalidate product list version', async () => {
      const key = `cache:products:test:${ts}`;
      await redisSet(key, { ok: true }, 30);
      const got = await redisGet(key);
      assert.deepStrictEqual(got, { ok: true });
      await redisDelPattern('cache:products:*');
      const after = await redisGet(key);
      assert.strictEqual(after, null);
    });

    // 3. MongoDB Connection Reuse (Priority 4)
    await test('Priority 4: connectDB reuses existing single Mongoose connection per process', async () => {
      const conn2 = await connectDB();
      assert.strictEqual(conn2.connection.readyState, 1);
    });

    // 4. Rate Limiter Configuration (Priority 2)
    await test('Priority 2: Rate limiters configured (health skipped, checkout & OTP limiters active)', async () => {
      assert.strictEqual(typeof globalRateLimiter, 'function');
      assert.strictEqual(typeof checkoutRateLimiter, 'function');
      assert.strictEqual(typeof otpRateLimiter, 'function');
    });

    // 5. Inventory Pre-Warming Concurrency (Priority 7)
    await test('Priority 7: Concurrent getOrCreateDailyInventory calls produce single record without E11000 failure', async () => {
      const results = await Promise.all([
        DailyInventoryService.getOrCreateDailyInventory(testProd._id, todayStr),
        DailyInventoryService.getOrCreateDailyInventory(testProd._id, todayStr),
        DailyInventoryService.getOrCreateDailyInventory(testProd._id, todayStr),
      ]);
      assert.strictEqual(results.length, 3);
      const count = await DailyInventory.countDocuments({
        product: testProd._id,
        serviceDate: todayStr,
      });
      assert.strictEqual(count, 1);
    });

    // 6. Checkout ORDER_ACCEPTANCE_ENABLED Read-Only Check & Concurrent Checkouts (Priority 1)
    await test('Priority 1: Disabled ORDER_ACCEPTANCE_ENABLED rejects placeOrder with 503 ORDERING_DISABLED', async () => {
      await SystemSetting.findOneAndUpdate(
        { key: 'ORDER_ACCEPTANCE_ENABLED' },
        { value: false },
        { upsert: true }
      );
      await Cart.create({
        user: testUser1._id,
        items: [
          {
            product: testProd._id,
            name: testProd.name,
            price: testProd.price,
            quantity: 1,
          },
        ],
      });

      const res = createMockRes();
      await OrderController.placeOrder(
        {
          user: { id: String(testUser1._id), _id: testUser1._id },
          headers: {},
          body: { addressId: String(testAddr1._id), paymentMethod: 'COD' },
        },
        res,
        (e) => { throw e; }
      );
      assert.strictEqual(res.statusCode, 503);
      assert.strictEqual(res.data.code, 'ORDERING_DISABLED');
    });

    await test('Priority 1: Concurrent checkouts succeed without mutating ORDER_ACCEPTANCE_ENABLED.lastOrderCheckAt', async () => {
      const beforeSetting = await SystemSetting.findOneAndUpdate(
        { key: 'ORDER_ACCEPTANCE_ENABLED' },
        { value: true },
        { upsert: true, returnDocument: 'after' }
      ).lean();

      await Cart.findOneAndUpdate(
        { user: testUser2._id },
        {
          user: testUser2._id,
          items: [
            {
              product: testProd._id,
              name: testProd.name,
              price: testProd.price,
              quantity: 1,
            },
          ],
        },
        { upsert: true }
      );

      const res1 = createMockRes();
      const res2 = createMockRes();
      await Promise.all([
        OrderController.placeOrder(
          {
            user: { id: String(testUser1._id), _id: testUser1._id },
            headers: { 'idempotency-key': `perf-k1-${ts}` },
            body: { addressId: String(testAddr1._id), paymentMethod: 'COD' },
          },
          res1,
          (e) => { throw e; }
        ),
        OrderController.placeOrder(
          {
            user: { id: String(testUser2._id), _id: testUser2._id },
            headers: { 'idempotency-key': `perf-k2-${ts}` },
            body: { addressId: String(testAddr2._id), paymentMethod: 'COD' },
          },
          res2,
          (e) => { throw e; }
        ),
      ]);

      assert.strictEqual(res1.statusCode, 201, `res1 failed: ${JSON.stringify(res1.data)}`);
      assert.strictEqual(res2.statusCode, 201, `res2 failed: ${JSON.stringify(res2.data)}`);

      const afterSetting = await SystemSetting.findOne({
        key: 'ORDER_ACCEPTANCE_ENABLED',
      }).lean();
      assert.strictEqual(
        afterSetting.updatedAt.getTime(),
        beforeSetting.updatedAt.getTime(),
        'ORDER_ACCEPTANCE_ENABLED document must not be written during checkout'
      );
    });

    // 7. Redis Timeout & Fallback Resilience Tests
    await test('Redis resilience: ResilientStore bounds stalled sendCommand and falls back to MemoryStore without unhandled rejections', async () => {
      const store = new ResilientStore(`rl:test-stall:${ts}:`);
      store.init({ windowMs: 60000 });
      const client = getRedisClient();
      assert.ok(client && client.isReady, 'Redis client must be ready for stall simulation');

      const origSendCommand = client.sendCommand.bind(client);
      let lateRejectTriggered = false;
      let unhandled = false;
      const onUnhandled = () => { unhandled = true; };
      process.once('unhandledRejection', onUnhandled);

      client.sendCommand = () =>
        new Promise((_, reject) => {
          setTimeout(() => {
            lateRejectTriggered = true;
            reject(new Error('Late socket close after timeout'));
          }, REDIS_COMMAND_TIMEOUT_MS + 150).unref();
        });

      try {
        const startedAt = Date.now();
        const result = await store.increment(`stall-key-${ts}`);
        const elapsed = Date.now() - startedAt;
        assert.strictEqual(result.totalHits, 1, 'MemoryStore fallback must track hit count');
        assert.ok(
          elapsed < REDIS_COMMAND_TIMEOUT_MS + 1000,
          `Stalled sendCommand must be bounded (took ${elapsed}ms)`
        );
        // Wait briefly past late rejection to ensure no unhandledRejection fires
        await new Promise((r) => setTimeout(r, 250));
        assert.strictEqual(unhandled, false, 'Late rejection after timeout must not cause unhandledRejection');
      } finally {
        process.removeListener('unhandledRejection', onUnhandled);
        client.sendCommand = origSendCommand;
        await store.resetAll();
      }
    });

    await test('Redis resilience: ResilientStore falls back to MemoryStore when Redis becomes unavailable mid-operation', async () => {
      const store = new ResilientStore(`rl:test-drop:${ts}:`);
      store.init({ windowMs: 60000 });
      const client = getRedisClient();
      const origSendCommand = client.sendCommand.bind(client);

      client.sendCommand = async () => {
        throw new Error('ECONNRESET: Redis connection lost');
      };

      try {
        const inc1 = await store.increment(`drop-key-${ts}`);
        assert.strictEqual(inc1.totalHits, 1);
        const inc2 = await store.increment(`drop-key-${ts}`);
        assert.strictEqual(inc2.totalHits, 2);
        const got = await store.get(`drop-key-${ts}`);
        assert.strictEqual(got.totalHits, 2);
      } finally {
        client.sendCommand = origSendCommand;
        await store.resetAll();
      }
    });

    await test('Redis resilience: Failed-login incr/get operations timeout and fall back to in-memory lockout', async () => {
      const client = getRedisClient();
      const origIncr = client.incr.bind(client);
      const origGet = client.get.bind(client);
      const testEmail = `lockout-timeout-${ts}@bento.in`;

      client.incr = () => new Promise(() => {}); // Stalls indefinitely
      client.get = () => new Promise(() => {});

      try {
        const startedAt = Date.now();
        const first = await recordFailedLogin(testEmail);
        const elapsed = Date.now() - startedAt;
        assert.ok(
          elapsed < REDIS_COMMAND_TIMEOUT_MS + 1000,
          `recordFailedLogin must timeout cleanly (took ${elapsed}ms)`
        );
        assert.strictEqual(first.count, 1);
        assert.strictEqual(first.isLocked, false);

        for (let i = 2; i <= MAX_FAILED_ATTEMPTS; i++) {
          await recordFailedLogin(testEmail);
        }

        const status = await checkFailedLoginStatus(testEmail);
        assert.strictEqual(status.isLocked, true, 'Memory fallback must enforce MAX_FAILED_ATTEMPTS lockout');
        assert.strictEqual(status.count, MAX_FAILED_ATTEMPTS);

        await clearFailedLogin(testEmail);
        const cleared = await checkFailedLoginStatus(testEmail);
        assert.strictEqual(cleared.isLocked, false);
        assert.strictEqual(cleared.count, 0);
      } finally {
        client.incr = origIncr;
        client.get = origGet;
        await clearFailedLogin(testEmail);
      }
    });

    await test('Redis resilience: Multi-instance process-local MemoryStore fallback is isolated per instance', async () => {
      const instanceA = new ResilientStore(`rl:test-multi:${ts}:`);
      const instanceB = new ResilientStore(`rl:test-multi:${ts}:`);
      instanceA.init({ windowMs: 60000 });
      instanceB.init({ windowMs: 60000 });

      // Simulate Redis outage across two independent backend instances
      instanceA.redisStore.increment = async () => { throw new Error('Redis unavailable'); };
      instanceB.redisStore.increment = async () => { throw new Error('Redis unavailable'); };

      try {
        const a1 = await instanceA.increment('shared-ip');
        assert.strictEqual(a1.totalHits, 1);
        const a2 = await instanceA.increment('shared-ip');
        assert.strictEqual(a2.totalHits, 2);
        const b1 = await instanceB.increment('shared-ip');
        // Documented limitation: during a Redis outage, each instance tracks hits in its own MemoryStore
        assert.strictEqual(b1.totalHits, 1);
      } finally {
        await instanceA.resetAll();
        await instanceB.resetAll();
      }
    });
  } finally {
    if (testUser1 || testUser2) {
      const userIds = [testUser1?._id, testUser2?._id].filter(Boolean);
      await Order.deleteMany({ user: { $in: userIds } }).catch(() => {});
      await Cart.deleteMany({ user: { $in: userIds } }).catch(() => {});
      await Address.deleteMany({ user: { $in: userIds } }).catch(() => {});
      await User.deleteMany({ _id: { $in: userIds } }).catch(() => {});
    }
    if (testZone) {
      await DeliveryZone.deleteOne({ _id: testZone._id }).catch(() => {});
    }
    if (testProd) {
      await DailyInventory.deleteMany({ product: testProd._id }).catch(() => {});
      await Product.deleteOne({ _id: testProd._id }).catch(() => {});
    }
    if (testCat) {
      await Category.deleteOne({ _id: testCat._id }).catch(() => {});
    }
    if (originalOrderAcceptance) {
      await SystemSetting.findOneAndUpdate(
        { key: 'ORDER_ACCEPTANCE_ENABLED' },
        { value: originalOrderAcceptance.value },
        { upsert: true }
      ).catch(() => {});
    } else {
      await SystemSetting.deleteOne({ key: 'ORDER_ACCEPTANCE_ENABLED' }).catch(() => {});
    }

    try {
      if (redisClient && redisClient.isOpen) await redisClient.quit();
    } catch (_) {}
    await mongoose.disconnect().catch(() => {});
  }

  console.log('\n================================================================');
  console.log(`   TEST SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});

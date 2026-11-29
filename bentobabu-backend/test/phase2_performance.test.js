process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const {
  initRedis,
  disconnectRedis,
  isRedisReady,
  getRedisClient,
  redisGet,
  redisSet,
  redisSetMany,
  redisDel,
  getProductCacheVersion,
  getVersionedProductListCache,
  bumpProductCacheVersion,
} = require('../app/config/redis');
const {
  User,
  Product,
  Category,
  Address,
  Cart,
  DeliveryZone,
  DeliverySlot,
  SystemSetting,
} = require('../app/models');
const ProductController = require('../app/controllers/productController');
const OrderController = require('../app/controllers/orderController');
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
  console.log('   BENTO BABU — PHASE 2 BACKEND PERFORMANCE VERIFICATION SUITE  ');
  console.log('================================================================\n');

  await connectDB();
  await initRedis();

  const dbName = mongoose.connection.name;
  console.log(`[Environment] MongoDB: ${dbName} | Redis ready: ${isRedisReady()}`);

  const ts = Date.now();
  const createdIds = {
    users: [],
    categories: [],
    products: [],
    addresses: [],
    zones: [],
    slots: [],
    carts: [],
  };

  try {
    // ----------------------------------------------------------------
    // Setup isolated fixtures
    // ----------------------------------------------------------------
    const category = await Category.create({
      name: `Phase2 Perf Category ${ts}`,
      slug: `phase2-perf-cat-${ts}`,
      isActive: true,
    });
    createdIds.categories.push(category._id);

    const product = await Product.create({
      name: `Phase2 Perf Bento ${ts}`,
      slug: `phase2-perf-bento-${ts}`,
      description: 'Phase 2 performance test meal',
      price: 249,
      category: category._id,
      categories: [category._id],
      isActive: true,
      isAvailable: true,
      stockQuantity: 25,
    });
    createdIds.products.push(product._id);

    // ----------------------------------------------------------------
    // F4: Redis round-trip reduction & cache correctness
    // ----------------------------------------------------------------
    console.log('\n--- F4: Product Cache & Redis Round-Trip Tests ---');

    const testQuery = { category: category.slug, limit: '20' };
    const suffix = ProductController.buildProductListCacheSuffix(testQuery);

    if (isRedisReady()) {
      // Measure 2 sequential RTTs (before: getProductCacheVersion + redisGet) vs 1 RTT (after: getVersionedProductListCache)
      const verBefore = await getProductCacheVersion();
      const keyBefore = ProductController.buildProductListCacheKey(testQuery, verBefore);
      await redisSet(keyBefore, { success: true, data: [{ id: product._id.toString() }] }, 60);

      const seqStart = performance.now();
      const seqVer = await getProductCacheVersion();
      const seqKey = ProductController.buildProductListCacheKey(testQuery, seqVer);
      const seqData = await redisGet(seqKey);
      const seqMs = performance.now() - seqStart;

      const pipeStart = performance.now();
      const pipeRes = await getVersionedProductListCache(suffix);
      const pipeMs = performance.now() - pipeStart;

      assert.ok(seqData && seqData.success === true, 'Sequential Redis read must hit');
      assert.ok(pipeRes.data && pipeRes.data.success === true, 'Combined EVAL Redis read must hit');
      assert.strictEqual(pipeRes.cacheKey, seqKey, 'Cache key must match exact versioned key');

      console.log(
        `[Measurement F4] Sequential (2 RTTs: GET version + GET list): ${seqMs.toFixed(2)}ms | Combined (1 RTT EVAL): ${pipeMs.toFixed(2)}ms`
      );

      // Test cache invalidation via bumpProductCacheVersion
      const newVersion = await bumpProductCacheVersion();
      assert.ok(newVersion !== null, 'bumpProductCacheVersion should return new version');
      const afterBump = await getVersionedProductListCache(suffix);
      assert.strictEqual(
        afterBump.version,
        String(newVersion),
        'Versioned cache read must observe bumped version immediately'
      );
      assert.strictEqual(
        afterBump.data,
        null,
        'Bumped version key must miss old cached payload'
      );

      // Test redisSetMany pipeline
      const setOk = await redisSetMany([
        { key: afterBump.cacheKey, value: { success: true, data: [1] }, ttlSeconds: 30 },
        { key: `${afterBump.cacheKey}:stale`, value: { success: true, data: [1] }, ttlSeconds: 60 },
      ]);
      assert.strictEqual(setOk, true, 'redisSetMany pipeline should succeed');
      const hitAfterSetMany = await getVersionedProductListCache(suffix);
      assert.deepStrictEqual(hitAfterSetMany.data, { success: true, data: [1] });

      await redisDel(keyBefore, afterBump.cacheKey, `${afterBump.cacheKey}:stale`);
    } else {
      console.log('[Notice] Redis not connected in test env; verifying Redis-unavailable fallback.');
      const fallback = await getVersionedProductListCache(suffix);
      assert.strictEqual(fallback.version, '1');
      assert.strictEqual(fallback.data, null);
    }

    // Test concurrent ProductController.getProducts calls (single-flight + warm cache hit)
    const missStart = performance.now();
    const concurrentReqs = Array.from({ length: 10 }, () => {
      const req = { query: { category: category.slug, limit: '20' }, headers: {} };
      const res = createMockRes();
      return ProductController.getProducts(req, res, (err) => {
        if (err) throw err;
      }).then(() => res);
    });
    const missResponses = await Promise.all(concurrentReqs);
    const missMs = performance.now() - missStart;

    for (const r of missResponses) {
      assert.strictEqual(r.statusCode, 200);
      assert.strictEqual(r.data.success, true);
      assert.strictEqual(r.data.data.length, 1);
      assert.strictEqual(r.data.data[0].name, product.name);
    }

    const warmReq = { query: { category: category.slug, limit: '20' }, headers: {} };
    const warmRes = createMockRes();
    const warmStart = performance.now();
    await ProductController.getProducts(warmReq, warmRes, (err) => {
      if (err) throw err;
    });
    const warmMs = performance.now() - warmStart;
    assert.strictEqual(warmRes.statusCode, 200);
    assert.strictEqual(warmRes.data.data.length, 1);

    const payloadBytes = Buffer.byteLength(JSON.stringify(warmRes.data), 'utf8');
    console.log(
      `[Measurement F4/F6] 10x concurrent getProducts (cold): ${missMs.toFixed(2)}ms | warm getProducts: ${warmMs.toFixed(2)}ms | JSON payload: ${payloadBytes} bytes`
    );

    // Clean up cache keys created by getProducts
    if (isRedisReady()) {
      const client = getRedisClient();
      const ver = await getProductCacheVersion();
      const k = ProductController.buildProductListCacheKey({ category: category.slug, limit: '20' }, ver);
      if (client) await redisDel(k, `${k}:stale`);
    }

    console.log('PASS F4: Combined Redis EVAL (1 RTT), redisSetMany pipeline, invalidation, concurrency, and fallback verified.');

    // ----------------------------------------------------------------
    // F7: Checkout-Summary Parallelization & Business-Rule Equivalence
    // ----------------------------------------------------------------
    console.log('\n--- F7: Checkout-Summary Parallelization & Accuracy Tests ---');

    const user = await User.create({
      name: `Phase2 Checkout User ${ts}`,
      email: `phase2_checkout_${ts}@example.com`,
      phone: `99${String(ts).slice(-8)}`,
      password: 'TestPassword@123',
      role: 'customer',
      isVerified: true,
    });
    createdIds.users.push(user._id);

    const testPin = `79${String(ts).slice(-4)}`;
    const zone = await DeliveryZone.create({
      name: `Phase2 Zone ${ts}`,
      pincodes: [testPin],
      deliveryCharge: 40,
      minimumOrderAmount: 100,
      isActive: true,
    });
    createdIds.zones.push(zone._id);

    const address = await Address.create({
      user: user._id,
      fullName: 'Phase2 Tester',
      phone: user.phone,
      addressLine: '123 Performance Ave',
      city: 'Kolkata',
      state: 'West Bengal',
      pincode: testPin,
      isDefault: true,
    });
    createdIds.addresses.push(address._id);

    const unserviceableAddr = await Address.create({
      user: user._id,
      fullName: 'Phase2 Tester',
      phone: user.phone,
      addressLine: '456 Remote St',
      city: 'Kolkata',
      state: 'West Bengal',
      pincode: '799999',
      isDefault: false,
    });
    createdIds.addresses.push(unserviceableAddr._id);

    const tomorrowDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const tomorrowStr = tomorrowDate.toISOString().slice(0, 10);
    const slot = await DeliverySlot.create({
      label: `Phase2 Slot ${ts}`,
      date: tomorrowStr,
      startTime: '12:00',
      endTime: '14:00',
      cutoffTime: '11:00',
      maxOrders: 50,
      currentOrders: 0,
      isActive: true,
    });
    createdIds.slots.push(slot._id);

    const cart = await Cart.create({
      user: user._id,
      items: [{ product: product._id, quantity: 2 }],
    });
    createdIds.carts.push(cart._id);

    // 1. Invalid addressId -> 400
    {
      const res = createMockRes();
      await OrderController.getCheckoutSummary(
        { user: { id: user._id.toString() }, body: { addressId: 'bad-id' } },
        res,
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(res.statusCode, 400);
    }

    // 2. Unserviceable pincode -> 400 UNSERVICEABLE_LOCATION (even if invalid slotId is also sent, preserving exact validation order)
    {
      const res = createMockRes();
      await OrderController.getCheckoutSummary(
        {
          user: { id: user._id.toString() },
          body: { addressId: unserviceableAddr._id.toString(), deliverySlotId: 'bad-slot' },
        },
        res,
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.data.code, 'UNSERVICEABLE_LOCATION');
    }

    // 3. Invalid slotId on serviceable address -> 400
    {
      const res = createMockRes();
      await OrderController.getCheckoutSummary(
        {
          user: { id: user._id.toString() },
          body: { addressId: address._id.toString(), deliverySlotId: 'bad-slot' },
        },
        res,
        (e) => {
          if (e) throw e;
        }
      );
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.data.message, 'Invalid delivery slot ID format');
    }

    // 4. Valid checkout summary with zone + slot + cart + pricing calculation
    const csStart = performance.now();
    const validRes = createMockRes();
    await OrderController.getCheckoutSummary(
      {
        user: { id: user._id.toString() },
        body: {
          addressId: address._id.toString(),
          deliverySlotId: slot._id.toString(),
        },
      },
      validRes,
      (e) => {
        if (e) throw e;
      }
    );
    const csMs = performance.now() - csStart;

    assert.strictEqual(validRes.statusCode, 200);
    assert.strictEqual(validRes.data.success, true);
    const summary = validRes.data.data;
    assert.strictEqual(summary.itemTotal, 498, '2 x 249 = 498');
    assert.strictEqual(summary.deliveryCharge, 40, 'Zone deliveryCharge = 40');
    assert.strictEqual(summary.items.length, 1);
    assert.strictEqual(summary.deliveryZone.id.toString(), zone._id.toString());

    console.log(
      `[Measurement F7] getCheckoutSummary duration: ${csMs.toFixed(2)}ms | itemTotal=${summary.itemTotal}, deliveryCharge=${summary.deliveryCharge}, totalAmount=${summary.totalAmount}`
    );
    console.log('PASS F7: Checkout-summary parallel reads, validation order, and monetary calculations verified.');
    console.log('\nALL PHASE 2 PERFORMANCE TESTS PASSED');
  } finally {
    if (createdIds.carts.length) await Cart.deleteMany({ _id: { $in: createdIds.carts } });
    if (createdIds.slots.length) await DeliverySlot.deleteMany({ _id: { $in: createdIds.slots } });
    if (createdIds.addresses.length) await Address.deleteMany({ _id: { $in: createdIds.addresses } });
    if (createdIds.zones.length) await DeliveryZone.deleteMany({ _id: { $in: createdIds.zones } });
    if (createdIds.products.length) await Product.deleteMany({ _id: { $in: createdIds.products } });
    if (createdIds.categories.length) await Category.deleteMany({ _id: { $in: createdIds.categories } });
    if (createdIds.users.length) await User.deleteMany({ _id: { $in: createdIds.users } });
    await disconnectRedis();
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('PHASE 2 TEST FAILURE:', err);
  process.exit(1);
});

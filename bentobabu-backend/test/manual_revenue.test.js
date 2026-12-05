process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const assert = require('assert');
const mongoose = require('mongoose');
const redisConfig = require('../app/config/redis');
const {
  ManualRevenueEntry,
  Order,
  User,
  Product,
} = require('../app/models');
const AdminDashboardController = require('../app/controllers/adminDashboardController');
const { authorize } = require('../app/middleware/authMiddleware');
const manualRevenueRoutes = require('../app/routes/adminManualRevenueRoutes');

const CONTROLLER_PATH = require.resolve('../app/controllers/adminManualRevenueController');

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    set(key, val) {
      headers[key.toLowerCase()] = val;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function chainableLean(result) {
  const q = {
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    select() { return q; },
    populate() { return q; },
    lean: async () => result,
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return q;
}

async function runTests() {
  const adminId = new mongoose.Types.ObjectId().toString();
  const spoofedAdminId = new mongoose.Types.ObjectId().toString();

  // In-memory store simulating ManualRevenueEntry collection
  const store = [];
  let cacheInvalidationCalls = 0;
  const cacheInvalidationPatterns = [];

  const origCreate = ManualRevenueEntry.create;
  const origFind = ManualRevenueEntry.find;
  const origFindById = ManualRevenueEntry.findById;
  const origFindOne = ManualRevenueEntry.findOne;
  const origFindOneAndUpdate = ManualRevenueEntry.findOneAndUpdate;
  const origCountDocuments = ManualRevenueEntry.countDocuments;
  const origManualAggregate = ManualRevenueEntry.aggregate;
  const origOrderAggregate = Order.aggregate;
  const origOrderCreate = Order.create;
  const origUserCountDocuments = User.countDocuments;
  const origUserAggregate = User.aggregate;
  const origProductCountDocuments = Product.countDocuments;
  const origProductUpdateOne = Product.updateOne;
  const origRedisDelPattern = redisConfig.redisDelPattern;

  // Stub redisConfig.redisDelPattern BEFORE requiring controller so destructured import receives stub
  redisConfig.redisDelPattern = async (pattern) => {
    cacheInvalidationCalls += 1;
    cacheInvalidationPatterns.push(pattern);
    return 1;
  };
  delete require.cache[CONTROLLER_PATH];
  const AdminManualRevenueController = require('../app/controllers/adminManualRevenueController');
  let orderOrProductMutated = false;
  Order.create = async () => {
    orderOrProductMutated = true;
    throw new Error('Order.create must never be called');
  };
  Product.updateOne = async () => {
    orderOrProductMutated = true;
    throw new Error('Product.updateOne must never be called');
  };

  try {
    ManualRevenueEntry.create = async (doc) => {
      if (store.some((e) => e.idempotencyKey === doc.idempotencyKey)) {
        const dupErr = new Error('E11000 duplicate key error index: idempotencyKey_1');
        dupErr.code = 11000;
        dupErr.keyPattern = { idempotencyKey: 1 };
        throw dupErr;
      }
      const created = {
        ...doc,
        _id: new mongoose.Types.ObjectId(),
        __v: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        toJSON() {
          return {
            ...this,
            id: this._id.toString(),
          };
        },
      };
      store.push(created);
      return created;
    };

    ManualRevenueEntry.findOne = (query) => {
      const found = store.find((e) => {
        if (query.idempotencyKey && e.idempotencyKey !== query.idempotencyKey) return false;
        return true;
      });
      return chainableLean(found ? { ...found } : null);
    };

    ManualRevenueEntry.findById = (id) => {
      const found = store.find((e) => e._id.toString() === id.toString());
      return chainableLean(found ? { ...found } : null);
    };

    ManualRevenueEntry.findOneAndUpdate = async (filter, update) => {
      const idx = store.findIndex((e) => {
        if (filter._id && e._id.toString() !== filter._id.toString()) return false;
        if (filter.status && e.status !== filter.status) return false;
        if (filter.__v !== undefined && e.__v !== filter.__v) return false;
        return true;
      });
      if (idx === -1) return null;
      const cur = store[idx];
      const next = {
        ...cur,
        ...(update.$set || {}),
        __v: (cur.__v || 0) + (update.$inc?.__v || 0),
        auditTrail: update.$push?.auditTrail
          ? [...(cur.auditTrail || []), update.$push.auditTrail]
          : cur.auditTrail,
        updatedAt: new Date(),
        toJSON() {
          return { ...this, id: this._id.toString() };
        },
      };
      store[idx] = next;
      return next;
    };

    ManualRevenueEntry.find = (filter) => {
      const filtered = store.filter((e) => {
        if (filter.status && e.status !== filter.status) return false;
        if (filter.paymentMethod && e.paymentMethod !== filter.paymentMethod) return false;
        if (filter.saleDate?.$gte && new Date(e.saleDate) < filter.saleDate.$gte) return false;
        if (filter.saleDate?.$lte && new Date(e.saleDate) > filter.saleDate.$lte) return false;
        return true;
      });
      return chainableLean(filtered);
    };

    ManualRevenueEntry.countDocuments = async (filter) => {
      return store.filter((e) => {
        if (filter.status && e.status !== filter.status) return false;
        if (filter.paymentMethod && e.paymentMethod !== filter.paymentMethod) return false;
        if (filter.saleDate?.$gte && new Date(e.saleDate) < filter.saleDate.$gte) return false;
        if (filter.saleDate?.$lte && new Date(e.saleDate) > filter.saleDate.$lte) return false;
        return true;
      }).length;
    };

    ManualRevenueEntry.aggregate = async (pipeline) => {
      const match = pipeline[0]?.$match || {};
      const group = pipeline[1]?.$group || {};
      const filtered = store.filter((e) => {
        if (match.status && e.status !== match.status) return false;
        if (match.paymentMethod && e.paymentMethod !== match.paymentMethod) return false;
        if (match.saleDate?.$gte && new Date(e.saleDate) < match.saleDate.$gte) return false;
        if (match.saleDate?.$lte && new Date(e.saleDate) > match.saleDate.$lte) return false;
        return true;
      });
      if (group._id === null) {
        if (filtered.length === 0) return [];
        const total = filtered.reduce((acc, e) => acc + e.amount, 0);
        return [{ _id: null, totalAmount: total, totalRevenue: total, count: filtered.length }];
      }
      // Group by IST date string (%Y-%m-%d)
      const byDay = new Map();
      for (const e of filtered) {
        const ist = new Date(new Date(e.saleDate).getTime() + 5.5 * 60 * 60 * 1000);
        const dayKey = ist.toISOString().split('T')[0];
        byDay.set(dayKey, (byDay.get(dayKey) || 0) + e.amount);
      }
      return Array.from(byDay.entries()).map(([k, v]) => ({ _id: k, manualRevenue: v }));
    };

    // 1, 2, 3: Admin creates CASH, UPI, BANK_TRANSFER; createdBy ignores spoofed body; auditTrail has CREATED
    for (const [idx, method] of ['CASH', 'UPI', 'BANK_TRANSFER'].entries()) {
      const beforeCalls = cacheInvalidationCalls;
      const res = createMockRes();
      await AdminManualRevenueController.createEntry(
        {
          user: { id: adminId, role: 'ADMIN' },
          headers: {},
          body: {
            amount: 250.555, // rounds to 250.56
            paymentMethod: method,
            description: `Offline ${method} sale`,
            saleDate: '2026-12-01T18:15:00.000Z', // 23:45 IST on 2026-12-01!
            createdBy: spoofedAdminId,
            status: 'VOIDED',
            idempotencyKey: `key-${method}-${idx}`,
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.strictEqual(res.statusCode, 201);
      assert.strictEqual(res.body.data.amount, 250.56);
      assert.strictEqual(res.body.data.createdBy, adminId);
      assert.strictEqual(res.body.data.status, 'ACTIVE');
      assert.strictEqual(res.body.data.auditTrail.length, 1);
      assert.strictEqual(res.body.data.auditTrail[0].action, 'CREATED');
      assert.strictEqual(res.body.data.auditTrail[0].actor, adminId);
      assert.strictEqual(cacheInvalidationCalls, beforeCalls + 1);
      assert.strictEqual(cacheInvalidationPatterns[cacheInvalidationPatterns.length - 1], 'cache:admin:dashboard:*');
    }

    // 4 & 5: Route middleware enforces authenticate & authorize('ADMIN')
    {
      const layerCount = manualRevenueRoutes.stack.length;
      assert.ok(layerCount >= 5, 'Manual revenue router must mount auth middleware and 4 endpoints');
      let nextErr = null;
      const nonAdminRes = createMockRes();
      authorize('ADMIN')({ user: { id: 'cust1', role: 'CUSTOMER' } }, nonAdminRes, (e) => {
        nextErr = e;
      });
      assert.ok(nonAdminRes.statusCode === 403 || nextErr, 'Non-admin must be rejected');
    }

    // 6: Strict amount validation & invalid inputs never reach DB or invalidate cache
    {
      const countBefore = store.length;
      const callsBefore = cacheInvalidationCalls;
      for (const badBody of [
        { amount: 0, paymentMethod: 'CASH', description: 'Zero', idempotencyKey: 'bad-1' },
        { amount: -50, paymentMethod: 'CASH', description: 'Neg', idempotencyKey: 'bad-2' },
        { amount: 'NaN', paymentMethod: 'CASH', description: 'NaNStr', idempotencyKey: 'bad-3' },
        { amount: NaN, paymentMethod: 'CASH', description: 'NaN', idempotencyKey: 'bad-4' },
        { amount: Infinity, paymentMethod: 'CASH', description: 'Inf', idempotencyKey: 'bad-5' },
        { amount: [100], paymentMethod: 'CASH', description: 'ArrNum', idempotencyKey: 'bad-6' },
        { amount: [], paymentMethod: 'CASH', description: 'ArrEmpty', idempotencyKey: 'bad-7' },
        { amount: {}, paymentMethod: 'CASH', description: 'Obj', idempotencyKey: 'bad-8' },
        { amount: null, paymentMethod: 'CASH', description: 'Null', idempotencyKey: 'bad-9' },
        { amount: true, paymentMethod: 'CASH', description: 'Bool', idempotencyKey: 'bad-10' },
        { amount: '   ', paymentMethod: 'CASH', description: 'Whitespace', idempotencyKey: 'bad-11' },
        { amount: 100, saleDate: 'not-a-date', paymentMethod: 'CASH', description: 'BadDate', idempotencyKey: 'bad-12' },
        { amount: 100, paymentMethod: 'CRYPTO', description: 'BadMethod', idempotencyKey: 'bad-13' },
        { amount: 100, paymentMethod: 'CASH', description: '   ', idempotencyKey: 'bad-14' },
      ]) {
        const res = createMockRes();
        await AdminManualRevenueController.createEntry(
          { user: { id: adminId, role: 'ADMIN' }, headers: {}, body: badBody },
          res,
          (e) => { throw e; }
        );
        assert.strictEqual(res.statusCode, 400);
      }
      assert.strictEqual(store.length, countBefore);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);

      // Valid numeric and string amounts ('100' and 100) succeed
      for (const [idx, amt] of [100, '100'].entries()) {
        const res = createMockRes();
        await AdminManualRevenueController.createEntry(
          {
            user: { id: adminId, role: 'ADMIN' },
            headers: {},
            body: {
              amount: amt,
              paymentMethod: 'CASH',
              description: `Valid amount ${idx}`,
              saleDate: '2026-11-15T10:00:00.000Z',
              idempotencyKey: `valid-amt-${idx}`,
            },
          },
          res,
          (e) => { throw e; }
        );
        assert.strictEqual(res.statusCode, 201);
        assert.strictEqual(res.body.data.amount, 100);
      }
      assert.strictEqual(cacheInvalidationCalls, callsBefore + 2);
    }

    // 7: Duplicate idempotencyKey: identical payload returns 200 duplicate; mismatched payload returns 409; 0 cache invalidations
    {
      const countBefore = store.length;
      const callsBefore = cacheInvalidationCalls;
      const okDupRes = createMockRes();
      await AdminManualRevenueController.createEntry(
        {
          user: { id: adminId, role: 'ADMIN' },
          headers: {},
          body: {
            amount: 250.56,
            paymentMethod: 'CASH',
            description: 'Offline CASH sale',
            idempotencyKey: 'key-CASH-0',
          },
        },
        okDupRes,
        (e) => { throw e; }
      );
      assert.strictEqual(okDupRes.statusCode, 200);
      assert.strictEqual(okDupRes.body.duplicate, true);
      assert.strictEqual(store.length, countBefore);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);

      for (const mismatch of [
        { amount: 999, paymentMethod: 'CASH', description: 'Offline CASH sale' },
        { amount: 250.56, paymentMethod: 'UPI', description: 'Offline CASH sale' },
        { amount: 250.56, paymentMethod: 'CASH', description: 'Different description' },
      ]) {
        const mismatchRes = createMockRes();
        await AdminManualRevenueController.createEntry(
          {
            user: { id: adminId, role: 'ADMIN' },
            headers: {},
            body: {
              ...mismatch,
              idempotencyKey: 'key-CASH-0',
            },
          },
          mismatchRes,
          (e) => { throw e; }
        );
        assert.strictEqual(mismatchRes.statusCode, 409);
        assert.strictEqual(
          mismatchRes.body.message,
          'Idempotency key already used for a different payload.'
        );
      }
      assert.strictEqual(store.length, countBefore);
      assert.strictEqual(store[0].amount, 250.56);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);
    }

    // 7b: Failed database operation does not invalidate cache
    {
      const callsBefore = cacheInvalidationCalls;
      const origMockCreate = ManualRevenueEntry.create;
      ManualRevenueEntry.create = async () => {
        throw new Error('Simulated DB write failure');
      };
      let caughtErr = null;
      await AdminManualRevenueController.createEntry(
        {
          user: { id: adminId, role: 'ADMIN' },
          headers: {},
          body: {
            amount: 120,
            paymentMethod: 'CASH',
            description: 'DB failure test',
            idempotencyKey: 'db-fail-key',
          },
        },
        createMockRes(),
        (err) => { caughtErr = err; }
      );
      ManualRevenueEntry.create = origMockCreate;
      assert.ok(caughtErr && caughtErr.message === 'Simulated DB write failure');
      assert.strictEqual(cacheInvalidationCalls, callsBefore);
    }

    // 7c: E11000 for idempotencyKey when findOne returns null must pass original error to next(error)
    {
      const callsBefore = cacheInvalidationCalls;
      const countBefore = store.length;
      const origMockCreate = ManualRevenueEntry.create;
      const origMockFindOne = ManualRevenueEntry.findOne;
      const dupErr = new Error('E11000 duplicate key error index: idempotencyKey_1');
      dupErr.code = 11000;
      dupErr.keyPattern = { idempotencyKey: 1 };

      ManualRevenueEntry.create = async () => {
        throw dupErr;
      };
      ManualRevenueEntry.findOne = () => chainableLean(null);

      let caughtErr = null;
      const missingRes = createMockRes();
      try {
        await AdminManualRevenueController.createEntry(
          {
            user: { id: adminId, role: 'ADMIN' },
            headers: {},
            body: {
              amount: 150,
              paymentMethod: 'CASH',
              description: 'Missing duplicate record test',
              idempotencyKey: 'missing-dup-key',
            },
          },
          missingRes,
          (err) => { caughtErr = err; }
        );
      } finally {
        ManualRevenueEntry.create = origMockCreate;
        ManualRevenueEntry.findOne = origMockFindOne;
      }

      assert.strictEqual(caughtErr, dupErr);
      assert.strictEqual(missingRes.body, null);
      assert.strictEqual(store.length, countBefore);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);
    }

    // 7d: Unrelated E11000 error (not idempotencyKey) must pass original error to next(error)
    {
      const callsBefore = cacheInvalidationCalls;
      const countBefore = store.length;
      const origMockCreate = ManualRevenueEntry.create;
      const unrelatedDupErr = new Error('E11000 duplicate key error index: otherField_1');
      unrelatedDupErr.code = 11000;
      unrelatedDupErr.keyPattern = { otherField: 1 };

      ManualRevenueEntry.create = async () => {
        throw unrelatedDupErr;
      };

      let caughtErr = null;
      const unrelatedRes = createMockRes();
      try {
        await AdminManualRevenueController.createEntry(
          {
            user: { id: adminId, role: 'ADMIN' },
            headers: {},
            body: {
              amount: 150,
              paymentMethod: 'CASH',
              description: 'Unrelated E11000 test',
              idempotencyKey: 'unrelated-dup-key',
            },
          },
          unrelatedRes,
          (err) => { caughtErr = err; }
        );
      } finally {
        ManualRevenueEntry.create = origMockCreate;
      }

      assert.strictEqual(caughtErr, unrelatedDupErr);
      assert.strictEqual(unrelatedRes.body, null);
      assert.strictEqual(store.length, countBefore);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);
    }

    // 8: Correction requires reason and records previousValues; cache invalidated only on success
    const firstId = store[0]._id.toString();
    {
      const callsBefore = cacheInvalidationCalls;
      const missingReasonRes = createMockRes();
      await AdminManualRevenueController.correctEntry(
        { params: { id: firstId }, user: { id: adminId }, body: { amount: 300 } },
        missingReasonRes,
        (e) => { throw e; }
      );
      assert.strictEqual(missingReasonRes.statusCode, 400);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);

      const okRes = createMockRes();
      await AdminManualRevenueController.correctEntry(
        {
          params: { id: firstId },
          user: { id: adminId },
          body: { amount: 300, reason: 'Cashier miscounted' },
        },
        okRes,
        (e) => { throw e; }
      );
      assert.strictEqual(okRes.statusCode, 200);
      assert.strictEqual(okRes.body.data.amount, 300);
      assert.strictEqual(okRes.body.data.auditTrail.length, 2);
      assert.strictEqual(okRes.body.data.auditTrail[1].action, 'CORRECTED');
      assert.strictEqual(okRes.body.data.auditTrail[1].previousValues.amount, 250.56);
      assert.strictEqual(cacheInvalidationCalls, callsBefore + 1);
    }

    // 9, 10, 11, 12: Void requires reason, rejects repeat void, rejects correcting voided, excludes voided from totals
    {
      const callsBefore = cacheInvalidationCalls;
      const missingReasonVoid = createMockRes();
      await AdminManualRevenueController.voidEntry(
        { params: { id: firstId }, user: { id: adminId }, body: { reason: '' } },
        missingReasonVoid,
        (e) => { throw e; }
      );
      assert.strictEqual(missingReasonVoid.statusCode, 400);
      assert.strictEqual(cacheInvalidationCalls, callsBefore);

      const voidRes = createMockRes();
      await AdminManualRevenueController.voidEntry(
        { params: { id: firstId }, user: { id: adminId }, body: { reason: 'Entered twice' } },
        voidRes,
        (e) => { throw e; }
      );
      assert.strictEqual(voidRes.statusCode, 200);
      assert.strictEqual(voidRes.body.data.status, 'VOIDED');
      assert.strictEqual(voidRes.body.data.amount, 300);
      assert.strictEqual(voidRes.body.data.auditTrail.length, 3);
      assert.strictEqual(cacheInvalidationCalls, callsBefore + 1);

      const repeatVoid = createMockRes();
      await AdminManualRevenueController.voidEntry(
        { params: { id: firstId }, user: { id: adminId }, body: { reason: 'Again' } },
        repeatVoid,
        (e) => { throw e; }
      );
      assert.strictEqual(repeatVoid.statusCode, 400);
      assert.strictEqual(cacheInvalidationCalls, callsBefore + 1);

      const correctVoided = createMockRes();
      await AdminManualRevenueController.correctEntry(
        { params: { id: firstId }, user: { id: adminId }, body: { amount: 400, reason: 'Try edit' } },
        correctVoided,
        (e) => { throw e; }
      );
      assert.strictEqual(correctVoided.statusCode, 400);
      assert.strictEqual(cacheInvalidationCalls, callsBefore + 1);

      const listRes = createMockRes();
      await AdminManualRevenueController.listEntries(
        { query: { startDate: '2026-12-01', endDate: '2026-12-01', status: 'ALL' } },
        listRes,
        (e) => { throw e; }
      );
      assert.strictEqual(listRes.statusCode, 200);
      assert.strictEqual(listRes.body.data.entries.length, 3);
      // 2 active entries (250.56 * 2 = 501.12), voided entry (300) excluded!
      assert.strictEqual(listRes.body.data.totals.activeCount, 2);
      assert.strictEqual(listRes.body.data.totals.activeTotalAmount, 501.12);
    }

    // 13, 14, 15, 16, 17: Dashboard getOverview & getRevenue integrate active manual revenue on IST saleDate without altering order counts/AOV
    {
      Order.aggregate = async (pipeline) => {
        const group = pipeline[1]?.$group || {};
        if (group.totalOrders) return [{ _id: null, totalOrders: 4, completedOrders: 2, cancelledOrders: 1 }];
        if (group.totalRevenue && group.totalRefunds) return [{ _id: null, totalRevenue: 1000, totalRefunds: 100, orderCount: 2 }];
        if (group.grandTotal) return [{ _id: null, itemSubtotal: 900, deliveryCharges: 50, discounts: 20, taxes: 70, grandTotal: 1000, refunds: 100, orderCount: 2 }];
        if (group.revenue) return [{ _id: '2026-12-01', revenue: 900, paidOrdersCount: 2, discounts: 20, deliveryFees: 50, taxes: 70, refunds: 100 }];
        return [];
      };
      User.countDocuments = async () => 10;
      User.aggregate = async () => [{ total: 2 }];
      Product.countDocuments = async () => 5;

      const ovRes = createMockRes();
      await AdminDashboardController.getOverview(
        { query: { startDate: '2026-12-01', endDate: '2026-12-01' } },
        ovRes,
        (e) => { throw e; }
      );
      assert.strictEqual(ovRes.statusCode, 200);
      // Order net revenue = 1000 - 100 = 900; Manual active = 501.12; Combined = 1401.12
      assert.strictEqual(ovRes.body.data.kpis.totalRevenue.orderRevenue, 900);
      assert.strictEqual(ovRes.body.data.kpis.totalRevenue.manualRevenue, 501.12);
      assert.strictEqual(ovRes.body.data.kpis.totalRevenue.value, 1401.12);
      // Order counts & AOV remain strictly Order-based (900 / 2 = 450)
      assert.strictEqual(ovRes.body.data.kpis.totalOrders.value, 4);
      assert.strictEqual(ovRes.body.data.kpis.completedOrders.value, 2);
      assert.strictEqual(ovRes.body.data.kpis.averageOrderValue.value, 450);

      const revRes = createMockRes();
      await AdminDashboardController.getRevenue(
        { query: { startDate: '2026-12-01', endDate: '2026-12-01' } },
        revRes,
        (e) => { throw e; }
      );
      assert.strictEqual(revRes.statusCode, 200);
      assert.strictEqual(revRes.body.data.summary.orderRevenue, 900);
      assert.strictEqual(revRes.body.data.summary.manualRevenue, 501.12);
      assert.strictEqual(revRes.body.data.summary.totalRevenue, 1401.12);
      assert.strictEqual(revRes.body.data.summary.totalPaidOrders, 2);
      assert.strictEqual(revRes.body.data.summary.averageOrderValue, 450);
      assert.strictEqual(revRes.body.data.timeline[0].date, '2026-12-01');
      assert.strictEqual(revRes.body.data.timeline[0].manualRevenue, 501.12);
      assert.strictEqual(revRes.body.data.timeline[0].revenue, 1401.12);
    }

    assert.strictEqual(orderOrProductMutated, false);
    console.log('ALL MANUAL REVENUE REGRESSION TESTS PASSED! ✓');
  } finally {
    ManualRevenueEntry.create = origCreate;
    ManualRevenueEntry.find = origFind;
    ManualRevenueEntry.findById = origFindById;
    ManualRevenueEntry.findOne = origFindOne;
    ManualRevenueEntry.findOneAndUpdate = origFindOneAndUpdate;
    ManualRevenueEntry.countDocuments = origCountDocuments;
    ManualRevenueEntry.aggregate = origManualAggregate;
    Order.aggregate = origOrderAggregate;
    Order.create = origOrderCreate;
    User.countDocuments = origUserCountDocuments;
    User.aggregate = origUserAggregate;
    Product.countDocuments = origProductCountDocuments;
    Product.updateOne = origProductUpdateOne;
    redisConfig.redisDelPattern = origRedisDelPattern;
    delete require.cache[CONTROLLER_PATH];
  }
}

runTests().catch((err) => {
  console.error('Manual revenue test failed:', err);
  process.exit(1);
});

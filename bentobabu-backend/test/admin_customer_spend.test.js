process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const assert = require('assert');
const mongoose = require('mongoose');
const { User, Order } = require('../app/models');
const AdminUserController = require('../app/controllers/adminUserController');

// Helper: Evaluate MongoDB-style $match + $group pipeline used by getUsers in-memory
function evaluateOrderPipeline(orders, pipeline) {
  const matchStage = pipeline[0]?.$match || {};
  const groupStage = pipeline[1]?.$group || {};

  const allowedUserIds = new Set(
    (matchStage.user?.$in || []).map((id) => id.toString())
  );

  const filtered = orders.filter((o) => {
    if (allowedUserIds.size > 0 && !allowedUserIds.has(o.user.toString())) return false;
    if (matchStage.orderStatus?.$ne && o.orderStatus === matchStage.orderStatus.$ne) return false;
    return true;
  });

  const grouped = new Map();
  for (const o of filtered) {
    const key = o.user.toString();
    if (!grouped.has(key)) {
      grouped.set(key, { _id: o.user, orderCount: 0, totalSpent: 0 });
    }
    const acc = grouped.get(key);
    acc.orderCount += 1;

    const qualifiesForRevenue =
      o.paymentStatus === 'PAID' ||
      (o.paymentMethod === 'COD' && o.orderStatus === 'DELIVERED') ||
      o.paymentStatus === 'COLLECTED_BY_RIDER' ||
      o.paymentStatus === 'REFUNDED' ||
      o.paymentDetails?.refundStatus === 'PROCESSED';

    if (qualifiesForRevenue && groupStage.totalSpent) {
      acc.totalSpent += o.grandTotal;
    }
  }

  return Array.from(grouped.values());
}

async function runTests() {
  console.log('Running BentoBabu Admin Customer Total Spend Tests...\n');

  const cust1 = new mongoose.Types.ObjectId();
  const cust2 = new mongoose.Types.ObjectId();
  const cust3 = new mongoose.Types.ObjectId(); // no orders

  const mockUsers = [
    { _id: cust1, name: 'Customer One', email: 'c1@example.com', role: 'CUSTOMER', isActive: true },
    { _id: cust2, name: 'Customer Two', email: 'c2@example.com', role: 'CUSTOMER', isActive: true },
    { _id: cust3, name: 'Customer Three', email: 'c3@example.com', role: 'CUSTOMER', isActive: true },
  ];

  const mockOrders = [
    // cust1: 1 online PAID (499.50), 1 COD DELIVERED (250.25), 1 CANCELLED (999), 1 FAILED (300)
    { user: cust1, orderStatus: 'CONFIRMED', paymentMethod: 'RAZORPAY', paymentStatus: 'PAID', grandTotal: 499.5 },
    { user: cust1, orderStatus: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'COD_PENDING', grandTotal: 250.25 },
    { user: cust1, orderStatus: 'CANCELLED', paymentMethod: 'RAZORPAY', paymentStatus: 'PAID', grandTotal: 999 },
    { user: cust1, orderStatus: 'PENDING', paymentMethod: 'RAZORPAY', paymentStatus: 'FAILED', grandTotal: 300 },
    // cust2: 1 COLLECTED_BY_RIDER (180), 1 REFUNDED (120), 1 COD PENDING (400 - unpaid)
    { user: cust2, orderStatus: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'COLLECTED_BY_RIDER', grandTotal: 180 },
    { user: cust2, orderStatus: 'DELIVERED', paymentMethod: 'RAZORPAY', paymentStatus: 'REFUNDED', grandTotal: 120 },
    { user: cust2, orderStatus: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'COD_PENDING', grandTotal: 400 },
  ];

  const origUserFind = User.find;
  const origUserCount = User.countDocuments;
  const origOrderAggregate = Order.aggregate;

  let aggregateCalls = 0;
  let capturedPipeline = null;

  User.find = () => ({
    select: () => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => mockUsers,
          }),
        }),
      }),
    }),
  });
  User.countDocuments = async () => mockUsers.length;
  Order.aggregate = async (pipeline) => {
    aggregateCalls += 1;
    capturedPipeline = pipeline;
    return evaluateOrderPipeline(mockOrders, pipeline);
  };

  try {
    const makeRes = () => {
      const res = { statusCode: 200, body: null };
      res.status = (code) => {
        res.statusCode = code;
        return res;
      };
      res.json = (payload) => {
        res.body = payload;
        return res;
      };
      return res;
    };

    // 1. Multiple customers with paid, delivered COD, rider-collected, refunded, failed, unpaid, cancelled, and 0 orders
    const res1 = makeRes();
    await AdminUserController.getUsers(
      { query: { role: 'CUSTOMER', page: '1', limit: '50' } },
      res1,
      (err) => { throw err; }
    );

    assert.strictEqual(res1.statusCode, 200);
    assert.strictEqual(res1.body.success, true);
    assert.strictEqual(aggregateCalls, 1, 'Should run a single Order.aggregate query');
    assert.ok(Array.isArray(capturedPipeline) && capturedPipeline[0].$match.user.$in.length === 3);

    const byId = new Map(res1.body.data.users.map((u) => [u._id.toString(), u]));

    // cust1: 3 non-cancelled orders (PAID + COD DELIVERED + FAILED), totalSpent = 499.5 + 250.25 = 749.75
    assert.strictEqual(byId.get(cust1.toString()).orderCount, 3);
    assert.strictEqual(byId.get(cust1.toString()).totalSpent, 749.75);

    // cust2: 3 non-cancelled orders (COLLECTED_BY_RIDER + REFUNDED + COD_PENDING), totalSpent = 180 + 120 = 300
    assert.strictEqual(byId.get(cust2.toString()).orderCount, 3);
    assert.strictEqual(byId.get(cust2.toString()).totalSpent, 300);

    // cust3: 0 orders -> orderCount: 0, totalSpent: 0
    assert.strictEqual(byId.get(cust3.toString()).orderCount, 0);
    assert.strictEqual(byId.get(cust3.toString()).totalSpent, 0);

    // Pagination preserved
    assert.strictEqual(res1.body.data.pagination.totalUsers, 3);
    console.log('✓ PASS: orderCount and totalSpent accurately computed across all customer & order cases');

    // 2. Empty customer list must NOT call Order.aggregate
    User.find = () => ({
      select: () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: async () => [],
            }),
          }),
        }),
      }),
    });
    User.countDocuments = async () => 0;

    const prevCalls = aggregateCalls;
    const resEmpty = makeRes();
    await AdminUserController.getUsers({ query: { role: 'CUSTOMER' } }, resEmpty, (err) => {
      throw err;
    });
    assert.strictEqual(resEmpty.statusCode, 200);
    assert.deepStrictEqual(resEmpty.body.data.users, []);
    assert.strictEqual(aggregateCalls, prevCalls, 'Empty user list must skip Order.aggregate');
    console.log('✓ PASS: Empty user list skips Order.aggregate');
  } finally {
    User.find = origUserFind;
    User.countDocuments = origUserCount;
    Order.aggregate = origOrderAggregate;
  }

  console.log('\nALL ADMIN CUSTOMER SPEND TESTS PASSED! ✓');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});

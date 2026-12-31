process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  Product,
  Order,
  ManualRevenueEntry,
} = require('../app/models');
const ProductController = require('../app/controllers/productController');
const AdminManualRevenueController = require('../app/controllers/adminManualRevenueController');
const AdminDashboardController = require('../app/controllers/adminDashboardController');
const adminDashboardRoutes = require('../app/routes/adminDashboardRoutes');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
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

test('Schema defaults: Product, Order, ManualRevenueEntry profit fields are additive and safe', () => {
  const prod = new Product({
    name: 'Chicken Bento',
    slug: 'chicken-bento',
    description: 'Bento',
    price: 199,
    variants: [{ name: 'Regular', price: 199 }],
  });
  assert.equal(prod.profitPerUnit, null);
  assert.equal(prod.variants[0].profitPerUnit, null);

  const ord = new Order({
    orderNumber: 'BB-TEST-1',
    user: new mongoose.Types.ObjectId(),
    items: [
      {
        product: prod._id,
        productName: 'Chicken Bento',
        quantity: 2,
        unitPrice: 199,
        subtotal: 398,
      },
    ],
    deliveryAddress: {
      fullName: 'Test',
      phone: '9999999999',
      addressLine1: 'Line 1',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
    },
    deliveryZone: new mongoose.Types.ObjectId(),
    itemTotal: 398,
    grandTotal: 398,
    paymentMethod: 'COD',
  });
  assert.equal(ord.deliveredAt, null);
  assert.equal(ord.totalProfit, 0);
  assert.equal(ord.items[0].profitPerUnit, 0);
  assert.equal(ord.items[0].totalProfit, 0);

  const mre = new ManualRevenueEntry({
    amount: 500,
    description: 'Walk-in',
    createdBy: new mongoose.Types.ObjectId(),
  });
  assert.deepEqual(Array.from(mre.items), []);
  assert.equal(mre.totalProfit, 0);
});

test('ProductController.updateProduct validates negative profitPerUnit and preserves omitted profitPerUnit', async () => {
  const prodId = new mongoose.Types.ObjectId();
  const variantId = new mongoose.Types.ObjectId();
  const existingProduct = {
    _id: prodId,
    name: 'Chicken Bento',
    slug: 'chicken-bento',
    price: 199,
    profitPerUnit: 65,
    hasVariants: true,
    variantLabel: 'Size',
    variants: [{ _id: variantId, name: 'Regular', price: 199, profitPerUnit: 65, isAvailable: true, sortOrder: 1 }],
    images: [],
    imagesData: [],
    metaCatalogId: '',
    save: async function save() {
      return this;
    },
    populate: async function populate() {
      return this;
    },
  };

  const origFindById = Product.findById;
  Product.findById = async () => existingProduct;

  try {
    // 1. Negative profitPerUnit rejected
    const badRes = createMockRes();
    await ProductController.updateProduct(
      { params: { id: prodId.toString() }, body: { profitPerUnit: -10 } },
      badRes,
      (err) => { throw err; }
    );
    assert.equal(badRes.statusCode, 400);
    assert.equal(badRes.body.success, false);

    // 2. Partial update omitting profitPerUnit preserves existing product & variant profitPerUnit
    const okRes = createMockRes();
    await ProductController.updateProduct(
      {
        params: { id: prodId.toString() },
        body: {
          name: 'Chicken Bento Updated',
          hasVariants: true,
          variants: [{ _id: variantId.toString(), name: 'Regular', price: 209 }],
        },
      },
      okRes,
      (err) => { throw err; }
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(existingProduct.profitPerUnit, 65);
    assert.equal(existingProduct.variants[0].profitPerUnit, 65);
  } finally {
    Product.findById = origFindById;
  }
});

test('AdminManualRevenueController supports lump-sum, attributed items, partial correction preservation, and explicit clear', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const prodId = new mongoose.Types.ObjectId();
  const varId = new mongoose.Types.ObjectId();

  const origProductFind = Product.find;
  const origMreCreate = ManualRevenueEntry.create;
  const origMreFindById = ManualRevenueEntry.findById;
  const origMreFindOneAndUpdate = ManualRevenueEntry.findOneAndUpdate;

  Product.find = () => ({
    lean: async () => [
      {
        _id: prodId,
        name: 'Chicken Bento',
        price: 199,
        profitPerUnit: 65,
        variants: [{ _id: varId, name: 'Large', price: 249, profitPerUnit: 80 }],
      },
    ],
  });

  let lastCreatedPayload = null;
  ManualRevenueEntry.create = async (doc) => {
    lastCreatedPayload = doc;
    return { _id: new mongoose.Types.ObjectId(), ...doc, toJSON() { return this; } };
  };

  try {
    // 1. Lump-sum entry without items
    const lumpRes = createMockRes();
    await AdminManualRevenueController.createEntry(
      {
        user: { id: adminId },
        headers: {},
        body: {
          amount: 400,
          paymentMethod: 'CASH',
          description: 'Catering advance',
          idempotencyKey: 'test-lump-1',
        },
      },
      lumpRes,
      (err) => { throw err; }
    );
    assert.equal(lumpRes.statusCode, 201);
    assert.deepEqual(lastCreatedPayload.items, []);
    assert.equal(lastCreatedPayload.totalProfit, 0);

    // 2. Product-attributed entry with variant profitPerUnit
    const attrRes = createMockRes();
    await AdminManualRevenueController.createEntry(
      {
        user: { id: adminId },
        headers: {},
        body: {
          amount: 498,
          paymentMethod: 'UPI',
          description: 'Walk-in Chicken Bento Large x2',
          idempotencyKey: 'test-attr-1',
          items: [{ product: prodId.toString(), variantId: varId.toString(), quantity: 2 }],
        },
      },
      attrRes,
      (err) => { throw err; }
    );
    assert.equal(attrRes.statusCode, 201);
    assert.equal(lastCreatedPayload.items.length, 1);
    assert.equal(lastCreatedPayload.items[0].profitPerUnit, 80);
    assert.equal(lastCreatedPayload.items[0].totalProfit, 160);
    assert.equal(lastCreatedPayload.totalProfit, 160);

    // 3. Partial correction omitting items MUST NOT wipe existing items/totalProfit
    const entryId = new mongoose.Types.ObjectId().toString();
    const existingDoc = {
      _id: entryId,
      __v: 0,
      status: 'ACTIVE',
      amount: 498,
      description: 'Walk-in',
      notes: 'Old note',
      items: lastCreatedPayload.items,
      totalProfit: 160,
    };
    ManualRevenueEntry.findById = async () => existingDoc;

    let capturedUpdate = null;
    ManualRevenueEntry.findOneAndUpdate = async (_filter, update) => {
      capturedUpdate = update;
      return { ...existingDoc, ...update.$set, toJSON() { return this; } };
    };

    const partialRes = createMockRes();
    await AdminManualRevenueController.correctEntry(
      {
        user: { id: adminId },
        params: { id: entryId },
        body: { reason: 'Fix note', notes: 'Updated note' },
      },
      partialRes,
      (err) => { throw err; }
    );
    assert.equal(partialRes.statusCode, 200);
    assert.equal(capturedUpdate.$set.notes, 'Updated note');
    assert.equal(Object.prototype.hasOwnProperty.call(capturedUpdate.$set, 'items'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(capturedUpdate.$set, 'totalProfit'), false);

    // 4. Explicit empty items: [] clears attribution and records previousValues
    const clearRes = createMockRes();
    await AdminManualRevenueController.correctEntry(
      {
        user: { id: adminId },
        params: { id: entryId },
        body: { reason: 'Convert to lump-sum', items: [] },
      },
      clearRes,
      (err) => { throw err; }
    );
    assert.equal(clearRes.statusCode, 200);
    assert.deepEqual(capturedUpdate.$set.items, []);
    assert.equal(capturedUpdate.$set.totalProfit, 0);
    assert.equal(capturedUpdate.$push.auditTrail.previousValues.totalProfit, 160);
    assert.equal(capturedUpdate.$push.auditTrail.previousValues.items.length, 1);
  } finally {
    Product.find = origProductFind;
    ManualRevenueEntry.create = origMreCreate;
    ManualRevenueEntry.findById = origMreFindById;
    ManualRevenueEntry.findOneAndUpdate = origMreFindOneAndUpdate;
  }
});

test('AdminDashboardController.getProfit merges online + offline profit, excludes full refunds, and preserves scope note', async () => {
  const profitRoute = adminDashboardRoutes.stack.find((l) => l.route && l.route.path === '/profit');
  assert.ok(profitRoute, '/profit route must be mounted on adminDashboardRoutes');

  const prodId = new mongoose.Types.ObjectId();
  const origOrderAgg = Order.aggregate;
  const origMreAgg = ManualRevenueEntry.aggregate;

  const capturedOrderPipelines = [];
  let orderCall = 0;
  Order.aggregate = async (pipeline) => {
    capturedOrderPipelines.push(pipeline);
    orderCall++;
    if (orderCall === 1) {
      return [{ deliveredOrdersCount: 2, partialRefundOrderCount: 1, partialRefundTotalAmount: 50 }];
    }
    return [
      {
        _id: { productId: prodId, variantId: null },
        productName: 'Chicken Bento',
        variantName: '',
        onlineQuantity: 3,
        onlineProfit: 195,
      },
    ];
  };

  let mreCall = 0;
  ManualRevenueEntry.aggregate = async () => {
    mreCall++;
    if (mreCall === 1) {
      return [{ attributedOfflineSalesCount: 1, unattributedOfflineSalesCount: 2 }];
    }
    return [
      {
        _id: { productId: prodId, variantId: null },
        productName: 'Chicken Bento',
        variantName: '',
        offlineQuantity: 2,
        offlineProfit: 130,
      },
    ];
  };

  try {
    const res = createMockRes();
    await AdminDashboardController.getProfit({ query: { period: '30d' } }, res, (err) => {
      throw err;
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);

    const data = res.body.data;
    assert.match(data.accountingScopeNote, /Excludes free promotional items/i);
    assert.equal(data.summary.onlineProfit, 195);
    assert.equal(data.summary.offlineProfit, 130);
    assert.equal(data.summary.totalProfit, 325);
    assert.equal(data.summary.totalUnitsSold, 5);
    assert.equal(data.summary.deliveredOrdersCount, 2);
    assert.equal(data.summary.attributedOfflineSalesCount, 1);
    assert.equal(data.summary.unattributedOfflineSalesCount, 2);
    assert.deepEqual(data.summary.partialRefunds, { orderCount: 1, totalRefundAmount: 50 });

    assert.equal(data.products.length, 1);
    assert.equal(data.products[0].totalQuantity, 5);
    assert.equal(data.products[0].totalProfit, 325);
    assert.equal(data.products[0].avgProfitPerUnit, 65);

    // Verify pipeline uses DELIVERED + REFUNDED exclusion and never uses $updatedAt
    const matchStage = capturedOrderPipelines[0][0].$match;
    assert.equal(matchStage.orderStatus, 'DELIVERED');
    assert.deepEqual(matchStage.paymentStatus, { $ne: 'REFUNDED' });
    const pipelineJson = JSON.stringify(capturedOrderPipelines[0]);
    assert.equal(pipelineJson.includes('$updatedAt'), false);
    assert.equal(pipelineJson.includes('$deliveredAt'), true);
    assert.equal(pipelineJson.includes('$statusHistory'), true);
  } finally {
    Order.aggregate = origOrderAgg;
    ManualRevenueEntry.aggregate = origMreAgg;
  }
});

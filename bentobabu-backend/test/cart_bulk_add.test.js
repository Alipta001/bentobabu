const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { Cart, Product, DailyMenu } = require('../app/models');
const DailyInventoryService = require('../app/services/dailyInventoryService');
const CartController = require('../app/controllers/cartController');
const cartRoutes = require('../app/routes/cartRoutes');

test.after(() => {
  setImmediate(() => process.exit(0));
});

function makeRes() {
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

test('cartRoutes mounts /items/bulk behind authenticate middleware', () => {
  const stack = cartRoutes.stack || [];
  const authMiddlewareIdx = stack.findIndex((layer) => !layer.route && layer.name === 'authenticate');
  const bulkRouteIdx = stack.findIndex(
    (layer) => layer.route && layer.route.path === '/items/bulk' && layer.route.methods.post
  );
  const singleRouteIdx = stack.findIndex(
    (layer) => layer.route && layer.route.path === '/items' && layer.route.methods.post
  );
  assert.ok(authMiddlewareIdx >= 0, 'authenticate middleware must be mounted on cartRoutes');
  assert.ok(bulkRouteIdx > authMiddlewareIdx, '/items/bulk must run after authenticate');
  assert.ok(singleRouteIdx > authMiddlewareIdx, '/items must remain mounted after authenticate');
});

test('CartController.addItemsBulk atomically validates, increments, saves once, and preserves existing addItem', async () => {
  const origProductFind = Product.find;
  const origProductFindById = Product.findById;
  const origDailyMenuFindOne = DailyMenu.findOne;
  const origGetInventoryMap = DailyInventoryService.getInventoryMapForDate;
  const origGetOrCreateInv = DailyInventoryService.getOrCreateDailyInventory;
  const origCartFindOne = Cart.findOne;
  const origCalculateCart = CartController.calculateCart;
  const origCheckAvail = CartController.checkProductAvailabilityToday;

  const userId = new mongoose.Types.ObjectId();
  const prodA = new mongoose.Types.ObjectId(); // Bread Sandwich, stock 5
  const prodB = new mongoose.Types.ObjectId(); // Oats Smoothie, stock 3
  const prodInactive = new mongoose.Types.ObjectId();
  const prodUnavailable = new mongoose.Types.ObjectId();
  const prodVariant = new mongoose.Types.ObjectId();
  const prodMissing = new mongoose.Types.ObjectId();

  const catalog = new Map([
    [prodA.toString(), { _id: prodA, name: 'Bread Sandwich', isActive: true, isAvailable: true, hasVariants: false, stockQuantity: 5 }],
    [prodB.toString(), { _id: prodB, name: 'Oats Smoothie', isActive: true, isAvailable: true, hasVariants: false, stockQuantity: 3 }],
    [prodInactive.toString(), { _id: prodInactive, name: 'Inactive Item', isActive: false, isAvailable: true, hasVariants: false, stockQuantity: 5 }],
    [prodUnavailable.toString(), { _id: prodUnavailable, name: 'Sold Out Item', isActive: true, isAvailable: false, hasVariants: false, stockQuantity: 5 }],
    [prodVariant.toString(), { _id: prodVariant, name: 'Variant Bowl', isActive: true, isAvailable: true, hasVariants: true, stockQuantity: 5 }],
  ]);

  Product.find = (query) => {
    const ids = (query?._id?.$in || []).map((id) => id.toString());
    return {
      select() { return this; },
      async lean() {
        return ids.map((id) => catalog.get(id)).filter(Boolean);
      },
    };
  };
  Product.findById = async (id) => catalog.get(id.toString()) || null;
  DailyMenu.findOne = () => ({ async lean() { return null; } });
  DailyInventoryService.getInventoryMapForDate = async () => new Map();
  DailyInventoryService.getOrCreateDailyInventory = async () => null;
  CartController.checkProductAvailabilityToday = async () => true;
  CartController.calculateCart = async (cartDoc) => ({
    items: cartDoc.items.map((it) => ({
      product: { id: it.product.toString() },
      quantity: it.quantity,
      variantId: it.variantId || null,
    })),
    itemCount: cartDoc.items.length,
    itemTotal: 100,
    isAllOrderable: true,
  });

  let saveCount = 0;
  function makeMockCart(initialItems = []) {
    saveCount = 0;
    return {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      items: initialItems.map((it) => ({ ...it })),
      async save() {
        saveCount += 1;
        return this;
      },
    };
  }

  try {
    // 1. Multiple valid products added successfully (1 save)
    const cart1 = makeMockCart();
    Cart.findOne = async () => cart1;
    const res1 = makeRes();
    await CartController.addItemsBulk(
      {
        user: { id: userId.toString() },
        body: {
          items: [
            { productId: prodA.toString(), quantity: 1 },
            { productId: prodB.toString(), quantity: 1 },
          ],
        },
      },
      res1,
      (err) => { throw err; }
    );
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.body.success, true);
    assert.equal(saveCount, 1);
    assert.equal(cart1.items.length, 2);
    assert.equal(cart1.items[0].quantity, 1);
    assert.equal(cart1.items[1].quantity, 1);

    // 2. Existing quantities are incremented correctly (1 save)
    const cart2 = makeMockCart([{ product: prodA, variantId: null, quantity: 2 }]);
    Cart.findOne = async () => cart2;
    const res2 = makeRes();
    await CartController.addItemsBulk(
      {
        user: { id: userId.toString() },
        body: {
          items: [
            { productId: prodA.toString(), quantity: 1 },
            { productId: prodB.toString(), quantity: 2 },
          ],
        },
      },
      res2,
      (err) => { throw err; }
    );
    assert.equal(res2.statusCode, 200);
    assert.equal(saveCount, 1);
    assert.equal(cart2.items.find((i) => i.product.toString() === prodA.toString()).quantity, 3);
    assert.equal(cart2.items.find((i) => i.product.toString() === prodB.toString()).quantity, 2);

    // Failure scenarios must leave cart completely unchanged and saveCount === 0
    const failureCases = [
      {
        label: 'invalid product ID',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: 'not-an-id', quantity: 1 }],
        expectedStatus: 400,
      },
      {
        label: 'missing product',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodMissing.toString(), quantity: 1 }],
        expectedStatus: 404,
      },
      {
        label: 'inactive product',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodInactive.toString(), quantity: 1 }],
        expectedStatus: 400,
      },
      {
        label: 'unavailable product',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodUnavailable.toString(), quantity: 1 }],
        expectedStatus: 400,
      },
      {
        label: 'variant-enabled product',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodVariant.toString(), quantity: 1 }],
        expectedStatus: 400,
      },
      {
        label: 'insufficient stock accounting for existing cart quantity (prodB has 2 in cart, stock 3, requesting +2 = 4)',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodB.toString(), quantity: 2 }],
        expectedStatus: 400,
      },
      {
        label: 'invalid quantity (0)',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodB.toString(), quantity: 0 }],
        expectedStatus: 400,
      },
      {
        label: 'invalid quantity (float)',
        items: [{ productId: prodA.toString(), quantity: 1.5 }],
        expectedStatus: 400,
      },
      {
        label: 'duplicate product IDs',
        items: [{ productId: prodA.toString(), quantity: 1 }, { productId: prodA.toString(), quantity: 1 }],
        expectedStatus: 400,
      },
      {
        label: 'empty items array',
        items: [],
        expectedStatus: 400,
      },
    ];

    for (const tc of failureCases) {
      const guardedCart = makeMockCart([{ product: prodB, variantId: null, quantity: 2 }]);
      Cart.findOne = async () => guardedCart;
      const resFail = makeRes();
      await CartController.addItemsBulk(
        { user: { id: userId.toString() }, body: { items: tc.items } },
        resFail,
        (err) => { throw err; }
      );
      assert.equal(resFail.statusCode, tc.expectedStatus, `${tc.label}: unexpected status`);
      assert.equal(resFail.body.success, false, `${tc.label}: success should be false`);
      assert.equal(saveCount, 0, `${tc.label}: cart.save must not be called`);
      assert.equal(guardedCart.items.length, 1, `${tc.label}: cart items count unchanged`);
      assert.equal(guardedCart.items[0].product.toString(), prodB.toString());
      assert.equal(guardedCart.items[0].quantity, 2);
    }

    // 13. Existing single-item addItem behavior remains unchanged
    const singleCart = makeMockCart();
    Cart.findOne = async () => singleCart;
    const resSingle = makeRes();
    await CartController.addItem(
      { user: { id: userId.toString() }, body: { productId: prodA.toString(), quantity: 2 } },
      resSingle,
      (err) => { throw err; }
    );
    assert.equal(resSingle.statusCode, 200);
    assert.equal(saveCount, 1);
    assert.equal(singleCart.items.length, 1);
    assert.equal(singleCart.items[0].quantity, 2);
  } finally {
    Product.find = origProductFind;
    Product.findById = origProductFindById;
    DailyMenu.findOne = origDailyMenuFindOne;
    DailyInventoryService.getInventoryMapForDate = origGetInventoryMap;
    DailyInventoryService.getOrCreateDailyInventory = origGetOrCreateInv;
    Cart.findOne = origCartFindOne;
    CartController.calculateCart = origCalculateCart;
    CartController.checkProductAvailabilityToday = origCheckAvail;
  }
});

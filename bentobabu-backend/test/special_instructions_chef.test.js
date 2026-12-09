process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { Cart, Order, Product, DailyMenu, SystemSetting, Address, DeliveryZone } = require('../app/models');
const DailyInventoryService = require('../app/services/dailyInventoryService');
const { OfferEngineService } = require('../app/services/offerEngineService');
const { PreparationReminderService } = require('../app/services/preparationReminderService');
const NotificationDispatcher = require('../app/utils/notificationDispatcher');
const CartController = require('../app/controllers/cartController');
const OrderController = require('../app/controllers/orderController');

function createRes() {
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

function makeObjectId() {
  return new mongoose.Types.ObjectId();
}

test('Cart & Order Mongoose schemas accept optional specialInstructions and enforce 200-char limit', () => {
  const userId = makeObjectId();
  const prodId = makeObjectId();

  // 1. Cart item without instructions remains valid
  const cartNoInstr = new Cart({
    user: userId,
    items: [{ product: prodId, quantity: 1 }],
  });
  assert.equal(cartNoInstr.validateSync(), undefined);
  assert.equal(cartNoInstr.items[0].specialInstructions, '');

  // 2. Cart item > 200 chars fails validation
  const cartTooLong = new Cart({
    user: userId,
    items: [{ product: prodId, quantity: 1, specialInstructions: 'a'.repeat(201) }],
  });
  assert.ok(cartTooLong.validateSync());

  // 3. Existing/legacy Order without specialInstructions remains valid
  const orderLegacy = new Order({
    orderNumber: 'BB-TEST-1',
    user: userId,
    items: [
      {
        product: prodId,
        productName: 'Oats Bowl',
        quantity: 2,
        unitPrice: 150,
        subtotal: 300,
      },
    ],
    deliveryAddress: {
      fullName: 'Test User',
      phone: '9999999999',
      addressLine: '123 Main St',
      city: 'Kolkata',
      state: 'West Bengal',
      pincode: '700120',
    },
    itemTotal: 300,
    deliveryCharge: 0,
    taxAmount: 0,
    grandTotal: 300,
    paymentMethod: 'COD',
  });
  assert.equal(orderLegacy.validateSync(), undefined);
  assert.equal(orderLegacy.items[0].specialInstructions, '');

  // 4. Order item snapshot with valid specialInstructions
  const orderWithInstr = new Order({
    orderNumber: 'BB-TEST-2',
    user: userId,
    items: [
      {
        product: prodId,
        productName: 'Oats Bowl',
        quantity: 2,
        unitPrice: 150,
        subtotal: 300,
        specialInstructions: 'Add a little sugar',
      },
    ],
    deliveryAddress: {
      fullName: 'Test User',
      phone: '9999999999',
      addressLine: '123 Main St',
      city: 'Kolkata',
      state: 'West Bengal',
      pincode: '700120',
    },
    itemTotal: 300,
    deliveryCharge: 0,
    taxAmount: 0,
    grandTotal: 300,
    paymentMethod: 'COD',
  });
  assert.equal(orderWithInstr.validateSync(), undefined);
  assert.equal(orderWithInstr.items[0].specialInstructions, 'Add a little sugar');
});

test('CartController handles validation, sanitization, merge semantics, and variant isolation', async () => {
  const origProductFindById = Product.findById;
  const origDailyMenuFindOne = DailyMenu.findOne;
  const origSystemSettingFindOne = SystemSetting.findOne;
  const origCartFindOne = Cart.findOne;
  const origCartFindById = Cart.findById;
  const origGetOrCreateInv = DailyInventoryService.getOrCreateDailyInventory;
  const origGetInvMap = DailyInventoryService.getInventoryMapForDate;

  const userId = makeObjectId().toString();
  const prodId = makeObjectId();
  const varA = makeObjectId();
  const varB = makeObjectId();

  const mockProduct = {
    _id: prodId,
    name: 'Oats Bowl',
    slug: 'oats-bowl',
    images: ['img.jpg'],
    price: 150,
    stockQuantity: 20,
    isActive: true,
    isAvailable: true,
    hasVariants: true,
    variants: [
      { _id: varA, name: 'Regular', price: 150, isAvailable: true },
      { _id: varB, name: 'Large', price: 220, isAvailable: true },
    ],
  };

  let storedCart = new Cart({ user: userId, items: [] });
  storedCart.save = async function () {
    return this;
  };

  Product.findById = async (id) => (String(id) === String(prodId) ? mockProduct : null);
  DailyMenu.findOne = () => ({ lean: async () => null });
  SystemSetting.findOne = () => ({ lean: async () => null });
  DailyInventoryService.getOrCreateDailyInventory = async () => ({
    remainingStock: 20,
    isManuallyDisabled: false,
  });
  DailyInventoryService.getInventoryMapForDate = async () =>
    new Map([[String(prodId), { remainingStock: 20, isManuallyDisabled: false }]]);
  Cart.findOne = async () => storedCart;
  Cart.findById = () => ({
    populate: async () => ({
      _id: storedCart._id,
      items: storedCart.items.map((it) => ({
        product: mockProduct,
        variantId: it.variantId,
        quantity: it.quantity,
        specialInstructions: it.specialInstructions,
      })),
    }),
  });

  try {
    // 1. Reject > 200 chars with 400
    {
      const res = createRes();
      await CartController.addItem(
        {
          user: { id: userId },
          body: { productId: prodId.toString(), variantId: varA.toString(), quantity: 1, specialInstructions: 'x'.repeat(201) },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.success, false);
    }

    // 2. Reject non-string value with 400
    {
      const res = createRes();
      await CartController.updateItemQuantity(
        {
          user: { id: userId },
          params: { productId: prodId.toString() },
          query: {},
          body: { variantId: varA.toString(), specialInstructions: 12345 },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 400);
    }

    // 3. Strip HTML tags safely and save valid instruction
    {
      const res = createRes();
      await CartController.addItem(
        {
          user: { id: userId },
          body: {
            productId: prodId.toString(),
            variantId: varA.toString(),
            quantity: 1,
            specialInstructions: '  <script>alert(1)</script>Add <b>a little</b> sugar  ',
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(storedCart.items[0].specialInstructions, 'alert(1) Add a little sugar');
      assert.equal(res.body.data.items[0].specialInstructions, 'alert(1) Add a little sugar');
    }

    // 4. Different variant retains independent instruction
    {
      const res = createRes();
      await CartController.addItem(
        {
          user: { id: userId },
          body: {
            productId: prodId.toString(),
            variantId: varB.toString(),
            quantity: 1,
            specialInstructions: 'Keep nuts separate',
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(storedCart.items.length, 2);
      assert.equal(storedCart.items[0].specialInstructions, 'alert(1) Add a little sugar');
      assert.equal(storedCart.items[1].specialInstructions, 'Keep nuts separate');
    }

    // 5. Whitespace-only instruction normalizes to empty string
    {
      const res = createRes();
      await CartController.updateItemQuantity(
        {
          user: { id: userId },
          params: { productId: prodId.toString() },
          query: {},
          body: { variantId: varA.toString(), specialInstructions: '   \n\t  ' },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(storedCart.items[0].specialInstructions, '');
    }

    // 6. mergeCart: missing specialInstructions from legacy client preserves server instruction
    {
      const res = createRes();
      await CartController.mergeCart(
        {
          user: { id: userId },
          body: {
            items: [{ productId: prodId.toString(), variantId: varB.toString(), quantity: 2 }],
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(storedCart.items[1].specialInstructions, 'Keep nuts separate');
      assert.equal(storedCart.items[1].quantity, 2);
    }

    // 7. mergeCart: explicit empty string clears existing server instruction; non-empty updates it
    {
      const res = createRes();
      await CartController.mergeCart(
        {
          user: { id: userId },
          body: {
            items: [
              { productId: prodId.toString(), variantId: varA.toString(), quantity: 1, specialInstructions: 'Less sweet' },
              { productId: prodId.toString(), variantId: varB.toString(), quantity: 2, specialInstructions: '' },
            ],
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(storedCart.items[0].specialInstructions, 'Less sweet');
      assert.equal(storedCart.items[1].specialInstructions, '');
    }

    // 8. Multiline instruction preserves newlines and collapses horizontal spaces
    {
      const res = createRes();
      await CartController.updateItemQuantity(
        {
          user: { id: userId },
          params: { productId: prodId.toString() },
          query: {},
          body: {
            variantId: varA.toString(),
            specialInstructions: '  Add   a little sugar\r\nKeep   nuts\t\tseparate  ',
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(
        storedCart.items[0].specialInstructions,
        'Add a little sugar\nKeep nuts separate'
      );
    }
  } finally {
    Product.findById = origProductFindById;
    DailyMenu.findOne = origDailyMenuFindOne;
    SystemSetting.findOne = origSystemSettingFindOne;
    Cart.findOne = origCartFindOne;
    Cart.findById = origCartFindById;
    DailyInventoryService.getOrCreateDailyInventory = origGetOrCreateInv;
    DailyInventoryService.getInventoryMapForDate = origGetInvMap;
  }
});

test('OrderController.placeOrder snapshots item specialInstructions, handles legacy/empty items, idempotency, and failure rollback', async () => {
  const origAddressFindOne = Address.findOne;
  const origZoneFindOne = DeliveryZone.findOne;
  const origDailyMenuFindOne = DailyMenu.findOne;
  const origSystemSettingFindOne = SystemSetting.findOne;
  const origCartFindOne = Cart.findOne;
  const origCartFindOneAndUpdate = Cart.findOneAndUpdate;
  const origProductFind = Product.find;
  const origOrderFindOne = Order.findOne;
  const origOrderSave = Order.prototype.save;
  const origGetOrCreateInv = DailyInventoryService.getOrCreateDailyInventory;
  const origReserveStock = DailyInventoryService.reserveStockAtomic;
  const origReleaseStock = DailyInventoryService.releaseStockAtomic;
  const origEvalOffers = OfferEngineService.evaluateCartOffers;
  const origScheduleReminder = PreparationReminderService.scheduleOrRecalculateReminder;
  const origNotifyStaff = NotificationDispatcher.dispatchStaffOrderPush;
  const origNotifyOrder = NotificationDispatcher.dispatchOrderPlaced;

  const userId = makeObjectId().toString();
  const addressId = makeObjectId().toString();
  const prod1Id = makeObjectId();
  const prod2Id = makeObjectId();
  const prod3Id = makeObjectId();

  const mockProducts = [
    { _id: prod1Id, name: 'Oats Bowl', price: 150, isActive: true, isAvailable: true, hasVariants: false, images: ['oats.jpg'] },
    { _id: prod2Id, name: 'Banana Sandwich', price: 120, isActive: true, isAvailable: true, hasVariants: false, images: ['bs.jpg'] },
    { _id: prod3Id, name: 'Quinoa Salad', price: 180, isActive: true, isAvailable: true, hasVariants: false, images: ['qs.jpg'] },
  ];

  let cartDoc = {
    user: userId,
    items: [
      { product: prod1Id, variantId: null, quantity: 2, specialInstructions: 'Add a little sugar\nKeep nuts separate' },
      { product: prod2Id, variantId: null, quantity: 1, specialInstructions: '' },
      { product: prod3Id, variantId: null, quantity: 1 }, // legacy item without specialInstructions
    ],
  };

  const savedOrders = new Map();
  let shouldFailSave = false;
  let stockReleased = false;

  Address.findOne = async () => ({
    _id: addressId,
    user: userId,
    fullName: 'Test Customer',
    phone: '9999999999',
    addressLine: '123 Park St',
    landmark: '',
    city: 'Kolkata',
    state: 'West Bengal',
    pincode: '700120',
    addressType: 'HOME',
  });
  DeliveryZone.findOne = async () => ({
    _id: makeObjectId(),
    name: 'Central',
    pincodes: ['700120'],
    isActive: true,
    deliveryCharge: 0,
    freeDeliveryThreshold: 0,
  });
  DailyMenu.findOne = () => ({ lean: async () => null });
  SystemSetting.findOne = () => ({ lean: async () => null });
  Cart.findOne = async () => cartDoc;
  Cart.findOneAndUpdate = async (_q, update) => {
    if (update?.$set?.items) {
      cartDoc = { ...cartDoc, items: update.$set.items };
    }
    return cartDoc;
  };
  Product.find = () => ({ lean: async () => mockProducts });
  DailyInventoryService.getOrCreateDailyInventory = async () => ({ remainingStock: 20, isManuallyDisabled: false });
  DailyInventoryService.reserveStockAtomic = async () => true;
  DailyInventoryService.releaseStockAtomic = async () => {
    stockReleased = true;
    return true;
  };
  OfferEngineService.evaluateCartOffers = async () => ({
    appliedOffers: [],
    totalOfferDiscountPaise: 0,
    matchedOfferCoupon: false,
  });
  PreparationReminderService.scheduleOrRecalculateReminder = async () => {};
  NotificationDispatcher.dispatchStaffOrderPush = async () => {};
  NotificationDispatcher.dispatchOrderPlaced = async () => {};

  Order.findOne = async (query) => {
    if (query?.idempotencyKey && savedOrders.has(query.idempotencyKey)) {
      return savedOrders.get(query.idempotencyKey);
    }
    return null;
  };
  Order.prototype.save = async function () {
    if (shouldFailSave) {
      throw new Error('Simulated order save failure');
    }
    if (this.idempotencyKey) {
      savedOrders.set(this.idempotencyKey, this);
    }
    return this;
  };

  try {
    // 1, 2, 3, 4: Place order with multiple items (multiline, empty, legacy undefined)
    {
      const res = createRes();
      await OrderController.placeOrder(
        {
          user: { id: userId },
          headers: {},
          body: {
            addressId,
            paymentMethod: 'COD',
            idempotencyKey: 'idem-snap-1',
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 201, JSON.stringify(res.body));
      assert.equal(res.body.success, true);
      const items = res.body.data.items;
      assert.equal(items.length, 3);
      assert.equal(items[0].specialInstructions, 'Add a little sugar\nKeep nuts separate');
      assert.equal(items[1].specialInstructions, '');
      assert.equal(items[2].specialInstructions, '');
      assert.equal(cartDoc.items.length, 0);
    }

    // 5: Idempotent retry does not overwrite existing instructions
    {
      const res = createRes();
      await OrderController.placeOrder(
        {
          user: { id: userId },
          headers: {},
          body: {
            addressId,
            paymentMethod: 'COD',
            idempotencyKey: 'idem-snap-1',
          },
        },
        res,
        (e) => { throw e; }
      );
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.idempotentReplay, true);
      assert.equal(res.body.data.items[0].specialInstructions, 'Add a little sugar\nKeep nuts separate');
    }

    // 6: Failed order creation preserves cart and releases reserved stock without saving partial order
    {
      cartDoc = {
        user: userId,
        items: [
          { product: prod1Id, variantId: null, quantity: 1, specialInstructions: 'No onions' },
        ],
      };
      shouldFailSave = true;
      stockReleased = false;
      const failRes = createRes();
      let forwardedErr = null;
      await OrderController.placeOrder(
        {
          user: { id: userId },
          headers: {},
          body: {
            addressId,
            paymentMethod: 'COD',
            idempotencyKey: 'idem-fail-1',
          },
        },
        failRes,
        (e) => { forwardedErr = e; }
      );
      assert.ok(forwardedErr !== null || failRes.statusCode >= 400);
      assert.equal(stockReleased, true);
      assert.equal(savedOrders.has('idem-fail-1'), false);
      assert.equal(cartDoc.items.length, 1);
      assert.equal(cartDoc.items[0].specialInstructions, 'No onions');
    }
  } finally {
    Address.findOne = origAddressFindOne;
    DeliveryZone.findOne = origZoneFindOne;
    DailyMenu.findOne = origDailyMenuFindOne;
    SystemSetting.findOne = origSystemSettingFindOne;
    Cart.findOne = origCartFindOne;
    Cart.findOneAndUpdate = origCartFindOneAndUpdate;
    Product.find = origProductFind;
    Order.findOne = origOrderFindOne;
    Order.prototype.save = origOrderSave;
    DailyInventoryService.getOrCreateDailyInventory = origGetOrCreateInv;
    DailyInventoryService.reserveStockAtomic = origReserveStock;
    DailyInventoryService.releaseStockAtomic = origReleaseStock;
    OfferEngineService.evaluateCartOffers = origEvalOffers;
    PreparationReminderService.scheduleOrRecalculateReminder = origScheduleReminder;
    NotificationDispatcher.dispatchStaffOrderPush = origNotifyStaff;
    NotificationDispatcher.dispatchOrderPlaced = origNotifyOrder;
  }
});

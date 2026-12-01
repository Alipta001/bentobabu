const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const redisConfig = require('../app/config/redis');
redisConfig.redisDelPattern = async () => 0;

const {
  Order,
  Cart,
  Product,
  Address,
  DeliveryZone,
  DeliverySlot,
  SystemSetting,
  DailyMenu,
  DailyInventory,
} = require('../app/models');
const DailyInventoryService = require('../app/services/dailyInventoryService');
const DeliverySlotService = require('../app/services/deliverySlotService');
const { OfferEngineService } = require('../app/services/offerEngineService');
const OrderController = require('../app/controllers/orderController');

test.after(() => {
  setImmediate(() => process.exit(0));
});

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

function makeZone(id, name, pincode, deliveryCharge, minimumOrderAmount = 0) {
  return {
    _id: id,
    name,
    pincodes: [pincode],
    deliveryCharge,
    minimumOrderAmount,
    isActive: true,
    isDeleted: false,
  };
}

test('computeDeliveryChargePaise enforces ₹100 (10000 paise) free-delivery threshold', () => {
  const zone30 = { deliveryCharge: 30 };
  const zone45 = { deliveryCharge: 45 };

  assert.equal(
    OrderController.computeDeliveryChargePaise({
      itemTotalPaise: 9900,
      chargeEnabledSetting: { value: true },
      chargeAmountSetting: { value: 25 },
      zone: zone30,
    }),
    3000
  );
  assert.equal(
    OrderController.computeDeliveryChargePaise({
      itemTotalPaise: 10000,
      chargeEnabledSetting: { value: true },
      chargeAmountSetting: { value: 25 },
      zone: zone30,
    }),
    0
  );
  assert.equal(
    OrderController.computeDeliveryChargePaise({
      itemTotalPaise: 15000,
      chargeEnabledSetting: { value: true },
      chargeAmountSetting: { value: 25 },
      zone: zone45,
    }),
    0
  );
  assert.equal(
    OrderController.computeDeliveryChargePaise({
      itemTotalPaise: 8000,
      chargeEnabledSetting: { value: true },
      chargeAmountSetting: { value: 25 },
      zone: zone45,
    }),
    4500
  );
  assert.equal(
    OrderController.computeDeliveryChargePaise({
      itemTotalPaise: 8000,
      chargeEnabledSetting: { value: false },
      chargeAmountSetting: { value: 25 },
      zone: zone45,
    }),
    0
  );
});

test('getCheckoutSummary enforces ₹100 threshold, zone fees, min-order independence, discount immunity, and ignores client deliveryCharge', async () => {
  const origAddressFindOne = Address.findOne;
  const origCartFindOne = Cart.findOne;
  const origDeliveryZoneFindOne = DeliveryZone.findOne;
  const origSystemSettingFind = SystemSetting.find;
  const origDailyMenuFindOne = DailyMenu.findOne;
  const origDailyInventoryFind = DailyInventory.find;
  const origProductFind = Product.find;
  const origOfferEval = OfferEngineService.evaluateCartOffers;

  const userId = new mongoose.Types.ObjectId();
  const addressId = new mongoose.Types.ObjectId();
  const zone30Id = new mongoose.Types.ObjectId();
  const zone45Id = new mongoose.Types.ObjectId();
  const prodId = new mongoose.Types.ObjectId();

  let currentPrice = 99;
  let currentPincode = '700120';
  let currentOfferDiscountPaise = 0;
  let currentChargeEnabled = true;
  let currentMinOrder = 0;

  Address.findOne = async () => ({
    _id: addressId,
    user: userId,
    pincode: currentPincode,
    city: 'Barrackpore',
    state: 'WB',
  });

  Cart.findOne = async () => ({
    _id: new mongoose.Types.ObjectId(),
    user: userId,
    items: [{ product: prodId, quantity: 1 }],
  });

  DeliveryZone.findOne = async (q) => {
    if (q.pincodes === '700120') return makeZone(zone30Id, 'Barrackpore', '700120', 30);
    if (q.pincodes === '700121') return makeZone(zone45Id, 'Outer Zone', '700121', 45);
    return null;
  };

  SystemSetting.find = () => ({
    async lean() {
      return [
        { key: 'MINIMUM_ORDER_VALUE', value: currentMinOrder },
        { key: 'DELIVERY_CHARGE_ENABLED', value: currentChargeEnabled },
        { key: 'DELIVERY_CHARGE_AMOUNT', value: 25 },
      ];
    },
  });

  DailyMenu.findOne = () => ({
    async lean() {
      return null;
    },
  });

  DailyInventory.find = () => ({
    async lean() {
      return [];
    },
  });

  Product.find = async () => [
    {
      _id: prodId,
      name: 'Test Bento Bowl',
      price: currentPrice,
      hasVariants: false,
      isAvailable: true,
      isActive: true,
    },
  ];

  OfferEngineService.evaluateCartOffers = async () => ({
    appliedOffers:
      currentOfferDiscountPaise > 0
        ? [{ offerName: 'Test Promo', discountAmount: currentOfferDiscountPaise / 100 }]
        : [],
    totalOfferDiscountPaise: currentOfferDiscountPaise,
    couponWarning: null,
  });

  async function runSummary(pincode, extraBody = {}) {
    currentPincode = pincode;
    const res = createMockRes();
    await OrderController.getCheckoutSummary(
      {
        user: { id: userId.toString() },
        body: {
          addressId: addressId.toString(),
          ...extraBody,
        },
      },
      res,
      (err) => {
        throw err;
      }
    );
    return res;
  }

  try {
    // ₹99 subtotal + ₹30 zone fee -> ₹30 delivery
    currentPrice = 99;
    let res = await runSummary('700120');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.deliveryCharge, 30);

    // ₹100 subtotal + ₹30 zone fee -> ₹0 delivery
    currentPrice = 100;
    res = await runSummary('700120');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.deliveryCharge, 0);

    // ₹150 subtotal + ₹45 zone fee -> ₹0 delivery
    currentPrice = 150;
    res = await runSummary('700121');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.deliveryCharge, 0);

    // ₹80 subtotal + ₹45 zone fee -> ₹45 delivery (switching PIN changes fee)
    currentPrice = 80;
    res = await runSummary('700121', { deliveryCharge: 0 }); // client deliveryCharge ignored
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.deliveryCharge, 45);

    // Global delivery charges disabled -> ₹0 even at ₹80
    currentChargeEnabled = false;
    res = await runSummary('700121');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.deliveryCharge, 0);
    currentChargeEnabled = true;

    // Coupon/offer discounts reducing net payable below ₹100 still keep free delivery when itemTotal >= ₹100
    currentPrice = 120;
    currentOfferDiscountPaise = 4000; // ₹40 off -> ₹80 net
    res = await runSummary('700121');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.itemTotal, 120);
    assert.equal(res.body.data.offerDiscount, 40);
    assert.equal(res.body.data.deliveryCharge, 0);
    assert.equal(res.body.data.grandTotal, 80);
    currentOfferDiscountPaise = 0;

    // Minimum-order eligibility remains independent
    currentPrice = 80;
    currentMinOrder = 99;
    res = await runSummary('700121');
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /Minimum order/i);
  } finally {
    Address.findOne = origAddressFindOne;
    Cart.findOne = origCartFindOne;
    DeliveryZone.findOne = origDeliveryZoneFindOne;
    SystemSetting.find = origSystemSettingFind;
    DailyMenu.findOne = origDailyMenuFindOne;
    DailyInventory.find = origDailyInventoryFind;
    Product.find = origProductFind;
    OfferEngineService.evaluateCartOffers = origOfferEval;
  }
});

test('placeOrder calculates and snapshots the same ₹100 threshold delivery fee and ignores client deliveryCharge', async () => {
  const origStartSession = mongoose.startSession;
  const origAddressFindOne = Address.findOne;
  const origDeliveryZoneFindOne = DeliveryZone.findOne;
  const origDeliverySlotFindOne = DeliverySlot.findOne;
  const origSystemSettingFindOne = SystemSetting.findOne;
  const origDailyMenuFindOne = DailyMenu.findOne;
  const origCartFindOne = Cart.findOne;
  const origCartFindOneAndUpdate = Cart.findOneAndUpdate;
  const origProductFind = Product.find;
  const origReserveStock = DailyInventoryService.reserveStockAtomic;
  const origGetOrCreateInv = DailyInventoryService.getOrCreateDailyInventory;
  const origGetInventoryMap = DailyInventoryService.getInventoryMapForDate;
  const origValidateSlot = DeliverySlotService.validateSlotForBooking;
  const origIncrementSlot = DeliverySlotService.incrementSlotBooking;
  const origOfferEval = OfferEngineService.evaluateCartOffers;
  const origOrderSave = Order.prototype.save;

  const userId = new mongoose.Types.ObjectId();
  const addressId = new mongoose.Types.ObjectId();
  const zone30Id = new mongoose.Types.ObjectId();
  const zone45Id = new mongoose.Types.ObjectId();
  const prodId = new mongoose.Types.ObjectId();
  const slotId = new mongoose.Types.ObjectId();

  let currentPrice = 99;
  let currentPincode = '700120';

  const origClient = mongoose.connection.client;
  mongoose.connection.client = {
    topology: { description: { type: 'ReplicaSetWithPrimary' } },
  };
  mongoose.startSession = async () => ({
    startTransaction() {},
    async commitTransaction() {},
    async abortTransaction() {},
    async endSession() {},
  });

  Address.findOne = async () => ({
    _id: addressId,
    user: userId,
    fullName: 'Test Customer',
    phone: '9876543210',
    addressLine: '123 Test St',
    landmark: '',
    city: 'Barrackpore',
    state: 'WB',
    pincode: currentPincode,
    addressType: 'HOME',
  });

  DeliveryZone.findOne = async (q) => {
    if (q.pincodes === '700120') return makeZone(zone30Id, 'Barrackpore', '700120', 30);
    if (q.pincodes === '700121') return makeZone(zone45Id, 'Outer Zone', '700121', 45);
    return null;
  };

  DeliverySlot.findOne = () => ({
    async lean() {
      return {
        _id: slotId,
        isActive: true,
        dateStr: '2099-12-31',
        slotKey: 'lunch',
        label: 'Lunch',
        startTime: '12:00',
        endTime: '13:00',
      };
    },
  });

  SystemSetting.findOne = (q) => {
    let val = null;
    if (q.key === 'ORDER_ACCEPTANCE_ENABLED') val = { key: 'ORDER_ACCEPTANCE_ENABLED', value: true };
    else if (q.key === 'DELIVERY_CHARGE_ENABLED') val = { key: 'DELIVERY_CHARGE_ENABLED', value: true };
    else if (q.key === 'DELIVERY_CHARGE_AMOUNT') val = { key: 'DELIVERY_CHARGE_AMOUNT', value: 25 };
    else if (q.key && q.key.$in) val = { key: 'MINIMUM_ORDER_VALUE', value: 0 };
    const chain = {
      lean() { return chain; },
      session() { return chain; },
      then(resolve, reject) {
        return Promise.resolve(val).then(resolve, reject);
      },
    };
    return chain;
  };

  DailyMenu.findOne = () => ({
    async lean() {
      return null;
    },
  });

  DailyInventory.find = () => ({
    async lean() {
      return [];
    },
  });

  const cartDoc = {
    _id: new mongoose.Types.ObjectId(),
    user: userId,
    items: [{ product: prodId, quantity: 1 }],
    async save() {
      return this;
    },
  };
  Cart.findOne = () => ({
    async session() {
      return cartDoc;
    },
    then(resolve, reject) {
      return Promise.resolve(cartDoc).then(resolve, reject);
    },
  });
  Cart.findOneAndUpdate = () => ({
    async session() {
      return {};
    },
    then(resolve, reject) {
      return Promise.resolve({}).then(resolve, reject);
    },
  });

  Product.find = () => {
    const chain = {
      lean() { return chain; },
      session() { return chain; },
      then(resolve, reject) {
        return Promise.resolve([
          {
            _id: prodId,
            name: 'Test Bento Bowl',
            price: currentPrice,
            hasVariants: false,
            isAvailable: true,
            isActive: true,
            images: [],
          },
        ]).then(resolve, reject);
      },
    };
    return chain;
  };

  DailyInventoryService.getOrCreateDailyInventory = async () => ({});
  DailyInventoryService.getInventoryMapForDate = async () => new Map();
  DailyInventoryService.reserveStockAtomic = async () => true;
  DeliverySlotService.validateSlotForBooking = async () => ({ allowed: true });
  DeliverySlotService.incrementSlotBooking = async () => ({
    _id: slotId,
    dateStr: '2099-12-31',
    slotKey: 'lunch',
    label: 'Lunch',
    startTime: '12:00',
    endTime: '13:00',
  });
  OfferEngineService.evaluateCartOffers = async () => ({
    appliedOffers: [],
    totalOfferDiscountPaise: 0,
  });
  Order.prototype.save = async function () {
    return this;
  };

  async function runPlaceOrder() {
    const res = createMockRes();
    await OrderController.placeOrder(
      {
        user: { id: userId.toString() },
        headers: {},
        body: {
          addressId: addressId.toString(),
          paymentMethod: 'COD',
          deliveryCharge: 999, // client tampering must be ignored
        },
      },
      res,
      (err) => {
        throw err;
      }
    );
    return res;
  }

  try {
    // ₹99 subtotal + ₹30 zone fee -> ₹30 delivery snapshotted
    currentPrice = 99;
    currentPincode = '700120';
    let res = await runPlaceOrder();
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.deliveryCharge, 30);
    assert.equal(res.body.data.grandTotal, 129);

    // ₹100 subtotal + ₹30 zone fee -> ₹0 delivery snapshotted
    currentPrice = 100;
    currentPincode = '700120';
    res = await runPlaceOrder();
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.deliveryCharge, 0);
    assert.equal(res.body.data.grandTotal, 100);

    // ₹80 subtotal + ₹45 zone fee -> ₹45 delivery snapshotted
    currentPrice = 80;
    currentPincode = '700121';
    res = await runPlaceOrder();
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.deliveryCharge, 45);
    assert.equal(res.body.data.grandTotal, 125);
  } finally {
    mongoose.connection.client = origClient;
    mongoose.startSession = origStartSession;
    Address.findOne = origAddressFindOne;
    DeliveryZone.findOne = origDeliveryZoneFindOne;
    DeliverySlot.findOne = origDeliverySlotFindOne;
    SystemSetting.findOne = origSystemSettingFindOne;
    DailyMenu.findOne = origDailyMenuFindOne;
    Cart.findOne = origCartFindOne;
    Cart.findOneAndUpdate = origCartFindOneAndUpdate;
    Product.find = origProductFind;
    DailyInventoryService.reserveStockAtomic = origReserveStock;
    DailyInventoryService.getOrCreateDailyInventory = origGetOrCreateInv;
    DailyInventoryService.getInventoryMapForDate = origGetInventoryMap;
    DeliverySlotService.validateSlotForBooking = origValidateSlot;
    DeliverySlotService.incrementSlotBooking = origIncrementSlot;
    OfferEngineService.evaluateCartOffers = origOfferEval;
    Order.prototype.save = origOrderSave;
  }
});

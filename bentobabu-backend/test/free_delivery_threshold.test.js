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
const AdminDeliveryController = require('../app/controllers/adminDeliveryController');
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

function makeZone(id, name, pincode, deliveryCharge, freeDeliveryThreshold, minimumOrderAmount = 0) {
  return {
    _id: id,
    name,
    pincodes: [pincode],
    deliveryCharge,
    ...(freeDeliveryThreshold !== undefined ? { freeDeliveryThreshold } : {}),
    minimumOrderAmount,
    isActive: true,
    isDeleted: false,
  };
}

test('DeliveryZone schema defaults freeDeliveryThreshold to 100 and AdminDeliveryController creates/updates per-zone threshold', async () => {
  const defaultZone = new DeliveryZone({
    name: 'Default Zone',
    pincodes: ['700120'],
    deliveryCharge: 30,
  });
  assert.equal(defaultZone.freeDeliveryThreshold, 100);

  const origFindOne = DeliveryZone.findOne;
  const origCreate = DeliveryZone.create;

  let createdPayload = null;
  DeliveryZone.findOne = async () => null;
  DeliveryZone.create = async (payload) => {
    createdPayload = payload;
    return { _id: new mongoose.Types.ObjectId(), ...payload };
  };

  try {
    const createRes = createMockRes();
    await AdminDeliveryController.createZone(
      {
        body: {
          name: 'Zone A',
          pincodes: ['700120'],
          deliveryCharge: 20,
          freeDeliveryThreshold: 120,
        },
      },
      createRes,
      (e) => { throw e; }
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(createdPayload.freeDeliveryThreshold, 120);

    const existingZone = {
      _id: new mongoose.Types.ObjectId(),
      name: 'Zone A',
      pincodes: ['700120'],
      deliveryCharge: 20,
      freeDeliveryThreshold: 120,
      isActive: true,
      async save() { return this; },
    };
    DeliveryZone.findOne = async (q) => (q._id && !q._id.$ne ? existingZone : null);

    const updateRes = createMockRes();
    await AdminDeliveryController.updateZone(
      {
        params: { id: existingZone._id.toString() },
        body: { freeDeliveryThreshold: 150 },
      },
      updateRes,
      (e) => { throw e; }
    );
    assert.equal(updateRes.statusCode, 200);
    assert.equal(existingZone.freeDeliveryThreshold, 150);

    const invalidRes = createMockRes();
    await AdminDeliveryController.updateZone(
      {
        params: { id: existingZone._id.toString() },
        body: { freeDeliveryThreshold: -10 },
      },
      invalidRes,
      (e) => { throw e; }
    );
    assert.equal(invalidRes.statusCode, 400);
  } finally {
    DeliveryZone.findOne = origFindOne;
    DeliveryZone.create = origCreate;
  }
});

test('computeDeliveryChargePaise enforces per-zone freeDeliveryThreshold and ₹100 legacy fallback', () => {
  const zoneA = { deliveryCharge: 20, freeDeliveryThreshold: 120 };
  const zoneB = { deliveryCharge: 30, freeDeliveryThreshold: 150 };
  const zoneC = { deliveryCharge: 40, freeDeliveryThreshold: 200 };
  const legacyZone = { deliveryCharge: 30 };

  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 11900, chargeEnabledSetting: { value: true }, zone: zoneA }), 2000);
  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 12000, chargeEnabledSetting: { value: true }, zone: zoneA }), 0);

  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 14900, chargeEnabledSetting: { value: true }, zone: zoneB }), 3000);
  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 15000, chargeEnabledSetting: { value: true }, zone: zoneB }), 0);

  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 19900, chargeEnabledSetting: { value: true }, zone: zoneC }), 4000);
  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 20000, chargeEnabledSetting: { value: true }, zone: zoneC }), 0);

  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 9900, chargeEnabledSetting: { value: true }, zone: legacyZone }), 3000);
  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 10000, chargeEnabledSetting: { value: true }, zone: legacyZone }), 0);

  assert.equal(OrderController.computeDeliveryChargePaise({ itemTotalPaise: 11900, chargeEnabledSetting: { value: false }, zone: zoneA }), 0);
});

test('getCheckoutSummary enforces per-zone thresholds (Zone A/B/C & legacy), min-order independence, discount immunity, and ignores client deliveryCharge', async () => {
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
  const prodId = new mongoose.Types.ObjectId();

  let currentPrice = 119;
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
    if (q.pincodes === '700120') return makeZone(new mongoose.Types.ObjectId(), 'Zone A', '700120', 20, 120);
    if (q.pincodes === '700121') return makeZone(new mongoose.Types.ObjectId(), 'Zone B', '700121', 30, 150);
    if (q.pincodes === '700122') return makeZone(new mongoose.Types.ObjectId(), 'Zone C', '700122', 40, 200);
    if (q.pincodes === '700123') return makeZone(new mongoose.Types.ObjectId(), 'Legacy Zone', '700123', 30, undefined);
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

  DailyMenu.findOne = () => ({ async lean() { return null; } });
  DailyInventory.find = () => ({ async lean() { return []; } });
  Product.find = async () => [{ _id: prodId, name: 'Test Bento Bowl', price: currentPrice, hasVariants: false, isAvailable: true, isActive: true }];

  OfferEngineService.evaluateCartOffers = async () => ({
    appliedOffers: currentOfferDiscountPaise > 0 ? [{ offerName: 'Test Promo', discountAmount: currentOfferDiscountPaise / 100 }] : [],
    totalOfferDiscountPaise: currentOfferDiscountPaise,
    couponWarning: null,
  });

  async function runSummary(pincode, extraBody = {}) {
    currentPincode = pincode;
    const res = createMockRes();
    await OrderController.getCheckoutSummary(
      { user: { id: userId.toString() }, body: { addressId: addressId.toString(), ...extraBody } },
      res,
      (err) => { throw err; }
    );
    return res;
  }

  try {
    // Zone A: ₹119 -> ₹20; ₹120 -> ₹0
    currentPrice = 119;
    assert.equal((await runSummary('700120')).body.data.deliveryCharge, 20);
    currentPrice = 120;
    assert.equal((await runSummary('700120')).body.data.deliveryCharge, 0);

    // Zone B: ₹149 -> ₹30; ₹150 -> ₹0
    currentPrice = 149;
    assert.equal((await runSummary('700121')).body.data.deliveryCharge, 30);
    currentPrice = 150;
    assert.equal((await runSummary('700121')).body.data.deliveryCharge, 0);

    // Zone C: ₹199 -> ₹40 (ignores client deliveryCharge); ₹200 -> ₹0
    currentPrice = 199;
    assert.equal((await runSummary('700122', { deliveryCharge: 0 })).body.data.deliveryCharge, 40);
    currentPrice = 200;
    assert.equal((await runSummary('700122')).body.data.deliveryCharge, 0);

    // Legacy zone without freeDeliveryThreshold: ₹99 -> ₹30; ₹100 -> ₹0
    currentPrice = 99;
    assert.equal((await runSummary('700123')).body.data.deliveryCharge, 30);
    currentPrice = 100;
    assert.equal((await runSummary('700123')).body.data.deliveryCharge, 0);

    // Offer discount reducing net total below zone threshold still qualifies using pre-discount itemTotal
    currentPrice = 150;
    currentOfferDiscountPaise = 4000;
    const discountRes = await runSummary('700121');
    assert.equal(discountRes.body.data.deliveryCharge, 0);
    assert.equal(discountRes.body.data.grandTotal, 110);
    currentOfferDiscountPaise = 0;

    // Minimum-order eligibility remains independent
    currentPrice = 80;
    currentMinOrder = 99;
    const minRes = await runSummary('700120');
    assert.equal(minRes.statusCode, 400);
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

test('placeOrder calculates and snapshots the same per-zone threshold fee and ignores client deliveryCharge', async () => {
  const origStartSession = mongoose.startSession;
  const origClient = mongoose.connection.client;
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
  const prodId = new mongoose.Types.ObjectId();

  let currentPrice = 119;
  let currentPincode = '700120';

  mongoose.connection.client = { topology: { description: { type: 'ReplicaSetWithPrimary' } } };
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
    if (q.pincodes === '700120') return makeZone(new mongoose.Types.ObjectId(), 'Zone A', '700120', 20, 120);
    if (q.pincodes === '700122') return makeZone(new mongoose.Types.ObjectId(), 'Zone C', '700122', 40, 200);
    return null;
  };

  SystemSetting.findOne = (q) => {
    let val = null;
    if (q.key === 'ORDER_ACCEPTANCE_ENABLED') val = { key: 'ORDER_ACCEPTANCE_ENABLED', value: true };
    else if (q.key === 'DELIVERY_CHARGE_ENABLED') val = { key: 'DELIVERY_CHARGE_ENABLED', value: true };
    else if (q.key === 'DELIVERY_CHARGE_AMOUNT') val = { key: 'DELIVERY_CHARGE_AMOUNT', value: 25 };
    else if (q.key && q.key.$in) val = { key: 'MINIMUM_ORDER_VALUE', value: 0 };
    const chain = {
      lean() { return chain; },
      session() { return chain; },
      then(resolve, reject) { return Promise.resolve(val).then(resolve, reject); },
    };
    return chain;
  };

  DailyMenu.findOne = () => ({ async lean() { return null; } });
  const cartDoc = { _id: new mongoose.Types.ObjectId(), user: userId, items: [{ product: prodId, quantity: 1 }], async save() { return this; } };
  Cart.findOne = () => ({ async session() { return cartDoc; }, then(resolve, reject) { return Promise.resolve(cartDoc).then(resolve, reject); } });
  Cart.findOneAndUpdate = () => ({ async session() { return {}; }, then(resolve, reject) { return Promise.resolve({}).then(resolve, reject); } });
  Product.find = () => {
    const chain = {
      lean() { return chain; },
      session() { return chain; },
      then(resolve, reject) {
        return Promise.resolve([{ _id: prodId, name: 'Test Bento Bowl', price: currentPrice, hasVariants: false, isAvailable: true, isActive: true, images: [] }]).then(resolve, reject);
      },
    };
    return chain;
  };

  DailyInventoryService.getOrCreateDailyInventory = async () => ({});
  DailyInventoryService.getInventoryMapForDate = async () => new Map();
  DailyInventoryService.reserveStockAtomic = async () => true;
  DeliverySlotService.validateSlotForBooking = async () => ({ allowed: true });
  OfferEngineService.evaluateCartOffers = async () => ({ appliedOffers: [], totalOfferDiscountPaise: 0 });
  Order.prototype.save = async function () { return this; };

  async function runPlaceOrder() {
    const res = createMockRes();
    await OrderController.placeOrder(
      { user: { id: userId.toString() }, headers: {}, body: { addressId: addressId.toString(), paymentMethod: 'COD', deliveryCharge: 999 } },
      res,
      (err) => { throw err; }
    );
    return res;
  }

  try {
    currentPrice = 119;
    currentPincode = '700120';
    let res = await runPlaceOrder();
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.deliveryCharge, 20);
    assert.equal(res.body.data.grandTotal, 139);

    currentPrice = 120;
    res = await runPlaceOrder();
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.deliveryCharge, 0);
    assert.equal(res.body.data.grandTotal, 120);

    currentPrice = 199;
    currentPincode = '700122';
    res = await runPlaceOrder();
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.deliveryCharge, 40);
    assert.equal(res.body.data.grandTotal, 239);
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

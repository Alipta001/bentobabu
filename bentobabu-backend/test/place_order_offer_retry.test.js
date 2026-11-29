process.env.NODE_ENV = 'test';

const assert = require('assert');
const mongoose = require('mongoose');

require.cache[require.resolve('../app/config/redis')] = {
  id: require.resolve('../app/config/redis'),
  filename: require.resolve('../app/config/redis'),
  loaded: true,
  exports: {
    redisGet: async () => null,
    redisSet: async () => {},
    redisDelPattern: async () => {},
    getProductCacheVersion: async () => '1',
  },
};

const {
  Order,
  Cart,
  Product,
  Address,
  DeliveryZone,
  SystemSetting,
  DailyMenu,
} = require('../app/models');
const OrderController = require('../app/controllers/orderController');
const DailyInventoryService = require('../app/services/dailyInventoryService');
const { OfferEngineService } = require('../app/services/offerEngineService');

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.data = payload; return this; },
  };
}

function makeChain(val) {
  return {
    session() { return this; },
    lean() { return Promise.resolve(val); },
    sort() { return this; },
    select() { return this; },
    populate() { return this; },
    then(res, rej) { return Promise.resolve(val).then(res, rej); },
  };
}

async function runTests() {
  console.log('\n=== BentoBabu placeOrder Offer Retry Regression Tests ===\n');

  const origTopo = mongoose.connection.client;
  const origStartSession = mongoose.startSession;
  const origCartFindOne = Cart.findOne;
  const origCartFindOneAndUpdate = Cart.findOneAndUpdate;
  const origDailyGetOrCreate = DailyInventoryService.getOrCreateDailyInventory;
  const origDailyGetMap = DailyInventoryService.getInventoryMapForDate;
  const origDailyReserve = DailyInventoryService.reserveStockAtomic;
  const origSettingFindOne = SystemSetting.findOne;
  const origDailyMenuFindOne = DailyMenu.findOne;
  const origAddrFindOne = Address.findOne;
  const origZoneFindOne = DeliveryZone.findOne;
  const origProdFind = Product.find;
  const origOrderSave = Order.prototype.save;
  const origEvalOffers = OfferEngineService.evaluateCartOffers;
  const origReserveOffers = OfferEngineService.reserveOffersForOrder;

  try {
    // Simulate ReplicaSetWithPrimary topology
    mongoose.connection.client = { topology: { description: { type: 'ReplicaSetWithPrimary' } } };

    const userId = new mongoose.Types.ObjectId();
    const prodId = new mongoose.Types.ObjectId();
    const addrId = new mongoose.Types.ObjectId();
    const zoneId = new mongoose.Types.ObjectId();
    const offerId = new mongoose.Types.ObjectId();

    const sessionsLog = [];
    mongoose.startSession = async () => {
      const s = {
        id: sessionsLog.length + 1,
        started: false,
        committed: false,
        aborted: false,
        ended: false,
        startTransaction() { this.started = true; },
        async commitTransaction() { this.committed = true; },
        async abortTransaction() { this.aborted = true; },
        endSession() { this.ended = true; },
      };
      sessionsLog.push(s);
      return s;
    };

    DailyInventoryService.getOrCreateDailyInventory = async () => {};
    DailyInventoryService.getInventoryMapForDate = async () => new Map();
    DailyInventoryService.reserveStockAtomic = async () => {};
    SystemSetting.findOne = () => makeChain(null);
    DailyMenu.findOne = () => makeChain(null);
    Address.findOne = () => makeChain({
      _id: addrId,
      fullName: 'Test User',
      phone: '9999999999',
      addressLine: '123 Main',
      city: 'Kolkata',
      state: 'WB',
      pincode: '700122',
      addressType: 'HOME',
    });
    DeliveryZone.findOne = () => makeChain({ _id: zoneId, name: 'Zone A', pincode: '700122', deliveryCharge: 0, isActive: true });
    Product.find = () => makeChain([{ _id: prodId, name: 'Bento', price: 300, stockQuantity: 20, isAvailable: true, isActive: true, images: [] }]);
    Cart.findOne = () => makeChain({ user: userId, items: [{ product: prodId, quantity: 1 }] });
    Cart.findOneAndUpdate = () => makeChain({});
    OfferEngineService.evaluateCartOffers = async () => ({
      matchedOfferCoupon: false,
      couponError: null,
      appliedOffers: [{ offerId, name: 'Auto 10%', offerType: 'PERCENTAGE', discountAmount: 30 }],
      totalOfferDiscountPaise: 3000,
    });

    let orderSaveCalls = 0;
    Order.prototype.save = async function () {
      orderSaveCalls += 1;
      return this;
    };

    // 1. OfferUserCounter (offer, user) E11000 is retried after aborting & ending previous session
    sessionsLog.length = 0;
    orderSaveCalls = 0;
    let reserveCalls = 0;
    OfferEngineService.reserveOffersForOrder = async () => {
      reserveCalls += 1;
      if (reserveCalls === 1) {
        throw Object.assign(
          new Error('E11000 duplicate key error index: offer_1_user_1'),
          { code: 11000, keyPattern: { offer: 1, user: 1 } }
        );
      }
      return [{ offerId }];
    };

    const res1 = createMockRes();
    await OrderController.placeOrder(
      { user: { id: userId.toString() }, headers: {}, body: { addressId: addrId.toString(), paymentMethod: 'COD' } },
      res1,
      (e) => { throw e; }
    );
    assert.strictEqual(res1.statusCode, 201, JSON.stringify(res1.data));
    assert.strictEqual(sessionsLog.length, 2, 'Should retry on a fresh session');
    assert.strictEqual(sessionsLog[0].aborted, true, 'First session must be aborted');
    assert.strictEqual(sessionsLog[0].ended, true, 'First session must be ended');
    assert.strictEqual(sessionsLog[1].committed, true, 'Second session must commit');
    assert.strictEqual(orderSaveCalls, 2);

    // 2. Unrelated E11000 (e.g. duplicate orderNumber) must NOT be retried
    sessionsLog.length = 0;
    OfferEngineService.reserveOffersForOrder = async () => {
      throw Object.assign(
        new Error('E11000 duplicate key error index: orderNumber_1'),
        { code: 11000, keyPattern: { orderNumber: 1 } }
      );
    };
    const res2 = createMockRes();
    await OrderController.placeOrder(
      { user: { id: userId.toString() }, headers: {}, body: { addressId: addrId.toString(), paymentMethod: 'COD' } },
      res2,
      (e) => { throw e; }
    );
    assert.strictEqual(res2.statusCode, 400);
    assert.strictEqual(sessionsLog.length, 1, 'Unrelated E11000 must NOT retry');
    assert.strictEqual(sessionsLog[0].aborted, true);
    assert.strictEqual(sessionsLog[0].ended, true);

    // 3. Existing WriteConflict (code 112) still retries normally
    sessionsLog.length = 0;
    let wcCalls = 0;
    OfferEngineService.reserveOffersForOrder = async () => {
      wcCalls += 1;
      if (wcCalls === 1) {
        throw Object.assign(new Error('WriteConflict'), { code: 112, errorLabels: ['TransientTransactionError'] });
      }
      return [{ offerId }];
    };
    const res3 = createMockRes();
    await OrderController.placeOrder(
      { user: { id: userId.toString() }, headers: {}, body: { addressId: addrId.toString(), paymentMethod: 'COD' } },
      res3,
      (e) => { throw e; }
    );
    assert.strictEqual(res3.statusCode, 201);
    assert.strictEqual(sessionsLog.length, 2);

    console.log('✅ All placeOrder offer retry regression tests passed!\n');
  } finally {
    mongoose.connection.client = origTopo;
    mongoose.startSession = origStartSession;
    Cart.findOne = origCartFindOne;
    Cart.findOneAndUpdate = origCartFindOneAndUpdate;
    DailyInventoryService.getOrCreateDailyInventory = origDailyGetOrCreate;
    DailyInventoryService.getInventoryMapForDate = origDailyGetMap;
    DailyInventoryService.reserveStockAtomic = origDailyReserve;
    SystemSetting.findOne = origSettingFindOne;
    DailyMenu.findOne = origDailyMenuFindOne;
    Address.findOne = origAddrFindOne;
    DeliveryZone.findOne = origZoneFindOne;
    Product.find = origProdFind;
    Order.prototype.save = origOrderSave;
    OfferEngineService.evaluateCartOffers = origEvalOffers;
    OfferEngineService.reserveOffersForOrder = origReserveOffers;
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ placeOrder retry regression test failed:', err);
    process.exit(1);
  });

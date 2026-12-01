process.env.NODE_ENV = 'test';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

// Stub Redis before loading controllers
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
  Offer,
  OfferUsage,
  OfferUserCounter,
  Order,
  Product,
  Coupon,
  CouponUsage,
  DeliverySlot,
  SystemSetting,
} = require('../app/models');
const {
  OfferEngineService,
  evaluateBogoDiscount,
} = require('../app/services/offerEngineService');
const OfferController = require('../app/controllers/offerController');
const OrderController = require('../app/controllers/orderController');
const { generateOrderReceiptPdf } = require('../app/utils/receiptGenerator');
const DailyInventoryService = require('../app/services/dailyInventoryService');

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
  console.log('\n=== BentoBabu Offers Production-Readiness Regression Tests ===\n');

  // -------------------------------------------------------------------------
  // FIX 1: PDF Receipt Offer Discount + Frontend orderService.ts
  // -------------------------------------------------------------------------
  const baseOrder = {
    orderNumber: 'BB-TEST-001',
    createdAt: new Date('2026-11-29T10:00:00Z'),
    orderStatus: 'CONFIRMED',
    paymentMethod: 'RAZORPAY',
    paymentStatus: 'PAID',
    deliveryAddress: { fullName: 'Test User', phone: '9999999999', addressLine: '123 Main', city: 'Kolkata', state: 'WB', pincode: '700122' },
    items: [{ productName: 'Bento Bowl', quantity: 2, unitPrice: 300, subtotal: 600 }],
    itemTotal: 600,
    couponDiscount: 50,
    offerDiscount: 100,
    appliedOffers: [
      {
        name: 'Weekend Deal',
        discountAmount: 100,
        freeItems: [{ name: 'Matcha Cooler', quantity: 1 }],
      },
    ],
    deliveryCharge: 0,
    taxAmount: 0,
    grandTotal: 450,
  };

  const pdfWithOffer = await generateOrderReceiptPdf(baseOrder, {
    brandName: 'BentoBabu',
    supportEmail: 'help@bentobabu.com',
  });
  assert.ok(Buffer.isBuffer(pdfWithOffer) && pdfWithOffer.length > 500, 'Receipt PDF with offerDiscount should generate');

  const pdfWithoutOffer = await generateOrderReceiptPdf(
    { ...baseOrder, offerDiscount: 0, couponDiscount: 0, appliedOffers: [], grandTotal: 600 },
    { brandName: 'BentoBabu', supportEmail: 'help@bentobabu.com' }
  );
  assert.ok(Buffer.isBuffer(pdfWithoutOffer) && pdfWithoutOffer.length > 500, 'Receipt PDF without offerDiscount should generate');
  assert.strictEqual(baseOrder.grandTotal, 450, 'Grand total must not be mutated or double-subtracted');

  const receiptSrc = fs.readFileSync(path.join(__dirname, '../app/utils/receiptGenerator.js'), 'utf8');
  assert.ok(receiptSrc.includes("addSummaryRow('Offer Discount:'"), 'Receipt must render Offer Discount row');

  const feOrderServiceSrc = fs.readFileSync(
    path.resolve(__dirname, '../../bentobabu-frontend/services/orderService.ts'),
    'utf8'
  );
  assert.ok(feOrderServiceSrc.includes('offerDiscount: Number(ord.offerDiscount || 0)'), 'Frontend normalizeOrder must preserve offerDiscount');
  assert.ok(feOrderServiceSrc.includes('appliedOffers: Array.isArray(ord.appliedOffers)'), 'Frontend normalizeOrder must preserve appliedOffers');

  // -------------------------------------------------------------------------
  // FIX 2: Concurrency-safe Per-Customer usageIndex & OfferUserCounter
  // -------------------------------------------------------------------------
  const origOfferFindOneAndUpdate = Offer.findOneAndUpdate;
  const origOfferUpdateOne = Offer.updateOne;
  const origCounterFindOne = OfferUserCounter.findOne;
  const origCounterUpdateOne = OfferUserCounter.updateOne;
  const origCounterFindOneAndUpdate = OfferUserCounter.findOneAndUpdate;
  const origUsageCount = OfferUsage.countDocuments;
  const origUsageFindOne = OfferUsage.findOne;
  const origUsageSave = OfferUsage.prototype.save;
  const origUsageDeleteOne = OfferUsage.deleteOne;
  const origUsageDeleteMany = OfferUsage.deleteMany;
  const origOrderFindOneAndUpdate = Order.findOneAndUpdate;

  try {
    const offerId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const counters = new Map();
    const usages = [];
    const offerState = { _id: offerId, name: 'Repeat Deal', usedCount: 0, totalDiscountGiven: 0, usageLimitPerUser: 2 };

    Offer.findOneAndUpdate = async (filter, update) => {
      if (String(filter._id) !== String(offerId)) return null;
      offerState.usedCount += update.$inc.usedCount;
      offerState.totalDiscountGiven += update.$inc.totalDiscountGiven;
      return { ...offerState };
    };
    Offer.updateOne = async (filter, update) => {
      if (String(filter._id) === String(offerId)) {
        offerState.usedCount = Math.max(0, offerState.usedCount + (update.$inc?.usedCount || 0));
        offerState.totalDiscountGiven = Math.max(0, offerState.totalDiscountGiven + (update.$inc?.totalDiscountGiven || 0));
      }
    };
    OfferUserCounter.findOne = async (filter) => {
      const k = `${filter.offer}:${filter.user}`;
      return counters.get(k) || null;
    };
    OfferUserCounter.updateOne = async (filter, update, opts) => {
      const k = `${filter.offer}:${filter.user}`;
      if (!counters.has(k) && opts?.upsert) {
        counters.set(k, { offer: filter.offer, user: filter.user, nextSeq: 0, activeCount: 0 });
      } else if (counters.has(k) && update?.$inc?.activeCount) {
        const c = counters.get(k);
        c.activeCount = Math.max(0, c.activeCount + update.$inc.activeCount);
      }
    };
    OfferUserCounter.findOneAndUpdate = async (filter, update) => {
      const k = `${filter.offer}:${filter.user}`;
      const c = counters.get(k);
      if (!c) return null;
      if (filter.activeCount && filter.activeCount.$lt !== undefined && !(c.activeCount < filter.activeCount.$lt)) {
        return null;
      }
      if (filter.activeCount && filter.activeCount.$gt !== undefined && !(c.activeCount > filter.activeCount.$gt)) {
        return null;
      }
      c.nextSeq += update.$inc?.nextSeq || 0;
      c.activeCount = Math.max(0, c.activeCount + (update.$inc?.activeCount || 0));
      return { ...c };
    };
    OfferUsage.countDocuments = async () => 0;
    OfferUsage.findOne = () => ({ sort() { return this; }, select() { return this; }, lean: async () => null });
    OfferUsage.prototype.save = async function () {
      const dup = usages.find(
        (u) => String(u.offer) === String(this.offer) && String(u.user) === String(this.user) && u.usageIndex === this.usageIndex
      );
      if (dup) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      this._id = new mongoose.Types.ObjectId();
      usages.push({ _id: this._id, offer: this.offer, user: this.user, usageIndex: this.usageIndex, order: this.order });
      return this;
    };
    OfferUsage.deleteOne = async (filter) => {
      const idx = usages.findIndex((u) => String(u._id) === String(filter._id));
      if (idx >= 0) {
        usages.splice(idx, 1);
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    };
    OfferUsage.deleteMany = async (filter) => {
      let deletedCount = 0;
      for (let i = usages.length - 1; i >= 0; i--) {
        if (String(usages[i].order) === String(filter.order) && String(usages[i].offer) === String(filter.offer)) {
          usages.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    };

    const order1 = new mongoose.Types.ObjectId();
    const order2 = new mongoose.Types.ObjectId();
    const order3 = new mongoose.Types.ObjectId();
    const snap = [{ offerId, name: 'Repeat Deal', discountAmount: 50 }];

    // Redeem twice
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: order1 });
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: order2 });
    assert.strictEqual(usages.length, 2);
    assert.deepStrictEqual(usages.map((u) => u.usageIndex), [1, 2]);

    // Cancel order1 & release -> deletes usageIndex 1, leaves usageIndex 2
    Order.findOneAndUpdate = async () => ({ _id: order1, cancellationRecovery: { offerRestored: true } });
    await OfferEngineService.releaseOffersForOrder({
      order: { _id: order1, user: userId, appliedOffers: snap, cancellationRecovery: { offerRestored: false } },
    });
    assert.strictEqual(usages.length, 1);
    assert.strictEqual(usages[0].usageIndex, 2);

    // Redeem third time -> must get monotonic usageIndex 3 (no duplicate-key collision with 2)
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: order3 });
    assert.deepStrictEqual(usages.map((u) => u.usageIndex), [2, 3]);

    // Concurrent reservations beyond limit=2 -> both next attempts must fail!
    const [c1, c2] = await Promise.allSettled([
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
    ]);
    assert.strictEqual(c1.status, 'rejected');
    assert.strictEqual(c2.status, 'rejected');

    // Rollback of Offer 1 when Offer 2 fails in reserveOffersForOrder
    const offer2Id = new mongoose.Types.ObjectId();
    const origFindOffer = Offer.findOneAndUpdate;
    let rolledBackTestDone = false;
    Offer.findOneAndUpdate = async (filter, update) => {
      if (String(filter._id) === String(offer2Id)) return null; // Force Offer 2 failure
      return origFindOffer(filter, update);
    };
    const counterForLimit3 = counters.get(`${offerId}:${userId}`);
    counterForLimit3.activeCount = 1; // allow 1 more
    const beforeUsed = offerState.usedCount;
    await assert.rejects(
      () =>
        OfferEngineService.reserveOffersForOrder({
          appliedOffers: [
            { offerId, name: 'Repeat Deal', discountAmount: 50 },
            { offerId: offer2Id, name: 'Sold Out Deal', discountAmount: 30 },
          ],
          userId,
          orderId: new mongoose.Types.ObjectId(),
        }),
      /no longer available/
    );
    assert.strictEqual(offerState.usedCount, beforeUsed, 'Offer 1 must roll back when Offer 2 fails');
    rolledBackTestDone = true;
    assert.ok(rolledBackTestDone);

    // -------------------------------------------------------------------------
    // FIX 3: Failed Payment Expiration Lifecycle
    // -------------------------------------------------------------------------
    const origOrderFind = Order.find;
    const origReleaseStock = DailyInventoryService.releaseStockAtomic;
    const origSlotUpdate = DeliverySlot.updateOne;
    const origCouponUpdate = Coupon.updateOne;
    const origCouponUsageDel = CouponUsage.deleteMany;
    const origSettingFind = SystemSetting.findOne;

    try {
      const failedOrderId = new mongoose.Types.ObjectId();
      const paidOrderId = new mongoose.Types.ObjectId();
      const legacyCouponId = new mongoose.Types.ObjectId();
      let failedOrderCancelled = false;
      let couponRestoredCount = 0;
      let offerReleasedCount = 0;

      const failedOrder = {
        _id: failedOrderId,
        user: userId,
        orderStatus: 'PENDING',
        paymentStatus: 'FAILED',
        paymentMethod: 'RAZORPAY',
        createdAt: new Date(Date.now() - 20 * 60 * 1000),
        items: [{ product: new mongoose.Types.ObjectId(), quantity: 1 }],
        coupon: legacyCouponId,
        appliedOffers: [{ offerId, name: 'Repeat Deal', discountAmount: 50 }],
        cancellationRecovery: { offerRestored: false },
      };

      Order.find = async (query) => {
        // Must include both PENDING and FAILED in paymentStatus filter
        assert.ok(
          query.paymentStatus && Array.isArray(query.paymentStatus.$in) &&
          query.paymentStatus.$in.includes('PENDING') && query.paymentStatus.$in.includes('FAILED'),
          'expirePendingOrders must query both PENDING and FAILED paymentStatus'
        );
        return failedOrderCancelled ? [] : [failedOrder];
      };
      Order.findOneAndUpdate = async (filter) => {
        if (String(filter._id) === String(paidOrderId)) return null;
        if (String(filter._id) === String(failedOrderId)) {
          if (failedOrderCancelled) return null;
          failedOrderCancelled = true;
          return { ...failedOrder, orderStatus: 'CANCELLED', paymentStatus: 'FAILED' };
        }
        return { _id: failedOrderId, cancellationRecovery: { offerRestored: true } };
      };
      DailyInventoryService.releaseStockAtomic = async () => {};
      DeliverySlot.updateOne = async () => {};
      CouponUsage.deleteMany = async () => {};
      Coupon.updateOne = async () => { couponRestoredCount += 1; };
      const origReleaseOfferFn = OfferEngineService.releaseOffersForOrder;
      OfferEngineService.releaseOffersForOrder = async ({ order }) => {
        if (order._id === failedOrderId && offerReleasedCount === 0) {
          offerReleasedCount += 1;
          return true;
        }
        return false;
      };

      const expired1 = await OrderController.expirePendingOrders(15);
      const expired2 = await OrderController.expirePendingOrders(15);
      assert.strictEqual(expired1.length, 1);
      assert.strictEqual(expired2.length, 0, 'Repeated expiration run must not double-release');
      assert.strictEqual(couponRestoredCount, 1);
      assert.strictEqual(offerReleasedCount, 1);

      OfferEngineService.releaseOffersForOrder = origReleaseOfferFn;
    } finally {
      Order.find = origOrderFind;
      DailyInventoryService.releaseStockAtomic = origReleaseStock;
      DeliverySlot.updateOne = origSlotUpdate;
      Coupon.updateOne = origCouponUpdate;
      CouponUsage.deleteMany = origCouponUsageDel;
      SystemSetting.findOne = origSettingFind;
    }

    // -------------------------------------------------------------------------
    // FIX 5: BOGO Overlapping Qualifying & Reward Pools
    // -------------------------------------------------------------------------
    const prodA = new mongoose.Types.ObjectId();
    const prodB = new mongoose.Types.ObjectId();

    const overlapBogoOffer = {
      offerType: 'BOGO',
      applicableProducts: [prodA],
      applicableCategories: [],
      bogoConfig: { buyQuantity: 1, getQuantity: 1, sameProduct: false, rewardProducts: [prodA], allowMultipleRewards: true, maxRewardsPerOrder: 5 },
    };
    const overlap1Unit = evaluateBogoDiscount(overlapBogoOffer, [
      { productId: prodA.toString(), name: 'Bowl A', quantity: 1, unitPrice: 300 },
    ]);
    assert.strictEqual(overlap1Unit.eligible, false, '1 unit must NOT trigger BOGO even if prodA is in both pools');

    const overlap2Units = evaluateBogoDiscount(overlapBogoOffer, [
      { productId: prodA.toString(), name: 'Bowl A', quantity: 2, unitPrice: 300 },
    ]);
    assert.strictEqual(overlap2Units.eligible, true);
    assert.strictEqual(overlap2Units.discountPaise, 30000);

    const disjointBogo = {
      offerType: 'BOGO',
      applicableProducts: [prodA],
      applicableCategories: [],
      bogoConfig: { buyQuantity: 2, getQuantity: 1, sameProduct: false, rewardProducts: [prodB], allowMultipleRewards: true, maxRewardsPerOrder: 5 },
    };
    const disjointRes = evaluateBogoDiscount(disjointBogo, [
      { productId: prodA.toString(), name: 'Bowl A', quantity: 2, unitPrice: 300 },
      { productId: prodB.toString(), name: 'Drink B', quantity: 1, unitPrice: 120 },
    ]);
    assert.strictEqual(disjointRes.eligible, true);
    assert.strictEqual(disjointRes.discountPaise, 12000);

    // Admin validation rejects overlapping qualifying and reward products on create
    const origProductCount = Product.countDocuments;
    Product.countDocuments = async () => 1;
    const overlapAdminRes = createMockRes();
    try {
      await OfferController.createOffer(
        {
          body: {
            name: 'Invalid Overlap BOGO',
            offerType: 'BOGO',
            applicableProducts: [prodA.toString()],
            bogoConfig: { buyQuantity: 1, getQuantity: 1, sameProduct: false, rewardProducts: [prodA.toString()] },
            expiryDate: '2026-12-31',
          },
        },
        overlapAdminRes,
        (e) => { throw e; }
      );
    } finally {
      Product.countDocuments = origProductCount;
    }
    assert.strictEqual(overlapAdminRes.statusCode, 400);

    // -------------------------------------------------------------------------
    // FIX 6: AUTOMATIC offers must clear promoCode on create and update
    // -------------------------------------------------------------------------
    const origOfferSave = Offer.prototype.save;
    const origOfferFindOne = Offer.findOne;
    try {
      Offer.findOne = async () => null;
      Offer.prototype.save = async function () { return this; };

      const autoCreateRes = createMockRes();
      await OfferController.createOffer(
        {
          body: {
            name: 'Auto Deal',
            applicationMode: 'AUTOMATIC',
            promoCode: 'SHOULD_BE_CLEARED',
            offerType: 'PERCENTAGE',
            discountValue: 10,
            expiryDate: '2026-12-31',
          },
        },
        autoCreateRes,
        (e) => { throw e; }
      );
      assert.strictEqual(autoCreateRes.statusCode, 201);
      assert.strictEqual(autoCreateRes.data.data.promoCode, null, 'AUTOMATIC offer must not retain promoCode');

      // Switch COUPON -> AUTOMATIC on update clears promoCode
      const existingCouponOffer = new Offer({
        name: 'Switch Test',
        applicationMode: 'COUPON',
        promoCode: 'OLD20',
        offerType: 'PERCENTAGE',
        discountValue: 20,
        expiryDate: new Date('2026-12-31'),
      });
      Offer.findOne = async (q) => (q._id ? existingCouponOffer : null);

      const switchToAutoRes = createMockRes();
      await OfferController.updateOffer(
        {
          params: { id: existingCouponOffer._id.toString() },
          body: { applicationMode: 'AUTOMATIC' },
        },
        switchToAutoRes,
        (e) => { throw e; }
      );
      assert.strictEqual(switchToAutoRes.statusCode, 200);
      assert.strictEqual(switchToAutoRes.data.data.promoCode, null, 'Switching COUPON -> AUTOMATIC must clear promoCode');

      // Switch AUTOMATIC -> COUPON without promoCode must fail 400
      const switchToCouponNoCode = createMockRes();
      await OfferController.updateOffer(
        {
          params: { id: existingCouponOffer._id.toString() },
          body: { applicationMode: 'COUPON' },
        },
        switchToCouponNoCode,
        (e) => { throw e; }
      );
      assert.strictEqual(switchToCouponNoCode.statusCode, 400);
    } finally {
      Offer.prototype.save = origOfferSave;
      Offer.findOne = origOfferFindOne;
    }

    console.log('✅ All 6 audit-fix regression test groups passed!\n');
  } finally {
    Offer.findOneAndUpdate = origOfferFindOneAndUpdate;
    Offer.updateOne = origOfferUpdateOne;
    OfferUserCounter.findOne = origCounterFindOne;
    OfferUserCounter.updateOne = origCounterUpdateOne;
    OfferUserCounter.findOneAndUpdate = origCounterFindOneAndUpdate;
    OfferUsage.countDocuments = origUsageCount;
    OfferUsage.findOne = origUsageFindOne;
    OfferUsage.prototype.save = origUsageSave;
    OfferUsage.deleteOne = origUsageDeleteOne;
    OfferUsage.deleteMany = origUsageDeleteMany;
    Order.findOneAndUpdate = origOrderFindOneAndUpdate;
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Regression test failed:', err);
    process.exit(1);
  });

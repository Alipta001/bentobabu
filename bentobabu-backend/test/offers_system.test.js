process.env.NODE_ENV = 'test';

const assert = require('assert');
const mongoose = require('mongoose');

// Stub Redis before loading controllers so offline tests never hang on Redis reconnect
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

const { Offer, OfferUsage, OfferUserCounter, Order, Product, Coupon } = require('../app/models');
const {
  OfferEngineService,
  calculateSingleOfferDiscount,
  evaluateBogoDiscount,
  canOffersStack,
} = require('../app/services/offerEngineService');
const OfferController = require('../app/controllers/offerController');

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
  console.log('\n=== BentoBabu Offers & Promotions Backend Test Suite ===\n');

  const now = new Date('2026-11-29T12:00:00Z');
  const past = new Date('2026-11-01T00:00:00Z');
  const future = new Date('2026-12-31T23:59:59Z');
  const prodA = new mongoose.Types.ObjectId();
  const prodB = new mongoose.Types.ObjectId();
  const catBowls = new mongoose.Types.ObjectId();
  const catDrinks = new mongoose.Types.ObjectId();

  const cartItems = [
    { productId: prodA.toString(), name: 'Teriyaki Bowl', quantity: 2, unitPrice: 300, category: catBowls, categories: [catBowls] },
    { productId: prodB.toString(), name: 'Matcha Cooler', quantity: 1, unitPrice: 200, category: catDrinks, categories: [catDrinks] },
  ];
  const itemTotalPaise = 80000; // ₹800

  // 1. Percentage discount + Maximum discount cap
  const pctOffer = {
    _id: new mongoose.Types.ObjectId(),
    name: '20% Off Cap 120',
    offerType: 'PERCENTAGE',
    applicationMode: 'AUTOMATIC',
    discountValueType: 'PERCENTAGE',
    discountValue: 20,
    minimumOrderAmount: 0,
    maximumDiscount: 120,
    applicableProducts: [],
    applicableCategories: [],
    startDate: past,
    expiryDate: future,
    usageLimit: null,
    usageLimitPerUser: 5,
    usedCount: 0,
    isActive: true,
    isDeleted: false,
  };
  const pctRes = calculateSingleOfferDiscount({
    offer: pctOffer,
    items: cartItems,
    itemTotalPaise,
    hasPriorOrders: false,
    userUsageCount: 0,
    now,
  });
  assert.strictEqual(pctRes.eligible, true);
  assert.strictEqual(pctRes.discountPaise, 12000, '20% of 800 = 160, capped at 120');

  // 2. Flat discount & negative discount prevention (discount cannot exceed subtotal)
  const flatOffer = {
    ...pctOffer,
    _id: new mongoose.Types.ObjectId(),
    name: 'Flat 1000 Off',
    offerType: 'FLAT',
    discountValueType: 'FLAT',
    discountValue: 1000,
    maximumDiscount: null,
  };
  const flatRes = calculateSingleOfferDiscount({
    offer: flatOffer,
    items: cartItems,
    itemTotalPaise,
    hasPriorOrders: false,
    userUsageCount: 0,
    now,
  });
  assert.strictEqual(flatRes.eligible, true);
  assert.strictEqual(flatRes.discountPaise, 80000, 'Flat discount clamped to itemTotalPaise (no negative total)');

  // 3. BOGO (Buy 1 Get 1 same product)
  const bogo11 = {
    ...pctOffer,
    _id: new mongoose.Types.ObjectId(),
    name: 'BOGO Bowl',
    offerType: 'BOGO',
    applicableProducts: [prodA],
    bogoConfig: { buyQuantity: 1, getQuantity: 1, sameProduct: true, allowMultipleRewards: true, maxRewardsPerOrder: 5 },
  };
  const bogoRes = evaluateBogoDiscount(bogo11, cartItems);
  assert.strictEqual(bogoRes.eligible, true);
  assert.strictEqual(bogoRes.discountPaise, 30000, '1 free Teriyaki Bowl = ₹300');
  assert.strictEqual(bogoRes.freeItems[0].quantity, 1);

  // 4. Buy 2 Get 1 (same product with 3 units, and ineligible with 2 units)
  const bogo21 = {
    ...bogo11,
    bogoConfig: { buyQuantity: 2, getQuantity: 1, sameProduct: true, allowMultipleRewards: true, maxRewardsPerOrder: 5 },
  };
  const bogo21Fail = evaluateBogoDiscount(bogo21, cartItems); // only 2 units of prodA
  assert.strictEqual(bogo21Fail.eligible, false);
  const bogo21Pass = evaluateBogoDiscount(bogo21, [
    { productId: prodA.toString(), name: 'Teriyaki Bowl', quantity: 3, unitPrice: 300, category: catBowls },
  ]);
  assert.strictEqual(bogo21Pass.eligible, true);
  assert.strictEqual(bogo21Pass.discountPaise, 30000);

  // 5 & 6. Product-specific & Category-specific eligibility
  const catOffer = {
    ...pctOffer,
    _id: new mongoose.Types.ObjectId(),
    offerType: 'PERCENTAGE',
    discountValue: 10,
    maximumDiscount: null,
    applicableCategories: [catDrinks],
  };
  const catRes = calculateSingleOfferDiscount({
    offer: catOffer,
    items: cartItems,
    itemTotalPaise,
    hasPriorOrders: false,
    userUsageCount: 0,
    now,
  });
  assert.strictEqual(catRes.discountPaise, 2000, '10% only on Matcha Cooler (₹200) = ₹20');

  // 7. Minimum order requirement
  const minOffer = { ...pctOffer, minimumOrderAmount: 1000 };
  const minRes = calculateSingleOfferDiscount({
    offer: minOffer,
    items: cartItems,
    itemTotalPaise,
    hasPriorOrders: false,
    userUsageCount: 0,
    now,
  });
  assert.strictEqual(minRes.eligible, false);

  // 11, 12, 13. Expired, Scheduled, Inactive offers
  assert.strictEqual(
    calculateSingleOfferDiscount({ offer: { ...pctOffer, expiryDate: past }, items: cartItems, itemTotalPaise, hasPriorOrders: false, userUsageCount: 0, now }).eligible,
    false
  );
  assert.strictEqual(
    calculateSingleOfferDiscount({ offer: { ...pctOffer, startDate: future }, items: cartItems, itemTotalPaise, hasPriorOrders: false, userUsageCount: 0, now }).eligible,
    false
  );
  assert.strictEqual(
    calculateSingleOfferDiscount({ offer: { ...pctOffer, isActive: false }, items: cartItems, itemTotalPaise, hasPriorOrders: false, userUsageCount: 0, now }).eligible,
    false
  );

  // 14, 15, 16. Total usage limit, Per-customer limit, First-order restriction
  assert.strictEqual(
    calculateSingleOfferDiscount({ offer: { ...pctOffer, usageLimit: 5, usedCount: 5 }, items: cartItems, itemTotalPaise, hasPriorOrders: false, userUsageCount: 0, now }).eligible,
    false
  );
  assert.strictEqual(
    calculateSingleOfferDiscount({ offer: { ...pctOffer, usageLimitPerUser: 1 }, items: cartItems, itemTotalPaise, hasPriorOrders: false, userUsageCount: 1, now }).eligible,
    false
  );
  assert.strictEqual(
    calculateSingleOfferDiscount({ offer: { ...pctOffer, isFirstOrderOnly: true }, items: cartItems, itemTotalPaise, hasPriorOrders: true, userUsageCount: 0, now }).eligible,
    false
  );

  // 17. Stacking rules
  const nonStackable = { ...pctOffer, isStackable: false, applicationMode: 'AUTOMATIC' };
  const stackableAuto = { ...pctOffer, isStackable: true, canCombineWithAutomatic: true, canCombineWithCoupon: true, applicationMode: 'AUTOMATIC' };
  const stackableCoupon = { ...pctOffer, isStackable: true, canCombineWithAutomatic: true, canCombineWithCoupon: false, applicationMode: 'COUPON' };
  assert.strictEqual(canOffersStack([nonStackable], stackableAuto), false);
  assert.strictEqual(canOffersStack([stackableCoupon], stackableAuto), true);

  // 9, 10, 18, 19, 20, 21, 22, 23, 25: End-to-end mocked OfferEngineService & OfferController checks
  const origOfferFind = Offer.find;
  const origOfferFindOne = Offer.findOne;
  const origOfferFindOneAndUpdate = Offer.findOneAndUpdate;
  const origOfferUpdateOne = Offer.updateOne;
  const origUsageAgg = OfferUsage.aggregate;
  const origUsageCount = OfferUsage.countDocuments;
  const origUsageSave = OfferUsage.prototype.save;
  const origUsageDeleteMany = OfferUsage.deleteMany;
  const origCounterFindOne = OfferUserCounter.findOne;
  const origCounterUpdateOne = OfferUserCounter.updateOne;
  const origCounterFindOneAndUpdate = OfferUserCounter.findOneAndUpdate;
  const origOrderCount = Order.countDocuments;
  const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
  const origProdFind = Product.find;
  const origCouponFindOne = Coupon.findOne;

  try {
    const couponOfferDoc = {
      ...pctOffer,
      _id: new mongoose.Types.ObjectId(),
      name: 'Welcome 25',
      applicationMode: 'COUPON',
      promoCode: 'WELCOME25',
      discountValue: 25,
      maximumDiscount: 200,
      usageLimit: 1,
      usageLimitPerUser: 1,
      usedCount: 0,
      priority: 50,
    };

    Offer.find = () => ({
      sort() { return this; },
      lean() { return Promise.resolve([pctOffer]); },
      session() { return this; },
      then(res, rej) { return Promise.resolve([pctOffer]).then(res, rej); },
    });
    Offer.findOne = async (q) => (q.promoCode === 'WELCOME25' ? couponOfferDoc : null);
    Order.countDocuments = async () => 0;
    OfferUsage.aggregate = async () => [];
    Coupon.findOne = async () => null;

    // Case-insensitive coupon code evaluation + manipulated frontend price protection
    Product.find = () => ({
      lean: async () => [
        { _id: prodA, name: 'Teriyaki Bowl', price: 300, category: catBowls, categories: [catBowls], isActive: true },
      ],
    });
    const evalRes = createMockRes();
    await OfferController.evaluateOffers(
      {
        body: {
          items: [{ productId: prodA.toString(), quantity: 2, unitPrice: 1 /* manipulated! */ }],
          promoCode: 'welcome25',
        },
        user: { id: new mongoose.Types.ObjectId().toString() },
      },
      evalRes,
      (e) => { throw e; }
    );
    assert.strictEqual(evalRes.statusCode, 200);
    assert.strictEqual(evalRes.data.data.itemTotal, 600, 'Backend must ignore manipulated frontend unitPrice');
    assert.strictEqual(evalRes.data.data.offerDiscount, 150, '25% of authoritative ₹600 = ₹150');

    // Invalid product IDs rejected cleanly
    const badProdRes = createMockRes();
    await OfferController.evaluateOffers(
      { body: { items: [{ productId: 'not-an-id', quantity: 1 }] } },
      badProdRes,
      (e) => { throw e; }
    );
    assert.strictEqual(badProdRes.statusCode, 400);

    // Concurrent reservation test: only 1 of 2 concurrent requests succeeds when usageLimit = 1
    let atomicUsedCount = 0;
    Offer.findOneAndUpdate = async (filter) => {
      if (atomicUsedCount >= 1) return null;
      atomicUsedCount += 1;
      return { ...couponOfferDoc, usedCount: atomicUsedCount };
    };
    OfferUsage.countDocuments = async () => 0;
    OfferUsage.prototype.save = async function () { return this; };
    let seq = 0;
    OfferUserCounter.findOne = async () => ({ nextSeq: seq, activeCount: seq });
    OfferUserCounter.updateOne = async () => {};
    OfferUserCounter.findOneAndUpdate = async () => {
      seq += 1;
      return { nextSeq: seq, activeCount: seq };
    };

    const uid = new mongoose.Types.ObjectId();
    const oid1 = new mongoose.Types.ObjectId();
    const oid2 = new mongoose.Types.ObjectId();
    const snap = [{ offerId: couponOfferDoc._id, name: couponOfferDoc.name, discountAmount: 150, promoCode: 'WELCOME25' }];

    const [r1, r2] = await Promise.allSettled([
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId: uid, orderId: oid1 }),
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId: uid, orderId: oid2 }),
    ]);
    const fulfilledCount = [r1, r2].filter((r) => r.status === 'fulfilled').length;
    assert.strictEqual(fulfilledCount, 1, 'Only 1 concurrent reservation may succeed for usageLimit=1');

    // Failed payment & duplicate webhook idempotent release
    let offerRestoredFlag = false;
    let decrementedCalls = 0;
    Order.findOneAndUpdate = async () => {
      if (offerRestoredFlag) return null;
      offerRestoredFlag = true;
      return { _id: oid1, cancellationRecovery: { offerRestored: true } };
    };
    Offer.updateOne = async () => { decrementedCalls += 1; };
    OfferUsage.deleteMany = async () => {};

    const mockOrder = { _id: oid1, appliedOffers: snap, cancellationRecovery: { offerRestored: false } };
    const rel1 = await OfferEngineService.releaseOffersForOrder({ order: mockOrder });
    const rel2 = await OfferEngineService.releaseOffersForOrder({ order: mockOrder });
    assert.strictEqual(rel1, true);
    assert.strictEqual(rel2, false, 'Duplicate payment failure / webhook must be idempotent');
    assert.strictEqual(decrementedCalls, 1, 'Offer usedCount must only be decremented once');

    // Admin validation: invalid date & missing promoCode for COUPON mode
    const adminBadDate = createMockRes();
    await OfferController.createOffer(
      { body: { name: 'Bad Date', startDate: '2026-12-10', expiryDate: '2026-12-01' } },
      adminBadDate,
      (e) => { throw e; }
    );
    assert.strictEqual(adminBadDate.statusCode, 400);

    const adminMissingCode = createMockRes();
    await OfferController.createOffer(
      { body: { name: 'No Code', applicationMode: 'COUPON', expiryDate: '2026-12-31' } },
      adminMissingCode,
      (e) => { throw e; }
    );
    assert.strictEqual(adminMissingCode.statusCode, 400);

    console.log('✅ All Offers & Promotions backend tests passed!\n');
  } finally {
    Offer.find = origOfferFind;
    Offer.findOne = origOfferFindOne;
    Offer.findOneAndUpdate = origOfferFindOneAndUpdate;
    Offer.updateOne = origOfferUpdateOne;
    OfferUsage.aggregate = origUsageAgg;
    OfferUsage.countDocuments = origUsageCount;
    OfferUsage.prototype.save = origUsageSave;
    OfferUsage.deleteMany = origUsageDeleteMany;
    OfferUserCounter.findOne = origCounterFindOne;
    OfferUserCounter.updateOne = origCounterUpdateOne;
    OfferUserCounter.findOneAndUpdate = origCounterFindOneAndUpdate;
    Order.countDocuments = origOrderCount;
    Order.findOneAndUpdate = origOrderFindOneAndUpdate;
    Product.find = origProdFind;
    Coupon.findOne = origCouponFindOne;
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Offers backend test failed:', err);
    process.exit(1);
  });

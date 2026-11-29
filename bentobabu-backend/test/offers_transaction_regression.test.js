process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const { User, Product, Category, Offer, OfferUsage } = require('../app/models');
const { OfferEngineService } = require('../app/services/offerEngineService');

async function runTests() {
  console.log('\n=== Stage 1: Offers Transaction Regression Tests ===');
  await connectDB();

  const ts = Date.now();
  let user = null;
  let category = null;
  let product = null;
  let offer = null;

  try {
    user = await User.create({
      name: `Offer Tx User ${ts}`,
      email: `offer_tx_${ts}@example.com`,
      phone: `98${String(ts).slice(-8)}`,
      password: 'TestPassword@123',
      role: 'customer',
      isVerified: true,
    });

    category = await Category.create({
      name: `Offer Tx Cat ${ts}`,
      slug: `offer-tx-cat-${ts}`,
      isActive: true,
    });

    product = await Product.create({
      name: `Offer Tx Bento ${ts}`,
      slug: `offer-tx-bento-${ts}`,
      description: 'Transaction offer regression item',
      price: 200,
      category: category._id,
      categories: [category._id],
      isActive: true,
      isAvailable: true,
      stockQuantity: 10,
    });

    const items = [
      {
        productId: product._id.toString(),
        name: product.name,
        quantity: 2,
        unitPrice: 200,
        category: category._id,
        categories: [category._id],
      },
    ];

    // 1. Transactional evaluation with zero active candidate offers (session != null, candidateIds = [])
    // Ensure no active automatic offers match by temporarily using a far-future date or mocking empty Offer.find
    const origFind = Offer.find;
    Offer.find = function emptyAutoFind() {
      const q = {
        sort() {
          return q;
        },
        session(sess) {
          assert.ok(sess, 'Offer.find must receive session when transactional');
          return q;
        },
        then(resolve, reject) {
          return Promise.resolve([]).then(resolve, reject);
        },
      };
      return q;
    };

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const res = await OfferEngineService.evaluateCartOffers({
          items,
          itemTotalPaise: 40000,
          userId: user._id.toString(),
          promoCode: null,
          session,
        });
        assert.strictEqual(res.totalOfferDiscountPaise, 0);
        assert.strictEqual(res.appliedOffers.length, 0);
        assert.strictEqual(res.matchedOfferCoupon, false);
      });
    } finally {
      Offer.find = origFind;
      await session.endSession();
    }
    console.log('PASS 1: Transactional evaluateCartOffers with zero active offers succeeds with session.');

    // 2. Non-transactional evaluation with zero offers
    Offer.find = function emptyNonTxFind() {
      const q = {
        sort() {
          return q;
        },
        then(resolve, reject) {
          return Promise.resolve([]).then(resolve, reject);
        },
      };
      return q;
    };
    try {
      const res = await OfferEngineService.evaluateCartOffers({
        items,
        itemTotalPaise: 40000,
        userId: user._id.toString(),
        promoCode: null,
        session: null,
      });
      assert.strictEqual(res.totalOfferDiscountPaise, 0);
      assert.strictEqual(res.appliedOffers.length, 0);
    } finally {
      Offer.find = origFind;
    }
    console.log('PASS 2: Non-transactional evaluateCartOffers with zero active offers succeeds.');

    // 3 & 4. Transactional and non-transactional evaluation with a candidate promo offer + session verification
    offer = await Offer.create({
      name: `Tx Promo ${ts}`,
      offerType: 'PERCENTAGE',
      applicationMode: 'COUPON',
      promoCode: `TXPROMO${String(ts).slice(-4)}`,
      discountValue: 10,
      minimumOrderAmount: 100,
      startDate: new Date(Date.now() - 60000),
      expiryDate: new Date(Date.now() + 3600000),
      isActive: true,
      isDeleted: false,
      usageLimitPerUser: 2,
    });

    // Spy on OfferUsage.aggregate.session to verify session is attached when candidateIds > 0
    const origAggregate = OfferUsage.aggregate;
    let aggregateSessionAttached = false;
    OfferUsage.aggregate = function spiedAggregate(...args) {
      const agg = origAggregate.apply(this, args);
      const origSess = agg.session.bind(agg);
      agg.session = function spiedSession(s) {
        if (s) aggregateSessionAttached = true;
        return origSess(s);
      };
      return agg;
    };

    const session2 = await mongoose.startSession();
    try {
      await session2.withTransaction(async () => {
        const res = await OfferEngineService.evaluateCartOffers({
          items,
          itemTotalPaise: 40000,
          userId: user._id.toString(),
          promoCode: offer.promoCode,
          session: session2,
        });
        assert.strictEqual(res.totalOfferDiscountPaise, 4000, '10% of 40000 paise = 4000 paise');
        assert.ok(res.matchedOfferCoupon, 'Promo offer must match');
        assert.strictEqual(aggregateSessionAttached, true, 'OfferUsage.aggregate must attach session');
      });
    } finally {
      OfferUsage.aggregate = origAggregate;
      await session2.endSession();
    }
    console.log('PASS 3: Transactional evaluateCartOffers with candidate offers attaches session to OfferUsage.aggregate.');

    const nonTxRes = await OfferEngineService.evaluateCartOffers({
      items,
      itemTotalPaise: 40000,
      userId: user._id.toString(),
      promoCode: offer.promoCode,
      session: null,
    });
    assert.strictEqual(nonTxRes.totalOfferDiscountPaise, 4000);
    console.log('PASS 4: Non-transactional evaluateCartOffers with candidate offers matches transactional calculation.');
    console.log('ALL STAGE 1 OFFERS TRANSACTION REGRESSION TESTS PASSED');
  } finally {
    if (offer) await Offer.deleteOne({ _id: offer._id });
    if (product) await Product.deleteOne({ _id: product._id });
    if (category) await Category.deleteOne({ _id: category._id });
    if (user) await User.deleteOne({ _id: user._id });
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('STAGE 1 TEST FAILURE:', err);
  process.exit(1);
});

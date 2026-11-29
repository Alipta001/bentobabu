const path = require('path');
const assert = require('assert');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const mongoose = require('mongoose');
const {
  User,
  Category,
  Product,
  Address,
  DeliveryZone,
  Cart,
  Offer,
  OfferUsage,
  OfferUserCounter,
  Order,
} = require('../app/models');
const {
  OfferEngineService,
  isOfferUserCounterDuplicateKey,
} = require('../app/services/offerEngineService');
const OrderController = require('../app/controllers/orderController');
const { generateOrderReceiptPdf } = require('../app/utils/receiptGenerator');

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.data = payload; return this; },
  };
}

async function assertInvariants(offerId, label) {
  const offer = await Offer.findById(offerId).lean();
  const activeUsages = await OfferUsage.find({ offer: offerId }).lean();
  const counters = await OfferUserCounter.find({ offer: offerId }).lean();
  const sumActive = counters.reduce((s, c) => s + (c.activeCount || 0), 0);

  assert.ok(offer.usedCount >= 0, `[${label}] Offer.usedCount negative: ${offer.usedCount}`);
  assert.ok(counters.every((c) => c.activeCount >= 0), `[${label}] negative activeCount`);
  assert.strictEqual(
    offer.usedCount,
    activeUsages.length,
    `[${label}] Offer.usedCount (${offer.usedCount}) !== active OfferUsage (${activeUsages.length})`
  );
  assert.strictEqual(
    sumActive,
    activeUsages.length,
    `[${label}] sum(OfferUserCounter.activeCount) (${sumActive}) !== active OfferUsage (${activeUsages.length})`
  );
  if (offer.usageLimit !== null && offer.usageLimit !== undefined) {
    assert.ok(offer.usedCount <= offer.usageLimit, `[${label}] Global limit exceeded`);
  }
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  const dbName = mongoose.connection.name;
  const topo = mongoose.connection.client?.topology?.description?.type;
  console.log(`Connected to DB: ${dbName}, Topology: ${topo}`);
  assert.strictEqual(dbName, 'bentobabu_testing', 'Refusing to run outside bentobabu_testing!');
  assert.strictEqual(topo, 'ReplicaSetWithPrimary', 'Expected ReplicaSetWithPrimary');

  await Promise.all([Offer.createIndexes(), OfferUsage.createIndexes(), OfferUserCounter.createIndexes()]);

  const createdIds = { offers: [], users: [], orders: [], products: [], categories: [], addresses: [], zones: [] };
  const suffix = Date.now().toString(36);

  try {
    const user1 = await User.create({
      name: `Staging Audit User1 ${suffix}`,
      email: `audit1_${suffix}@example.com`,
      phone: `999${String(Date.now()).slice(-7)}`,
      role: 'CUSTOMER',
      isVerified: true,
    });
    const user2 = await User.create({
      name: `Staging Audit User2 ${suffix}`,
      email: `audit2_${suffix}@example.com`,
      phone: `998${String(Date.now()).slice(-7)}`,
      role: 'CUSTOMER',
      isVerified: true,
    });
    const user3 = await User.create({
      name: `Staging Audit User3 ${suffix}`,
      email: `audit3_${suffix}@example.com`,
      phone: `997${String(Date.now()).slice(-7)}`,
      role: 'CUSTOMER',
      isVerified: true,
    });
    createdIds.users.push(user1._id, user2._id, user3._id);

    // Scenario 1 & 2: Concurrent first-time init & per-user limit=2 (standalone non-session)
    const offer1 = await Offer.create({
      name: `Staging PerUser Offer ${suffix}`,
      offerType: 'FLAT',
      applicationMode: 'AUTOMATIC',
      discountValueType: 'FLAT',
      discountValue: 50,
      usageLimit: 10,
      usageLimitPerUser: 2,
      startDate: new Date(Date.now() - 60000),
      expiryDate: new Date(Date.now() + 86400000),
      isActive: true,
    });
    createdIds.offers.push(offer1._id);
    const snap1 = [{ offerId: offer1._id, name: offer1.name, discountAmount: 50 }];

    const s1Results = await Promise.allSettled([1, 2, 3, 4].map(() => {
      const oid = new mongoose.Types.ObjectId();
      createdIds.orders.push(oid);
      return OfferEngineService.reserveOffersForOrder({ appliedOffers: snap1, userId: user1._id, orderId: oid });
    }));
    assert.strictEqual(s1Results.filter((r) => r.status === 'fulfilled').length, 2, 'Scenario 1: exactly 2 should succeed');
    assert.ok(s1Results.filter((r) => r.status === 'rejected').every((r) => /usage limit/.test(r.reason.message)));
    await assertInvariants(offer1._id, 'Scenario 1 & 2');
    console.log('✅ Scenario 1 & 2 passed (Concurrent first-time init & per-user limit)');

    // Scenario 3: Concurrent global offer limit=2 across 3 distinct users
    const offerGlobal = await Offer.create({
      name: `Staging Global Offer ${suffix}`,
      offerType: 'FLAT',
      applicationMode: 'AUTOMATIC',
      discountValueType: 'FLAT',
      discountValue: 40,
      usageLimit: 2,
      usageLimitPerUser: 5,
      startDate: new Date(Date.now() - 60000),
      expiryDate: new Date(Date.now() + 86400000),
      isActive: true,
    });
    createdIds.offers.push(offerGlobal._id);
    const snapGlobal = [{ offerId: offerGlobal._id, name: offerGlobal.name, discountAmount: 40 }];

    const s3Results = await Promise.allSettled([user1, user2, user3, user1].map((u) => {
      const oid = new mongoose.Types.ObjectId();
      createdIds.orders.push(oid);
      return OfferEngineService.reserveOffersForOrder({ appliedOffers: snapGlobal, userId: u._id, orderId: oid });
    }));
    assert.strictEqual(s3Results.filter((r) => r.status === 'fulfilled').length, 2, 'Scenario 3: global limit=2');
    await assertInvariants(offerGlobal._id, 'Scenario 3');
    console.log('✅ Scenario 3 passed (Concurrent global limit)');

    // Scenario 4: Real MongoDB Replica Set Transactions matching OrderController.placeOrder retry policy
    const offerTx = await Offer.create({
      name: `Staging Tx Offer ${suffix}`,
      offerType: 'FLAT',
      applicationMode: 'AUTOMATIC',
      discountValueType: 'FLAT',
      discountValue: 30,
      usageLimit: 10,
      usageLimitPerUser: 2,
      startDate: new Date(Date.now() - 60000),
      expiryDate: new Date(Date.now() + 86400000),
      isActive: true,
    });
    createdIds.offers.push(offerTx._id);
    const snapTx = [{ offerId: offerTx._id, name: offerTx.name, offerType: 'FLAT', discountAmount: 30 }];

    const runTxAttempt = async (uId, workerLabel) => {
      const maxRetries = 10;
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const session = await mongoose.startSession();
        session.startTransaction();
        try {
          const oid = new mongoose.Types.ObjectId();
          await OfferEngineService.reserveOffersForOrder({ appliedOffers: snapTx, userId: uId, orderId: oid, session });
          await session.commitTransaction();
          session.endSession();
          return { ok: true, oid };
        } catch (err) {
          await session.abortTransaction().catch(() => {});
          session.endSession();
          const isUnknownCommit =
            err.hasErrorLabel?.('UnknownTransactionCommitResult') ||
            (Array.isArray(err.errorLabels) && err.errorLabels.includes('UnknownTransactionCommitResult'));
          const retryable =
            isUnknownCommit ||
            isOfferUserCounterDuplicateKey(err) ||
            err.hasErrorLabel?.('TransientTransactionError') ||
            (Array.isArray(err.errorLabels) && err.errorLabels.includes('TransientTransactionError')) ||
            err.message?.includes('Write conflict') ||
            err.message?.includes('WriteConflict') ||
            err.message?.includes('LockTimeout') ||
            err.message?.includes('NoSuchTransaction') ||
            err.code === 112 ||
            err.code === 251;
          console.log(
            `[Scenario 4 ${workerLabel}] attempt=${attempt} code=${err.code ?? 'none'} labels=${JSON.stringify(err.errorLabels || [])} retryable=${retryable}`
          );
          if (retryable && attempt < maxRetries) {
            await new Promise((r) =>
              setTimeout(r, Math.min(500, 30 * Math.pow(1.5, attempt) + Math.floor(Math.random() * 50)))
            );
            continue;
          }
          throw err;
        }
      }
    };

    const txResults = await Promise.allSettled([
      runTxAttempt(user2._id, 'w1'),
      runTxAttempt(user2._id, 'w2'),
      runTxAttempt(user2._id, 'w3'),
    ]);
    assert.strictEqual(txResults.filter((r) => r.status === 'fulfilled').length, 2, 'Scenario 4: 2 tx should succeed for limit=2');
    assert.strictEqual(txResults.filter((r) => r.status === 'rejected').length, 1, 'Scenario 4: 1 tx should hit usage limit');
    await assertInvariants(offerTx._id, 'Scenario 4');
    console.log('✅ Scenario 4 passed (Real MongoDB transactions + production retry policy)');

    // Scenario 5: Payment failure + expiration release
    const expOrder = await Order.create({
      orderNumber: `BB-EXP-${suffix}`,
      user: user3._id,
      items: [{ product: new mongoose.Types.ObjectId(), productName: 'Test Bowl', quantity: 1, unitPrice: 300, subtotal: 300 }],
      deliveryAddress: { fullName: 'T', phone: '9999999999', addressLine: 'A', city: 'C', state: 'S', pincode: '700122', addressType: 'HOME' },
      deliveryZone: new mongoose.Types.ObjectId(),
      itemTotal: 300,
      offerDiscount: 30,
      appliedOffers: snapTx,
      deliveryCharge: 0,
      taxAmount: 0,
      grandTotal: 270,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'FAILED',
      orderStatus: 'PENDING',
    });
    createdIds.orders.push(expOrder._id);
    const backdatedAt = new Date(Date.now() - 25 * 60 * 1000);
    await Order.collection.updateOne(
      { _id: expOrder._id },
      { $set: { createdAt: backdatedAt } }
    );
    const reloadedExpOrder = await Order.findById(expOrder._id).lean();
    assert.ok(
      reloadedExpOrder && Date.now() - new Date(reloadedExpOrder.createdAt).getTime() >= 25 * 60 * 1000,
      'Scenario 5 setup: expOrder.createdAt must be at least 25 minutes old'
    );
    assert.strictEqual(reloadedExpOrder.orderStatus, 'PENDING', 'Scenario 5 setup: orderStatus must remain PENDING');
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snapTx, userId: user3._id, orderId: expOrder._id });
    await assertInvariants(offerTx._id, 'Scenario 5 pre-expire');

    await OrderController.expirePendingOrders(15);
    await OrderController.expirePendingOrders(15); // Scenario 8 idempotency
    const expAfter = await Order.findById(expOrder._id).lean();
    assert.strictEqual(expAfter.orderStatus, 'CANCELLED');
    assert.strictEqual(expAfter.cancellationRecovery.offerRestored, true);
    await assertInvariants(offerTx._id, 'Scenario 5 post-expire');
    console.log('✅ Scenario 5 & 8 passed (Failed payment expiration + idempotent release)');

    // Scenario 6 & 7: Cancellation followed by re-reservation -> monotonic nextSeq
    const oidKeep = new mongoose.Types.ObjectId();
    const oidRe = new mongoose.Types.ObjectId();
    const orderCancelDoc = await Order.create({
      orderNumber: `BB-CAN-${suffix}`,
      user: user3._id,
      items: [{ product: new mongoose.Types.ObjectId(), productName: 'Test Bowl', quantity: 1, unitPrice: 300, subtotal: 300 }],
      deliveryAddress: { fullName: 'T', phone: '9999999999', addressLine: 'A', city: 'C', state: 'S', pincode: '700122', addressType: 'HOME' },
      deliveryZone: new mongoose.Types.ObjectId(),
      itemTotal: 300,
      offerDiscount: 30,
      appliedOffers: snapTx,
      deliveryCharge: 0,
      taxAmount: 0,
      grandTotal: 270,
      paymentMethod: 'COD',
      paymentStatus: 'COD_PENDING',
      orderStatus: 'CONFIRMED',
    });
    createdIds.orders.push(orderCancelDoc._id, oidKeep, oidRe);

    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snapTx, userId: user3._id, orderId: orderCancelDoc._id });
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snapTx, userId: user3._id, orderId: oidKeep });
    await OfferEngineService.releaseOffersForOrder({ order: orderCancelDoc });
    await OfferEngineService.releaseOffersForOrder({ order: orderCancelDoc }); // repeated release
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snapTx, userId: user3._id, orderId: oidRe });

    const u3Counter = await OfferUserCounter.findOne({ offer: offerTx._id, user: user3._id }).lean();
    const u3Usages = await OfferUsage.find({ offer: offerTx._id, user: user3._id }).sort({ usageIndex: 1 }).lean();
    assert.strictEqual(u3Counter.activeCount, 2);
    assert.strictEqual(u3Counter.nextSeq, 4, 'nextSeq must be monotonic across expOrder(1), cancel(2), keep(3), re(4)');
    assert.deepStrictEqual(u3Usages.map((u) => u.usageIndex), [3, 4]);
    await assertInvariants(offerTx._id, 'Scenario 6 & 7');
    console.log('✅ Scenario 6 & 7 passed (Cancellation, restoration, monotonic nextSeq)');

    // Scenario 9: Unexpected E11000 is NOT classified as retryable
    assert.strictEqual(
      isOfferUserCounterDuplicateKey(
        Object.assign(new Error('E11000 duplicate key index: orderNumber_1'), { code: 11000, keyPattern: { orderNumber: 1 } })
      ),
      false
    );
    console.log('✅ Scenario 9 passed (Unexpected E11000 is not swallowed/retried)');

    // Scenario 10: Full staging checkout (previewOrder -> placeOrder -> snapshot integrity -> PDF receipt)
    const cat = await Category.create({ name: `Audit Cat ${suffix}`, slug: `audit-cat-${suffix}`, isActive: true });
    const prod = await Product.create({
      name: `Audit Bento ${suffix}`,
      slug: `audit-bento-${suffix}`,
      description: 'Staging test bento',
      category: cat._id,
      categories: [cat._id],
      price: 300,
      stockQuantity: 20,
      isAvailable: true,
      isActive: true,
    });
    const addr = await Address.create({
      user: user1._id,
      fullName: 'Staging Tester',
      phone: '9999999999',
      addressLine: '42 Park St',
      city: 'Kolkata',
      state: 'WB',
      pincode: '700199',
      addressType: 'HOME',
    });
    const zone = await DeliveryZone.create({
      name: `Audit Zone ${suffix}`,
      pincodes: ['700199'],
      deliveryCharge: 0,
      minimumOrderAmount: 0,
      isActive: true,
    });
    createdIds.categories.push(cat._id);
    createdIds.products.push(prod._id);
    createdIds.addresses.push(addr._id);
    createdIds.zones.push(zone._id);

    const e2eOffer = await Offer.create({
      name: `Staging E2E 20% ${suffix}`,
      offerType: 'PERCENTAGE',
      applicationMode: 'AUTOMATIC',
      discountValueType: 'PERCENTAGE',
      discountValue: 20,
      maximumDiscount: 150,
      applicableProducts: [prod._id],
      usageLimit: 10,
      usageLimitPerUser: 2,
      startDate: new Date(Date.now() - 60000),
      expiryDate: new Date(Date.now() + 86400000),
      isActive: true,
      priority: 100,
    });
    createdIds.offers.push(e2eOffer._id);

    await Cart.findOneAndUpdate(
      { user: user1._id },
      { user: user1._id, items: [{ product: prod._id, quantity: 2 }] },
      { upsert: true }
    );

    const prevRes = createMockRes();
    await OrderController.getCheckoutSummary(
      { user: { id: user1._id.toString() }, body: { addressId: addr._id.toString() } },
      prevRes,
      (e) => { throw e; }
    );
    assert.strictEqual(prevRes.statusCode, 200, JSON.stringify(prevRes.data));
    assert.strictEqual(prevRes.data.data.itemTotal, 600);
    assert.strictEqual(prevRes.data.data.offerDiscount, 120);
    assert.strictEqual(prevRes.data.data.grandTotal, 480);

    const placeRes = createMockRes();
    await OrderController.placeOrder(
      {
        user: { id: user1._id.toString() },
        headers: { 'idempotency-key': `idem-${suffix}` },
        body: { addressId: addr._id.toString(), paymentMethod: 'COD' },
      },
      placeRes,
      (e) => { throw e; }
    );
    assert.strictEqual(placeRes.statusCode, 201, JSON.stringify(placeRes.data));
    const placedOrder = placeRes.data.data;
    createdIds.orders.push(placedOrder._id);
    assert.strictEqual(placedOrder.offerDiscount, 120);
    assert.strictEqual(placedOrder.grandTotal, 480);
    assert.strictEqual(placedOrder.appliedOffers[0].name, e2eOffer.name);

    await Offer.updateOne({ _id: e2eOffer._id }, { $set: { name: 'Mutated Name', discountValue: 5 } });
    const reloadedOrder = await Order.findById(placedOrder._id).lean();
    assert.strictEqual(reloadedOrder.appliedOffers[0].name, `Staging E2E 20% ${suffix}`);
    assert.strictEqual(reloadedOrder.offerDiscount, 120);

    const pdfBuf = await generateOrderReceiptPdf(reloadedOrder, { brandName: 'BentoBabu' });
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.length > 500);
    await assertInvariants(e2eOffer._id, 'Scenario 10 E2E');
    console.log('✅ Scenario 10 passed (Full staging previewOrder -> placeOrder -> snapshot -> PDF receipt)');

    console.log('\n🎉 ALL STAGING E2E & CONCURRENCY INVARIANTS VERIFIED!\n');
  } finally {
    await OfferUsage.deleteMany({ offer: { $in: createdIds.offers } }).catch(() => {});
    await OfferUserCounter.deleteMany({ offer: { $in: createdIds.offers } }).catch(() => {});
    await Offer.deleteMany({ _id: { $in: createdIds.offers } }).catch(() => {});
    await Order.deleteMany({ _id: { $in: createdIds.orders } }).catch(() => {});
    await Cart.deleteMany({ user: { $in: createdIds.users } }).catch(() => {});
    await Product.deleteMany({ _id: { $in: createdIds.products } }).catch(() => {});
    await Category.deleteMany({ _id: { $in: createdIds.categories } }).catch(() => {});
    await Address.deleteMany({ _id: { $in: createdIds.addresses } }).catch(() => {});
    await DeliveryZone.deleteMany({ _id: { $in: createdIds.zones } }).catch(() => {});
    await User.deleteMany({ _id: { $in: createdIds.users } }).catch(() => {});
    await mongoose.disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ STAGING E2E FAILED:', err);
    process.exit(1);
  });

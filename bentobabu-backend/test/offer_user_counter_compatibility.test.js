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

const { Offer, OfferUsage, OfferUserCounter, Order } = require('../app/models');
const { OfferEngineService } = require('../app/services/offerEngineService');

async function runTests() {
  console.log('\n=== BentoBabu OfferUserCounter Compatibility & Concurrency Tests ===\n');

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

    let counters = new Map();
    let usages = [];
    let offerState = { _id: offerId, name: 'Legacy Offer', usedCount: 0, totalDiscountGiven: 0, usageLimitPerUser: 3 };

    const resetMocks = (limitPerUser = 3) => {
      counters = new Map();
      usages = [];
      offerState = { _id: offerId, name: 'Legacy Offer', usedCount: 0, totalDiscountGiven: 0, usageLimitPerUser: limitPerUser };
    };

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
    OfferUserCounter.findOne = async (filter) => counters.get(`${filter.offer}:${filter.user}`) || null;
    OfferUserCounter.updateOne = async (filter, update, opts) => {
      const k = `${filter.offer}:${filter.user}`;
      if (opts?.upsert) {
        if (counters.has(k)) {
          throw Object.assign(
            new Error('E11000 duplicate key error collection: offerusercounters index: offer_1_user_1'),
            { code: 11000, keyPattern: { offer: 1, user: 1 } }
          );
        }
        counters.set(k, {
          offer: filter.offer,
          user: filter.user,
          nextSeq: update.$setOnInsert?.nextSeq || 0,
          activeCount: update.$setOnInsert?.activeCount || 0,
        });
      } else if (counters.has(k) && update?.$inc?.activeCount) {
        const c = counters.get(k);
        if (filter.activeCount?.$gt !== undefined && !(c.activeCount > filter.activeCount.$gt)) return;
        c.activeCount = Math.max(0, c.activeCount + update.$inc.activeCount);
      }
    };
    OfferUserCounter.findOneAndUpdate = async (filter, update) => {
      const k = `${filter.offer}:${filter.user}`;
      const c = counters.get(k);
      if (!c) return null;
      if (filter.activeCount?.$lt !== undefined && !(c.activeCount < filter.activeCount.$lt)) return null;
      c.nextSeq += update.$inc?.nextSeq || 0;
      c.activeCount += update.$inc?.activeCount || 0;
      return { ...c };
    };
    OfferUsage.countDocuments = async (q) =>
      usages.filter((u) => String(u.offer) === String(q.offer) && String(u.user) === String(q.user)).length;
    OfferUsage.findOne = (q) => ({
      sort() { return this; },
      select() { return this; },
      lean: async () => {
        const matching = usages
          .filter((u) => String(u.offer) === String(q.offer) && String(u.user) === String(q.user))
          .sort((a, b) => b.usageIndex - a.usageIndex);
        return matching[0] || null;
      },
    });
    OfferUsage.prototype.save = async function () {
      const dup = usages.find(
        (u) => String(u.offer) === String(this.offer) && String(u.user) === String(this.user) && u.usageIndex === this.usageIndex
      );
      if (dup) throw Object.assign(new Error('E11000 duplicate key on OfferUsage'), { code: 11000 });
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

    const snap = [{ offerId, name: 'Legacy Offer', discountAmount: 50 }];

    // 1. Existing OfferUsage with usageIndex 1 and no counter -> seeds activeCount=1, nextSeq=1
    resetMocks(3);
    const legacyOrder1 = new mongoose.Types.ObjectId();
    usages.push({ _id: new mongoose.Types.ObjectId(), offer: offerId, user: userId, usageIndex: 1, order: legacyOrder1 });
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() });
    assert.strictEqual(counters.get(`${offerId}:${userId}`).nextSeq, 2);
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 2);
    assert.deepStrictEqual(usages.map((u) => u.usageIndex), [1, 2]);

    // 2. Existing usage reaching per-user limit (limit=1, legacy usageIndex=1) -> rejects & rolls back Offer.usedCount
    resetMocks(1);
    usages.push({ _id: new mongoose.Types.ObjectId(), offer: offerId, user: userId, usageIndex: 1, order: legacyOrder1 });
    await assert.rejects(
      () => OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      /usage limit/
    );
    assert.strictEqual(offerState.usedCount, 0, 'Offer.usedCount must roll back when legacy user is at limit');

    // 3. Existing usageIndex 1 and 3 (with 2 previously deleted) -> seeds activeCount=2, nextSeq=3 -> next gets 4
    resetMocks(5);
    usages.push({ _id: new mongoose.Types.ObjectId(), offer: offerId, user: userId, usageIndex: 1, order: legacyOrder1 });
    usages.push({ _id: new mongoose.Types.ObjectId(), offer: offerId, user: userId, usageIndex: 3, order: new mongoose.Types.ObjectId() });
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() });
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 3);
    assert.strictEqual(counters.get(`${offerId}:${userId}`).nextSeq, 4);
    assert.deepStrictEqual(usages.map((u) => u.usageIndex), [1, 3, 4]);

    // 4. Legacy user cancellation followed by another reservation
    Order.findOneAndUpdate = async () => ({ _id: legacyOrder1, cancellationRecovery: { offerRestored: true } });
    await OfferEngineService.releaseOffersForOrder({
      order: { _id: legacyOrder1, user: userId, appliedOffers: snap, cancellationRecovery: { offerRestored: false } },
    });
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 2);
    assert.strictEqual(counters.get(`${offerId}:${userId}`).nextSeq, 4);
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() });
    assert.strictEqual(counters.get(`${offerId}:${userId}`).nextSeq, 5);
    assert.deepStrictEqual(usages.map((u) => u.usageIndex), [3, 4, 5]);

    // 5. Existing counter is NEVER overwritten by legacy initialization
    const existingCounter = counters.get(`${offerId}:${userId}`);
    existingCounter.nextSeq = 10;
    existingCounter.activeCount = 1;
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() });
    assert.strictEqual(existingCounter.nextSeq, 11);
    assert.strictEqual(existingCounter.activeCount, 2);

    // 6. Concurrent first-time counter creation (4 parallel requests, limitPerUser = 2)
    resetMocks(2);
    // Simulate real race: first two findOne calls both return null before upsert completes
    let raceReads = 0;
    const origFindCounter = OfferUserCounter.findOne;
    OfferUserCounter.findOne = async (filter) => {
      raceReads += 1;
      if (raceReads <= 4) return null; // force all 4 concurrent callers into upsert race
      return origFindCounter(filter);
    };

    const raceResults = await Promise.allSettled([
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
    ]);
    OfferUserCounter.findOne = origFindCounter;

    const succeeded = raceResults.filter((r) => r.status === 'fulfilled');
    const rejected = raceResults.filter((r) => r.status === 'rejected');
    assert.strictEqual(succeeded.length, 2, 'Exactly 2 concurrent reservations should succeed for limit=2');
    assert.strictEqual(rejected.length, 2);
    assert.ok(rejected.every((r) => /usage limit/.test(r.reason.message)), 'No E11000 should escape');
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 2);
    assert.strictEqual(usages.length, 2);
    assert.strictEqual(new Set(usages.map((u) => u.usageIndex)).size, 2);

    // 7. Unrelated DB error during initialization is NOT swallowed
    resetMocks(2);
    const origUpsert = OfferUserCounter.updateOne;
    OfferUserCounter.updateOne = async () => {
      throw Object.assign(new Error('Network timeout'), { code: 9999 });
    };
    await assert.rejects(
      () => OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      /Network timeout/
    );
    OfferUserCounter.updateOne = origUpsert;

    // 8. Fix 3: Verify OfferUsage deletion before decrementing activeCount (deletedCount 0 & missing deletedCount)
    resetMocks(3);
    const oA = new mongoose.Types.ObjectId();
    const resA = await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: oA });
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 1);

    // 8a. deletedCount: 0 -> counter must NOT decrement
    const origDelOne = OfferUsage.deleteOne;
    OfferUsage.deleteOne = async () => ({ deletedCount: 0 });
    await OfferEngineService.rollbackReservedOffers([{ ...resA[0] }]);
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 1, 'deletedCount: 0 must not decrement activeCount');

    // 8b. Missing deletedCount ({ acknowledged: true }) -> treated as 0, must NOT decrement
    OfferUsage.deleteOne = async () => ({ acknowledged: true });
    await OfferEngineService.rollbackReservedOffers([{ ...resA[0] }]);
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 1, 'Missing deletedCount must be treated as 0');

    // 8c. Real deletion (deletedCount: 1) -> decrements to 0, repeated rollback does nothing
    OfferUsage.deleteOne = origDelOne;
    const entry = { ...resA[0] };
    await OfferEngineService.rollbackReservedOffers([entry]);
    await OfferEngineService.rollbackReservedOffers([entry]); // repeated rollback
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 0, 'Counter must never go negative or double-decrement');

    // 8d. releaseOffersForOrder with missing deletedCount and repeated release
    const oB = new mongoose.Types.ObjectId();
    await OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: oB });
    const origDelMany = OfferUsage.deleteMany;
    OfferUsage.deleteMany = async () => ({ acknowledged: true }); // missing deletedCount
    Order.findOneAndUpdate = async () => ({ _id: oB, cancellationRecovery: { offerRestored: true } });
    await OfferEngineService.releaseOffersForOrder({
      order: { _id: oB, user: userId, appliedOffers: snap, cancellationRecovery: { offerRestored: false } },
    });
    assert.strictEqual(counters.get(`${offerId}:${userId}`).activeCount, 1, 'Missing deletedCount in release must not decrement activeCount');
    OfferUsage.deleteMany = origDelMany;

    // 9. Focused ensureUserCounter E11000 scoping & transaction tests
    // 9a. Unexpected E11000 index (not offer_1_user_1) must be re-thrown
    resetMocks(2);
    const origCounterUpsert = OfferUserCounter.updateOne;
    OfferUserCounter.updateOne = async () => {
      throw Object.assign(
        new Error('E11000 duplicate key error index: some_other_index_1'),
        { code: 11000, keyPattern: { someOtherField: 1 } }
      );
    };
    await assert.rejects(
      () => OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      /some_other_index_1/
    );

    // 9b. Expected (offer, user) E11000 WITH active session must be re-thrown (not swallowed)
    resetMocks(2);
    OfferUserCounter.updateOne = async () => {
      throw Object.assign(
        new Error('E11000 duplicate key error index: offer_1_user_1'),
        { code: 11000, keyPattern: { offer: 1, user: 1 } }
      );
    };
    const fakeSession = { id: 'mock-session' };
    const origFindOneChain = OfferUserCounter.findOne;
    const origUsageCountChain = OfferUsage.countDocuments;
    const origUsageFindOneChain = OfferUsage.findOne;
    OfferUserCounter.findOne = () => ({ session: async () => null });
    OfferUsage.countDocuments = () => ({ session: async () => 0 });
    OfferUsage.findOne = () => ({
      sort() { return this; },
      select() { return this; },
      lean() { return this; },
      session: async () => null,
    });
    await assert.rejects(
      () =>
        OfferEngineService.reserveOffersForOrder({
          appliedOffers: snap,
          userId,
          orderId: new mongoose.Types.ObjectId(),
          session: fakeSession,
        }),
      /offer_1_user_1/
    );
    OfferUserCounter.findOne = origFindOneChain;
    OfferUsage.countDocuments = origUsageCountChain;
    OfferUsage.findOne = origUsageFindOneChain;

    // 9c. Missing counter after non-session E11000 recovery throws explicit concurrency error (NOT usage-limit error)
    resetMocks(2);
    OfferUserCounter.updateOne = async () => {
      throw Object.assign(
        new Error('E11000 duplicate key error index: offer_1_user_1'),
        { code: 11000, keyPattern: { offer: 1, user: 1 } }
      );
    };
    OfferUserCounter.findOne = async () => null;
    await assert.rejects(
      () => OfferEngineService.reserveOffersForOrder({ appliedOffers: snap, userId, orderId: new mongoose.Types.ObjectId() }),
      /Concurrent offer counter initialization failed/
    );
    OfferUserCounter.updateOne = origCounterUpsert;
    OfferUserCounter.findOne = origFindCounter;

    console.log('✅ All OfferUserCounter compatibility & concurrency tests passed!\n');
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
    console.error('❌ OfferUserCounter compatibility test failed:', err);
    process.exit(1);
  });

process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const { redisClient } = require('../app/config/redis');
const {
  SystemSetting,
  WeeklyDeliverySchedule,
  DateDeliverySchedule,
  DeliverySlot,
  DeliveryZone,
  Address,
} = require('../app/models');
const DeliverySlotService = require('../app/services/deliverySlotService');
const DeliveryController = require('../app/controllers/deliveryController');
const OrderController = require('../app/controllers/orderController');
const { getDayOfWeek } = require('../app/utils/businessDate');

function createMockRes() {
  const res = {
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
  return res;
}

async function runTests() {
  console.log('\n================================================================');
  console.log('   BENTO BABU — PER-SLOT CUTOFF REGRESSION TEST SUITE           ');
  console.log('================================================================\n');

  await connectDB();

  // Use a deterministic Tuesday delivery date (2026-12-01) with D-1 = 2026-11-30
  const deliveryDate = '2026-12-01';
  const prevDate = '2026-11-30';
  const dayOfWeek = getDayOfWeek(deliveryDate); // 2 (Tuesday)
  const realDateNow = Date.now;

  const originalWeekly = await WeeklyDeliverySchedule.findOne({ dayOfWeek }).lean();
  const originalDateSchedule = await DateDeliverySchedule.findOne({ date: deliveryDate }).lean();
  const originalCutoffSetting = await SystemSetting.findOne({ key: 'DELIVERY_SLOT_BOOKING_CUTOFF_MINUTES' }).lean();
  const originalMaxDaysSetting = await SystemSetting.findOne({ key: 'MAX_ADVANCE_BOOKING_DAYS' }).lean();
  const originalZone = await DeliveryZone.findOne({ pincodes: '700122' }).lean();

  let createdTestZone = false;
  let testAddressId = null;
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
      failed++;
    }
  }

  try {
    // Ensure global cutoff = 0 and maxAdvanceBookingDays >= 3
    await SystemSetting.findOneAndUpdate(
      { key: 'DELIVERY_SLOT_BOOKING_CUTOFF_MINUTES' },
      { $set: { value: 0, valueType: 'NUMBER', category: 'DELIVERY' } },
      { upsert: true }
    );
    await SystemSetting.findOneAndUpdate(
      { key: 'MAX_ADVANCE_BOOKING_DAYS' },
      { $set: { value: 5, valueType: 'NUMBER', category: 'DELIVERY' } },
      { upsert: true }
    );

    if (!originalZone) {
      await DeliveryZone.create({
        name: 'Test Zone 700122',
        pincodes: ['700122'],
        deliveryCharge: 30,
        minimumOrderAmount: 99,
        estimatedDeliveryMinutes: 45,
        isActive: true,
      });
      createdTestZone = true;
    }

    // Configure 4 recurring daily slots with distinct per-slot cutoffs (including 600 mins for Morning)
    await WeeklyDeliverySchedule.findOneAndUpdate(
      { dayOfWeek },
      {
        $set: {
          dayOfWeek,
          dayName: 'Tuesday',
          isDeliveryEnabled: true,
          slots: [
            { slotKey: 'morning', label: 'Morning', startTime: '08:00', endTime: '11:00', capacity: 20, isActive: true, orderCutoffMinutes: 600 },
            { slotKey: 'noon', label: 'Noon', startTime: '12:00', endTime: '15:00', capacity: 25, isActive: true, orderCutoffMinutes: 120 },
            { slotKey: 'evening', label: 'Evening', startTime: '16:00', endTime: '19:00', capacity: 20, isActive: true, orderCutoffMinutes: 45 },
            { slotKey: 'night', label: 'Night', startTime: '19:30', endTime: '22:30', capacity: 25, isActive: true, orderCutoffMinutes: 0 },
          ],
        },
      },
      { upsert: true }
    );
    await DateDeliverySchedule.deleteOne({ date: deliveryDate });
    await DeliverySlot.deleteMany({ dateStr: deliveryDate });

    // Morning 08:00 IST on 2026-12-01 with 600-min cutoff => cutoff is 2026-11-30T22:00:00+05:30
    const beforeMorningCutoffMs = Date.parse(`${prevDate}T21:59:59+05:30`);
    const exactMorningCutoffMs = Date.parse(`${prevDate}T22:00:00+05:30`);
    const afterMorningCutoffMs = Date.parse(`${prevDate}T22:00:01+05:30`);
    const afterMidnightMs = Date.parse(`${deliveryDate}T00:15:00+05:30`);

    await test('1 & 4. Morning 600-min cutoff: previous-night before 22:00 IST is AVAILABLE', async () => {
      Date.now = () => beforeMorningCutoffMs;
      const sched = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const morning = sched.slots.find((s) => s.slotKey === 'morning');
      assert.strictEqual(morning.orderCutoffMinutes, 600);
      assert.strictEqual(morning.isCutoffPassed, false);
      assert.strictEqual(morning.isAvailable, true);
      assert.strictEqual(morning.unavailableReason, null);
      assert.strictEqual(morning.cutoffTimeStr, '22:00');
    });

    await test('2. Morning 600-min cutoff: exactly at 22:00:00 IST is UNAVAILABLE (CUTOFF_PASSED)', async () => {
      Date.now = () => exactMorningCutoffMs;
      const sched = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const morning = sched.slots.find((s) => s.slotKey === 'morning');
      assert.strictEqual(morning.isCutoffPassed, true);
      assert.strictEqual(morning.isAvailable, false);
      assert.strictEqual(morning.unavailableReason, 'CUTOFF_PASSED');
    });

    await test('3 & 8. Morning 600-min cutoff: after cutoff & across midnight in Asia/Kolkata remains UNAVAILABLE', async () => {
      Date.now = () => afterMorningCutoffMs;
      const sched1 = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      assert.strictEqual(sched1.slots.find((s) => s.slotKey === 'morning').isAvailable, false);

      Date.now = () => afterMidnightMs;
      const sched2 = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const morningAfterMidnight = sched2.slots.find((s) => s.slotKey === 'morning');
      assert.strictEqual(morningAfterMidnight.isCutoffPassed, true);
      assert.strictEqual(morningAfterMidnight.isAvailable, false);
      assert.strictEqual(morningAfterMidnight.unavailableReason, 'CUTOFF_PASSED');
    });

    await test('5 & 6. Different cutoff values for different recurring slots evaluated independently', async () => {
      // At 2026-12-01 10:15:00 IST:
      // Morning (08:00, 600m -> prev 22:00): closed
      // Noon (12:00, 120m -> 10:00): closed
      // Evening (16:00, 45m -> 15:15): open
      // Night (19:30, 0m -> 19:30): open
      Date.now = () => Date.parse(`${deliveryDate}T10:15:00+05:30`);
      const sched = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const byKey = Object.fromEntries(sched.slots.map((s) => [s.slotKey, s]));
      assert.strictEqual(byKey.morning.isAvailable, false);
      assert.strictEqual(byKey.noon.isCutoffPassed, true);
      assert.strictEqual(byKey.noon.isAvailable, false);
      assert.strictEqual(byKey.evening.isCutoffPassed, false);
      assert.strictEqual(byKey.evening.isAvailable, true);
      assert.strictEqual(byKey.night.isCutoffPassed, false);
      assert.strictEqual(byKey.night.isAvailable, true);
    });

    await test('9. Customer API GET /api/v1/delivery/slots reflects per-slot cutoff status', async () => {
      Date.now = () => Date.parse(`${deliveryDate}T10:15:00+05:30`);
      const req = { query: { pincode: '700122', date: deliveryDate } };
      const res = createMockRes();
      await DeliveryController.getAvailableSlots(req, res, (err) => { if (err) throw err; });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.data.success, true);

      const availableKeys = res.data.data.map((s) => s.slotKey);
      assert.deepStrictEqual(availableKeys, ['evening', 'night']);

      const allNoon = res.data.allSlots.find((s) => s.slotKey === 'noon');
      assert.strictEqual(allNoon.isAvailable, false);
      assert.strictEqual(allNoon.isCutoffPassed, true);
      assert.strictEqual(allNoon.unavailableReason, 'CUTOFF_PASSED');
    });

    await test('10. Direct order validation & OrderController.placeOrder reject slot after cutoff', async () => {
      Date.now = () => Date.parse(`${deliveryDate}T10:15:00+05:30`);
      const noonSlot = await DeliverySlot.findOne({ dateStr: deliveryDate, slotKey: 'noon' }).lean();
      assert.ok(noonSlot, 'Noon DeliverySlot should exist');
      assert.strictEqual(noonSlot.orderCutoffMinutes, 120);

      const validation = await DeliverySlotService.validateSlotForBooking(noonSlot);
      assert.strictEqual(validation.isValid, false);
      assert.strictEqual(validation.reason, 'CUTOFF_PASSED');

      // Direct OrderController.placeOrder attempt with cutoff-passed slot ID
      const testUserId = new mongoose.Types.ObjectId();
      const testAddr = await Address.create({
        user: testUserId,
        label: 'Home',
        fullName: 'Test User',
        phone: '9876543210',
        addressLine: '123 Test Street',
        city: 'Barrackpore',
        state: 'West Bengal',
        pincode: '700122',
      });
      testAddressId = testAddr._id;

      const req = {
        user: { id: testUserId.toString() },
        body: {
          addressId: testAddr._id.toString(),
          deliverySlotId: noonSlot._id.toString(),
          paymentMethod: 'COD',
        },
      };
      const res = createMockRes();
      await OrderController.placeOrder(req, res, (err) => { if (err) throw err; });
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.data.success, false);
      assert.match(res.data.message, /no longer available for new orders/i);
    });

    await test('7. Date-specific override cutoff & additive custom slot cutoff do not inherit wrong cutoffs', async () => {
      await DateDeliverySchedule.create({
        date: deliveryDate,
        isClosed: false,
        overrideMode: 'ADDITIVE',
        slotOverrides: [
          // Override evening to 300 mins (cutoff 11:00 IST), and noon capacity only (inherits 120m from noon)
          { slotKey: 'evening', orderCutoffMinutes: 300 },
          { slotKey: 'noon', capacity: 30 },
        ],
        customSlots: [
          { slotKey: 'special-brunch', label: 'Special Brunch', startTime: '11:00', endTime: '12:00', capacity: 10, isActive: true, orderCutoffMinutes: 90 },
        ],
      });

      // At 11:05 IST:
      // - special-brunch (11:00, 90m -> 09:30): closed
      // - evening (16:00, overridden to 300m -> 11:00): closed
      // - noon (12:00, inherited 120m -> 10:00): closed, capacity 30
      // - night (19:30, 0m): open
      Date.now = () => Date.parse(`${deliveryDate}T11:05:00+05:30`);
      const sched = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const byKey = Object.fromEntries(sched.slots.map((s) => [s.slotKey, s]));
      assert.strictEqual(byKey['special-brunch'].orderCutoffMinutes, 90);
      assert.strictEqual(byKey['special-brunch'].isAvailable, false);
      assert.strictEqual(byKey['special-brunch'].unavailableReason, 'CUTOFF_PASSED');
      assert.strictEqual(byKey.evening.orderCutoffMinutes, 300);
      assert.strictEqual(byKey.evening.isAvailable, false);
      assert.strictEqual(byKey.evening.unavailableReason, 'CUTOFF_PASSED');
      assert.strictEqual(byKey.noon.orderCutoffMinutes, 120);
      assert.strictEqual(byKey.noon.capacity, 30);
      assert.strictEqual(byKey.night.isAvailable, true);
    });

    await test('11. Existing capacity restrictions still work alongside cutoff', async () => {
      await DeliverySlot.updateOne(
        { dateStr: deliveryDate, slotKey: 'night' },
        { $set: { bookedCount: 25, capacity: 25 } }
      );
      Date.now = () => Date.parse(`${deliveryDate}T11:05:00+05:30`);
      const sched = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const night = sched.slots.find((s) => s.slotKey === 'night');
      assert.strictEqual(night.isCutoffPassed, false);
      assert.strictEqual(night.remainingCapacity, 0);
      assert.strictEqual(night.isAvailable, false);
      assert.strictEqual(night.unavailableReason, 'SLOT_FULL');
    });

    await test('12. Slot with no configured cutoff (0) preserves existing global default behavior', async () => {
      await DeliverySlot.updateOne(
        { dateStr: deliveryDate, slotKey: 'night' },
        { $set: { bookedCount: 0, capacity: 25 } }
      );
      await SystemSetting.findOneAndUpdate(
        { key: 'DELIVERY_SLOT_BOOKING_CUTOFF_MINUTES' },
        { $set: { value: 60 } }
      );
      // Night is 19:30, orderCutoffMinutes = 0 -> falls back to global 60m -> cutoff at 18:30 IST
      Date.now = () => Date.parse(`${deliveryDate}T18:35:00+05:30`);
      const sched = await DeliverySlotService.getEffectiveScheduleForDate(deliveryDate, false);
      const night = sched.slots.find((s) => s.slotKey === 'night');
      assert.strictEqual(night.orderCutoffMinutes, 0);
      assert.strictEqual(night.effectiveCutoffMinutes, 60);
      assert.strictEqual(night.isCutoffPassed, true);
      assert.strictEqual(night.isAvailable, false);
      assert.strictEqual(night.unavailableReason, 'CUTOFF_PASSED');
    });

    console.log(`\n================================================================`);
    console.log(`PER-SLOT CUTOFF REGRESSION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log(`================================================================\n`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    Date.now = realDateNow;
    await DeliverySlot.deleteMany({ dateStr: deliveryDate }).catch(() => {});
    await DateDeliverySchedule.deleteOne({ date: deliveryDate }).catch(() => {});
    if (originalWeekly) {
      await WeeklyDeliverySchedule.findOneAndUpdate({ dayOfWeek }, { $set: originalWeekly }).catch(() => {});
    } else {
      await WeeklyDeliverySchedule.deleteOne({ dayOfWeek }).catch(() => {});
    }
    if (originalDateSchedule) {
      await DateDeliverySchedule.create(originalDateSchedule).catch(() => {});
    }
    if (originalCutoffSetting) {
      await SystemSetting.findOneAndUpdate(
        { key: 'DELIVERY_SLOT_BOOKING_CUTOFF_MINUTES' },
        { $set: { value: originalCutoffSetting.value } }
      ).catch(() => {});
    } else {
      await SystemSetting.deleteOne({ key: 'DELIVERY_SLOT_BOOKING_CUTOFF_MINUTES' }).catch(() => {});
    }
    if (originalMaxDaysSetting) {
      await SystemSetting.findOneAndUpdate(
        { key: 'MAX_ADVANCE_BOOKING_DAYS' },
        { $set: { value: originalMaxDaysSetting.value } }
      ).catch(() => {});
    } else {
      await SystemSetting.deleteOne({ key: 'MAX_ADVANCE_BOOKING_DAYS' }).catch(() => {});
    }
    if (testAddressId) {
      await Address.deleteOne({ _id: testAddressId }).catch(() => {});
    }
    if (createdTestZone) {
      await DeliveryZone.deleteOne({ name: 'Test Zone 700122', pincodes: ['700122'] }).catch(() => {});
    }
    if (redisClient && redisClient.isOpen) {
      await redisClient.quit().catch(() => {});
    }
    await mongoose.disconnect();
  }
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('PER-SLOT CUTOFF TEST SUITE ERROR:', err);
  process.exit(1);
});

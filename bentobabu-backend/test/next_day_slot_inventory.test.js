process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const {
  User,
  Category,
  Product,
  Address,
  Cart,
  DeliveryZone,
  DeliverySlot,
  DailyMenu,
  DailyInventory,
  Order,
  Coupon,
} = require('../app/models');
const OrderController = require('../app/controllers/orderController');
const { getKolkataDateString, addDays } = require('../app/utils/businessDate');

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
  console.log('   BENTO BABU — NEXT-DAY SLOT SERVICE DATE & INVENTORY SUITE    ');
  console.log('================================================================\n');

  await connectDB();

  const ts = Date.now();
  const todayStr = getKolkataDateString();
  const tomorrowStr = addDays(todayStr, 1);
  const yesterdayStr = addDays(todayStr, -1);

  let customer = null;
  let category = null;
  let product = null;
  let tomorrowOnlyHiddenToday = null;
  let zone = null;
  let address = null;
  let tomorrowSlot = null;
  let pastSlot = null;
  let inactiveSlot = null;
  let createdOrderIds = [];
  let passed = 0;
  let total = 0;

  const test = async (name, fn) => {
    total++;
    try {
      await fn();
      passed++;
      console.log(`✅ [PASS] ${name}`);
    } catch (err) {
      console.error(`❌ [FAIL] ${name}`);
      console.error(err);
      throw err;
    }
  };

  try {
    customer = await User.create({
      name: `NextDay Customer ${ts}`,
      email: `nextday.${ts}@bento.in`,
      phone: `98${String(ts).slice(-8)}`,
      role: 'CUSTOMER',
      isActive: true,
      isEmailVerified: true,
      isPhoneVerified: true,
    });

    category = await Category.create({
      name: `NextDay Meals ${ts}`,
      slug: `nextday-meals-${ts}`,
      isActive: true,
    });

    product = await Product.create({
      name: `NextDay Bento ${ts}`,
      slug: `nextday-bento-${ts}`,
      description: 'Fresh next-day bento',
      category: category._id,
      price: 250,
      stockQuantity: 10,
      isAvailable: true,
      isActive: true,
    });

    tomorrowOnlyHiddenToday = await Product.create({
      name: `NextDay Menu Item ${ts}`,
      slug: `nextday-menu-item-${ts}`,
      description: 'Available tomorrow only',
      category: category._id,
      price: 180,
      stockQuantity: 10,
      isAvailable: true,
      isActive: true,
    });

    zone = await DeliveryZone.create({
      name: `NextDay Zone ${ts}`,
      pincodes: ['700199'],
      deliveryCharge: 0,
      minimumOrderAmount: 0,
      isActive: true,
    });

    address = await Address.create({
      user: customer._id,
      fullName: 'NextDay Customer',
      phone: customer.phone,
      addressLine: '42 Morning Lane',
      city: 'Barrackpore',
      state: 'West Bengal',
      pincode: '700199',
      addressType: 'HOME',
    });

    tomorrowSlot = await DeliverySlot.create({
      date: new Date(`${tomorrowStr}T00:00:00.000Z`),
      dateStr: tomorrowStr,
      slotKey: `morning-${ts}`,
      label: 'Tomorrow Morning',
      startTime: '08:00',
      endTime: '11:00',
      capacity: 10,
      bookedCount: 0,
      isActive: true,
    });

    pastSlot = await DeliverySlot.create({
      date: new Date(`${yesterdayStr}T00:00:00.000Z`),
      dateStr: yesterdayStr,
      slotKey: `past-${ts}`,
      label: 'Past Morning',
      startTime: '08:00',
      endTime: '11:00',
      capacity: 10,
      bookedCount: 0,
      isActive: true,
    });

    inactiveSlot = await DeliverySlot.create({
      date: new Date(`${tomorrowStr}T00:00:00.000Z`),
      dateStr: tomorrowStr,
      slotKey: `inactive-${ts}`,
      label: 'Inactive Slot',
      startTime: '12:00',
      endTime: '15:00',
      capacity: 10,
      bookedCount: 0,
      isActive: false,
    });

    // Today's inventory has plenty of stock (5); tomorrow's has 3.
    await DailyInventory.create({
      product: product._id,
      serviceDate: todayStr,
      initialStock: 5,
      totalStock: 5,
      reservedQuantity: 0,
      soldQuantity: 0,
    });

    await DailyInventory.create({
      product: product._id,
      serviceDate: tomorrowStr,
      initialStock: 3,
      totalStock: 3,
      reservedQuantity: 0,
      soldQuantity: 0,
    });

    await DailyInventory.create({
      product: tomorrowOnlyHiddenToday._id,
      serviceDate: tomorrowStr,
      initialStock: 4,
      totalStock: 4,
      reservedQuantity: 0,
      soldQuantity: 0,
    });

    // Today's DailyMenu disables tomorrowOnlyHiddenToday, whereas tomorrow's enables it.
    await DailyMenu.findOneAndUpdate(
      { date: todayStr },
      {
        $set: {
          date: todayStr,
          isPublished: true,
          items: [
            { product: product._id, isAvailable: true },
            { product: tomorrowOnlyHiddenToday._id, isAvailable: false },
          ],
        },
      },
      { upsert: true }
    );

    await DailyMenu.findOneAndUpdate(
      { date: tomorrowStr },
      {
        $set: {
          date: tomorrowStr,
          isPublished: true,
          items: [
            { product: product._id, isAvailable: true },
            { product: tomorrowOnlyHiddenToday._id, isAvailable: true },
          ],
        },
      },
      { upsert: true }
    );

    await test('1. Checkout summary & placeOrder for tomorrow slot use tomorrow menu and inventory without reserving today', async () => {
      await Cart.findOneAndUpdate(
        { user: customer._id },
        {
          $set: {
            items: [
              { product: product._id, quantity: 2 },
              { product: tomorrowOnlyHiddenToday._id, quantity: 1 },
            ],
          },
        },
        { upsert: true }
      );

      const summaryRes = createMockRes();
      await OrderController.getCheckoutSummary(
        {
          user: { id: customer._id.toString(), role: 'CUSTOMER' },
          body: { addressId: address._id.toString(), deliverySlotId: tomorrowSlot._id.toString() },
        },
        summaryRes,
        (err) => { throw err; }
      );

      assert.strictEqual(summaryRes.statusCode, 200);
      assert.strictEqual(summaryRes.data.data.serviceDate, tomorrowStr);

      const placeRes = createMockRes();
      await OrderController.placeOrder(
        {
          user: { id: customer._id.toString(), role: 'CUSTOMER' },
          headers: {},
          body: {
            addressId: address._id.toString(),
            deliverySlotId: tomorrowSlot._id.toString(),
            paymentMethod: 'COD',
          },
        },
        placeRes,
        (err) => { throw err; }
      );

      assert.strictEqual(placeRes.statusCode, 201);
      const createdOrder = placeRes.data.data;
      createdOrderIds.push(createdOrder._id);
      assert.strictEqual(createdOrder.deliveryDateStr, tomorrowStr);

      const todayInv = await DailyInventory.findOne({ product: product._id, serviceDate: todayStr }).lean();
      const tomorrowInv = await DailyInventory.findOne({ product: product._id, serviceDate: tomorrowStr }).lean();
      assert.strictEqual(todayInv.reservedQuantity, 0, 'Today inventory must NOT be reserved for tomorrow slot');
      assert.strictEqual(tomorrowInv.reservedQuantity, 2, 'Tomorrow inventory must be reserved');
    });

    await test('2. Insufficient tomorrow inventory rejects checkout summary and placeOrder even when today has stock', async () => {
      // Tomorrow remaining stock for `product` is 3 - 2 = 1; today still has 5.
      await Cart.findOneAndUpdate(
        { user: customer._id },
        { $set: { items: [{ product: product._id, quantity: 2 }] } },
        { upsert: true }
      );

      const summaryRes = createMockRes();
      await OrderController.getCheckoutSummary(
        {
          user: { id: customer._id.toString(), role: 'CUSTOMER' },
          body: { addressId: address._id.toString(), deliverySlotId: tomorrowSlot._id.toString() },
        },
        summaryRes,
        (err) => { throw err; }
      );

      assert.strictEqual(summaryRes.statusCode, 400);
      assert.strictEqual(summaryRes.data.code, 'ITEM_CAPACITY_EXCEEDED');
      assert.strictEqual(summaryRes.data.data.serviceDate, tomorrowStr);

      const placeRes = createMockRes();
      await OrderController.placeOrder(
        {
          user: { id: customer._id.toString(), role: 'CUSTOMER' },
          headers: {},
          body: {
            addressId: address._id.toString(),
            deliverySlotId: tomorrowSlot._id.toString(),
            paymentMethod: 'COD',
          },
        },
        placeRes,
        (err) => { throw err; }
      );

      assert.strictEqual(placeRes.statusCode, 400);
      assert.strictEqual(placeRes.data.code, 'ITEM_CAPACITY_EXCEEDED');
      assert.strictEqual(placeRes.data.data.serviceDate, tomorrowStr);
    });

    await test('3. Invalid, inactive, or past delivery slots are rejected in checkout summary and placeOrder', async () => {
      await Cart.findOneAndUpdate(
        { user: customer._id },
        { $set: { items: [{ product: product._id, quantity: 1 }] } },
        { upsert: true }
      );

      for (const badSlotId of ['not-an-id', pastSlot._id.toString(), inactiveSlot._id.toString()]) {
        const sRes = createMockRes();
        await OrderController.getCheckoutSummary(
          {
            user: { id: customer._id.toString(), role: 'CUSTOMER' },
            body: { addressId: address._id.toString(), deliverySlotId: badSlotId },
          },
          sRes,
          (err) => { throw err; }
        );
        assert.strictEqual(sRes.statusCode, 400);

        const pRes = createMockRes();
        await OrderController.placeOrder(
          {
            user: { id: customer._id.toString(), role: 'CUSTOMER' },
            headers: {},
            body: {
              addressId: address._id.toString(),
              deliverySlotId: badSlotId,
              paymentMethod: 'COD',
            },
          },
          pRes,
          (err) => { throw err; }
        );
        assert.strictEqual(pRes.statusCode, 400);
      }
    });

    await test('4. Transaction rollback (failed coupon) does not leave tomorrow inventory reserved', async () => {
      await Cart.findOneAndUpdate(
        { user: customer._id },
        { $set: { items: [{ product: product._id, quantity: 1 }] } },
        { upsert: true }
      );

      const beforeInv = await DailyInventory.findOne({ product: product._id, serviceDate: tomorrowStr }).lean();

      const placeRes = createMockRes();
      await OrderController.placeOrder(
        {
          user: { id: customer._id.toString(), role: 'CUSTOMER' },
          headers: {},
          body: {
            addressId: address._id.toString(),
            deliverySlotId: tomorrowSlot._id.toString(),
            couponCode: 'NONEXISTENT_COUPON_ROLLBACK',
            paymentMethod: 'COD',
          },
        },
        placeRes,
        (err) => { throw err; }
      );

      assert.strictEqual(placeRes.statusCode, 400);
      const afterInv = await DailyInventory.findOne({ product: product._id, serviceDate: tomorrowStr }).lean();
      assert.strictEqual(afterInv.reservedQuantity, beforeInv.reservedQuantity);
    });

    await test('5. Order cancellation releases inventory for tomorrow service date (not today)', async () => {
      const orderId = createdOrderIds[0];
      const cancelRes = createMockRes();
      await OrderController.cancelOrder(
        {
          user: { id: customer._id.toString(), role: 'CUSTOMER' },
          params: { id: orderId.toString() },
          body: { reason: 'Testing tomorrow inventory release' },
        },
        cancelRes,
        (err) => { throw err; }
      );

      assert.strictEqual(cancelRes.statusCode, 200);
      const tomorrowInv = await DailyInventory.findOne({ product: product._id, serviceDate: tomorrowStr }).lean();
      const todayInv = await DailyInventory.findOne({ product: product._id, serviceDate: todayStr }).lean();
      assert.strictEqual(tomorrowInv.reservedQuantity, 0, 'Tomorrow inventory must be released on cancellation');
      assert.strictEqual(todayInv.reservedQuantity, 0, 'Today inventory must remain untouched');
    });

    console.log(`\nNext-Day Slot & Inventory Summary: ${passed}/${total} passed\n`);
  } finally {
    if (createdOrderIds.length > 0) {
      await Order.deleteMany({ _id: { $in: createdOrderIds } });
    }
    if (customer) {
      await Cart.deleteMany({ user: customer._id });
      await Address.deleteMany({ user: customer._id });
      await User.deleteOne({ _id: customer._id });
    }
    if (product) {
      await DailyInventory.deleteMany({ product: product._id });
      await Product.deleteOne({ _id: product._id });
    }
    if (tomorrowOnlyHiddenToday) {
      await DailyInventory.deleteMany({ product: tomorrowOnlyHiddenToday._id });
      await Product.deleteOne({ _id: tomorrowOnlyHiddenToday._id });
    }
    if (category) await Category.deleteOne({ _id: category._id });
    if (zone) await DeliveryZone.deleteOne({ _id: zone._id });
    await DeliverySlot.deleteMany({ _id: { $in: [tomorrowSlot?._id, pastSlot?._id, inactiveSlot?._id].filter(Boolean) } });
    await DailyMenu.deleteMany({ date: { $in: [todayStr, tomorrowStr] } });
    await mongoose.connection.close(false);
  }
}

runTests()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));

process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const crypto = require('crypto');
const mongoose = require('mongoose');

const connectDB = require('../app/config/db');
const { redisClient } = require('../app/config/redis');
const { User, Order, Notification } = require('../app/models');
const { EmailService, setZeptoMailFetch } = require('../app/utils/email');
const NotificationDispatcher = require('../app/utils/notificationDispatcher');
const OrderOperationsController = require('../app/controllers/orderOperationsController');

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
  console.log('   BENTO BABU — DELIVERY OTP EMAIL (ZOHO) TEST SUITE            ');
  console.log('================================================================\n');

  await connectDB();

  const ts = Date.now();
  const custEmail = `otp_cust_${ts}@example.com`;
  const riderEmail = `otp_rider_${ts}@example.com`;
  let custUser = null;
  let noEmailUser = null;
  let riderUser = null;
  let order1 = null;
  let orderNoEmail = null;

  const sentPayloads = [];
  let failZeptoNext = false;

  EmailService.resetProvider();
  process.env.EMAIL_PROVIDER = 'zoho';
  process.env.ZOHO_ZEPTOMAIL_API_KEY = 'Zoho-enczapikey test-key';
  process.env.ZOHO_ZEPTOMAIL_FROM_EMAIL = 'verify@bentobabu.com';
  setZeptoMailFetch(async (_url, options) => {
    if (failZeptoNext) {
      failZeptoNext = false;
      return {
        ok: false,
        status: 502,
        text: async () => JSON.stringify({ error: { code: 'TEST_FAIL', message: 'Simulated Zoho outage' } }),
      };
    }
    const body = JSON.parse(options.body);
    sentPayloads.push(body);
    return {
      ok: true,
      status: 201,
      text: async () => JSON.stringify({ data: [{ message_id: `zoho_deliv_${Date.now()}` }] }),
    };
  });

  try {
    custUser = await User.create({
      name: 'OTP Customer',
      email: custEmail,
      phone: `9${String(ts).slice(-9)}`,
      password: 'Password@123',
      role: 'CUSTOMER',
      isActive: true,
    });

    noEmailUser = await User.create({
      name: 'No Email Customer',
      email: `temp_noemail_${ts}@example.com`,
      phone: `8${String(ts).slice(-9)}`,
      password: 'Password@123',
      role: 'CUSTOMER',
      isActive: true,
    });
    await User.updateOne({ _id: noEmailUser._id }, { $unset: { email: 1 } });

    riderUser = await User.create({
      name: 'OTP Rider',
      email: riderEmail,
      phone: `7${String(ts).slice(-9)}`,
      password: 'Password@123',
      role: 'DELIVERY',
      isActive: true,
    });

    const plainOtp = '482913';
    const otpHash = crypto.createHash('sha256').update(plainOtp).digest('hex');

    order1 = await Order.create({
      orderNumber: `BB-OTP-${ts}`,
      user: custUser._id,
      assignedDeliveryPartner: riderUser._id,
      orderStatus: 'RIDER_ACCEPTED',
      deliveryOTP: otpHash,
      deliveryOtpCode: plainOtp,
      deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      items: [{ product: new mongoose.Types.ObjectId(), productName: 'Bento Bowl', quantity: 1, unitPrice: 299, subtotal: 299 }],
      itemTotal: 299,
      grandTotal: 299,
      paymentMethod: 'COD',
      deliveryAddress: {
        fullName: 'OTP Customer',
        phone: custUser.phone,
        addressLine: '12 Lake Road',
        city: 'Barrackpore',
        state: 'West Bengal',
        pincode: '700122',
      },
    });

    // 1. Before pickup (RIDER_ACCEPTED), no OUT_FOR_DELIVERY email has been sent
    assert.strictEqual(sentPayloads.length, 0, 'No email should be sent before pickup');
    console.log('✅ [PASS] 1. No delivery OTP email sent before pickup');

    // 2. Rider confirms pickup -> transitions to PICKED_UP and sends existing OTP via Zoho
    const pickupReq = {
      params: { id: order1._id.toString() },
      user: { id: riderUser._id.toString(), role: 'DELIVERY' },
      body: { status: 'OUT_FOR_DELIVERY' },
      app: { get: () => null },
    };
    const pickupRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(pickupReq, pickupRes, (err) => {
      if (err) throw err;
    });
    assert.strictEqual(pickupRes.statusCode, 200);

    // Wait for async fire-and-forget NotificationDispatcher.dispatch inside updateDeliveryStatus
    for (let i = 0; i < 50 && sentPayloads.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.strictEqual(sentPayloads.length, 1, 'Exactly 1 OUT_FOR_DELIVERY email must be sent on pickup');
    assert.strictEqual(sentPayloads[0].to[0].email_address.address, custEmail);
    assert.ok(sentPayloads[0].htmlbody.includes(plainOtp), 'Email HTML must include exact existing delivery OTP');
    assert.ok(sentPayloads[0].htmlbody.includes(order1.orderNumber), 'Email HTML must include order number');
    assert.ok(
      sentPayloads[0].htmlbody.includes('do not share this OTP with anyone before receiving your parcel'),
      'Email HTML must include security warning'
    );
    const sentNotif = await Notification.findOne({ order: order1._id, channel: 'EMAIL', eventType: 'OUT_FOR_DELIVERY' }).lean();
    assert.ok(sentNotif && !sentNotif.message.includes(plainOtp), 'Sent Notification.message must not persist plaintext OTP');
    console.log('✅ [PASS] 2. Existing delivery OTP sent to registered customer email on pickup');

    // 3. Repeated pickup / repeated dispatch does not send duplicate email
    const repeatRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(pickupReq, repeatRes, (err) => {
      if (err) throw err;
    });
    assert.strictEqual(repeatRes.statusCode, 400);

    await NotificationDispatcher.dispatch({
      userId: custUser._id,
      orderId: order1._id,
      eventType: 'OUT_FOR_DELIVERY',
      metadata: { orderNumber: order1.orderNumber, deliveryOtp: plainOtp },
    });
    assert.strictEqual(sentPayloads.length, 1, 'Idempotency must prevent duplicate delivery OTP emails');
    console.log('✅ [PASS] 3. Duplicate pickup/dispatch prevented from sending duplicate email');

    // 4. Email provider failure does not undo pickup and schedules retry
    const order2 = await Order.create({
      orderNumber: `BB-FAIL-${ts}`,
      user: custUser._id,
      assignedDeliveryPartner: riderUser._id,
      orderStatus: 'RIDER_ACCEPTED',
      deliveryOTP: otpHash,
      deliveryOtpCode: plainOtp,
      deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      items: [{ product: new mongoose.Types.ObjectId(), productName: 'Bento Bowl', quantity: 1, unitPrice: 299, subtotal: 299 }],
      itemTotal: 299,
      grandTotal: 299,
      paymentMethod: 'COD',
      deliveryAddress: {
        fullName: 'OTP Customer',
        phone: custUser.phone,
        addressLine: '12 Lake Road',
        city: 'Barrackpore',
        state: 'West Bengal',
        pincode: '700122',
      },
    });
    failZeptoNext = true;
    const failRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(
      {
        params: { id: order2._id.toString() },
        user: { id: riderUser._id.toString(), role: 'DELIVERY' },
        body: { status: 'OUT_FOR_DELIVERY' },
        app: { get: () => null },
      },
      failRes,
      (err) => {
        if (err) throw err;
      }
    );
    assert.strictEqual(failRes.statusCode, 200, 'Pickup must succeed even if email provider fails');
    let failedNotif = null;
    for (let i = 0; i < 50; i++) {
      failedNotif = await Notification.findOne({ order: order2._id, channel: 'EMAIL', eventType: 'OUT_FOR_DELIVERY' }).lean();
      if (failedNotif && failedNotif.status === 'FAILED') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(failedNotif && failedNotif.status === 'FAILED' && failedNotif.nextRetryAt, 'Failed email must be queued for retry');
    assert.ok(!failedNotif.message.includes(plainOtp), 'Plaintext OTP must NEVER be persisted in Notification.message');

    // 4b. Retry succeeds when order is eligible and OTP is unexpired, rebuilding HTML with OTP
    const sentBeforeRetry = sentPayloads.length;
    const retried = await NotificationDispatcher.retry(failedNotif._id.toString());
    assert.strictEqual(retried.status, 'SENT');
    assert.strictEqual(sentPayloads.length, sentBeforeRetry + 1);
    assert.ok(sentPayloads[sentPayloads.length - 1].htmlbody.includes(plainOtp), 'Retried email must include rebuilt OTP');

    // 4c. Retry fails safely without sending when OTP is expired
    await Order.updateOne(
      { _id: order2._id },
      { $set: { deliveryOtpExpiresAt: new Date(Date.now() - 60 * 1000) } }
    );
    await Notification.updateOne(
      { _id: failedNotif._id },
      { $set: { status: 'FAILED', attempts: 1 } }
    );
    const sentBeforeExpiredRetry = sentPayloads.length;
    const expiredRetry = await NotificationDispatcher.retry(failedNotif._id.toString());
    assert.strictEqual(expiredRetry.status, 'FAILED');
    assert.strictEqual(sentPayloads.length, sentBeforeExpiredRetry, 'Expired OTP retry must not send email');

    await Notification.deleteMany({ order: order2._id }).catch(() => {});
    await Order.deleteOne({ _id: order2._id }).catch(() => {});
    console.log('✅ [PASS] 4. Provider failure, redacted Notification.message, and valid/expired retry verified');

    // 5. Missing customer email handled safely without throwing
    orderNoEmail = await Order.create({
      orderNumber: `BB-NOEMAIL-${ts}`,
      user: noEmailUser._id,
      assignedDeliveryPartner: riderUser._id,
      orderStatus: 'RIDER_ACCEPTED',
      deliveryOTP: otpHash,
      deliveryOtpCode: plainOtp,
      deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      items: [{ product: new mongoose.Types.ObjectId(), productName: 'Bento Bowl', quantity: 1, unitPrice: 299, subtotal: 299 }],
      itemTotal: 299,
      grandTotal: 299,
      paymentMethod: 'COD',
      deliveryAddress: {
        fullName: 'No Email Customer',
        phone: noEmailUser.phone,
        addressLine: '12 Lake Road',
        city: 'Barrackpore',
        state: 'West Bengal',
        pincode: '700122',
      },
    });
    const sentBeforeNoEmail = sentPayloads.length;
    const noEmailRes = await NotificationDispatcher.dispatch({
      userId: noEmailUser._id,
      orderId: orderNoEmail._id,
      order: orderNoEmail,
      eventType: 'OUT_FOR_DELIVERY',
      metadata: { orderNumber: orderNoEmail.orderNumber, deliveryOtp: plainOtp },
    });
    assert.strictEqual(noEmailRes.success, true);
    assert.strictEqual(sentPayloads.length, sentBeforeNoEmail, 'Missing email must not attempt email send');
    console.log('✅ [PASS] 5. Missing customer email handled safely');

    // 6. Existing OTP verification still works after pickup
    const deliverRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(
      {
        params: { id: order1._id.toString() },
        user: { id: riderUser._id.toString(), role: 'DELIVERY' },
        body: { status: 'DELIVERED', otp: plainOtp },
        app: { get: () => null },
      },
      deliverRes,
      (err) => {
        if (err) throw err;
      }
    );
    assert.strictEqual(deliverRes.statusCode, 200, 'Existing delivery OTP must still verify delivery');
    console.log('✅ [PASS] 6. Existing delivery OTP verification remains unchanged');

    console.log('\nALL DELIVERY OTP EMAIL TESTS PASSED\n');
  } finally {
    EmailService.resetProvider();
    setZeptoMailFetch(undefined);
    if (order1) {
      await Notification.deleteMany({ order: order1._id }).catch(() => {});
      await Order.deleteOne({ _id: order1._id }).catch(() => {});
    }
    if (orderNoEmail) {
      await Notification.deleteMany({ order: orderNoEmail._id }).catch(() => {});
      await Order.deleteOne({ _id: orderNoEmail._id }).catch(() => {});
    }
    if (custUser) await User.deleteOne({ _id: custUser._id }).catch(() => {});
    if (noEmailUser) await User.deleteOne({ _id: noEmailUser._id }).catch(() => {});
    if (riderUser) await User.deleteOne({ _id: riderUser._id }).catch(() => {});
    if (redisClient && redisClient.isOpen) {
      await redisClient.quit().catch(() => {});
    }
    await mongoose.disconnect();
  }
  process.exit(0);
}

runTests().catch((err) => {
  console.error('DELIVERY OTP EMAIL TEST FAILURE:', err);
  process.exit(1);
});

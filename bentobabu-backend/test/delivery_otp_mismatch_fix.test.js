process.env.NODE_ENV = 'test';
process.env.EMAIL_PROVIDER = 'zoho';
process.env.ZOHO_ZEPTOMAIL_API_KEY = 'Zoho-enczapikey test-key';
process.env.ZOHO_ZEPTOMAIL_FROM_EMAIL = 'verify@bentobabu.com';
process.env.DELIVERY_OTP_REQUIRED = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

const redisConfig = require('../app/config/redis');
redisConfig.redisDelPattern = async () => 0;

const { Order, User, Notification, DeliveryPartnerPresence, CancellationRequest } = require('../app/models');
const { EmailService, setZeptoMailFetch } = require('../app/utils/email');
const NotificationDispatcher = require('../app/utils/notificationDispatcher');
const OrderController = require('../app/controllers/orderController');
const OrderOperationsController = require('../app/controllers/orderOperationsController');
const AdminOrderController = require('../app/controllers/adminOrderController');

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

function makeChain(value) {
  const chain = {
    select() { return chain; },
    populate() { return chain; },
    sort() { return chain; },
    lean() { return chain; },
    session() { return chain; },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
  return chain;
}

test('NotificationDispatcher.dispatch fetches authoritative Order.deliveryOtpCode, preserves IN_APP for initial dispatch, redacts Notification.message, and deduplicates repeat OUT_FOR_DELIVERY events', async () => {
  const origOrderFindById = Order.findById;
  const origUserFindById = User.findById;
  const origNotifFindOne = Notification.findOne;
  const origNotifFindOneAndUpdate = Notification.findOneAndUpdate;
  const origNotifCreate = Notification.create;

  const userId = new mongoose.Types.ObjectId();
  const orderId = new mongoose.Types.ObjectId();
  const sentEmails = [];
  const createdEmailRecords = [];
  const inAppUpserts = [];
  const storedNotifs = new Map();

  EmailService.resetProvider();
  setZeptoMailFetch(async (_url, options) => {
    sentEmails.push(JSON.parse(options.body));
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [{ message_id: 'msg-1' }] }),
    };
  });

  User.findById = () => makeChain({
    _id: userId,
    name: 'Test Customer',
    email: 'customer@example.com',
    phone: '9876543210',
    notificationPreferences: { email: true, inApp: true, whatsapp: false },
  });

  // Authoritative DB order has leading-zero OTP '042819' (newer than stale metadata '999999')
  Order.findById = () => makeChain({
    _id: orderId,
    orderNumber: 'BB-LEADZERO',
    user: userId,
    orderStatus: 'PICKED_UP',
    deliveryOtpCode: '042819',
    deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    grandTotal: 250,
    items: [],
  });

  Notification.findOne = async ({ idempotencyKey }) => storedNotifs.get(idempotencyKey) || null;
  Notification.findOneAndUpdate = async (filter) => {
    if (String(filter.idempotencyKey || '').startsWith('inapp_')) {
      inAppUpserts.push(filter.idempotencyKey);
    }
    return { _id: new mongoose.Types.ObjectId(), idempotencyKey: filter.idempotencyKey };
  };
  Notification.create = async (doc) => {
    const rec = {
      ...doc,
      async save() {
        storedNotifs.set(doc.idempotencyKey, this);
        return this;
      },
    };
    storedNotifs.set(doc.idempotencyKey, rec);
    createdEmailRecords.push(rec);
    return rec;
  };

  try {
    // 1. Initial OUT_FOR_DELIVERY dispatch -> sends authoritative '042819' AND creates IN_APP
    await NotificationDispatcher.dispatch({
      userId,
      orderId,
      order: { _id: orderId, orderNumber: 'BB-LEADZERO', user: userId, grandTotal: 250, items: [] },
      eventType: 'OUT_FOR_DELIVERY',
      metadata: { orderNumber: 'BB-LEADZERO', deliveryOtp: '999999' },
    });

    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].htmlbody, /042819/);
    assert.doesNotMatch(sentEmails[0].htmlbody, /999999/);
    assert.equal(inAppUpserts.length, 1);
    assert.equal(createdEmailRecords.length, 1);
    assert.equal(createdEmailRecords[0].message.includes('042819'), false);
    assert.equal(JSON.stringify(createdEmailRecords[0].metadata).includes('042819'), false);

    // 2. Duplicate OUT_FOR_DELIVERY dispatch -> blocked by idempotency, no second email sent
    await NotificationDispatcher.dispatch({
      userId,
      orderId,
      order: { _id: orderId, orderNumber: 'BB-LEADZERO', user: userId, grandTotal: 250, items: [] },
      eventType: 'OUT_FOR_DELIVERY',
      metadata: { orderNumber: 'BB-LEADZERO', deliveryOtp: '042819' },
    });

    assert.equal(sentEmails.length, 1);
  } finally {
    Order.findById = origOrderFindById;
    User.findById = origUserFindById;
    Notification.findOne = origNotifFindOne;
    Notification.findOneAndUpdate = origNotifFindOneAndUpdate;
    Notification.create = origNotifCreate;
  }
});

test('NotificationDispatcher.dispatch fails closed for OUT_FOR_DELIVERY on DB error, missing order, null OTP, expired OTP, or DELIVERED status (never uses metadata fallback)', async () => {
  const origOrderFindById = Order.findById;
  const origUserFindById = User.findById;
  const origNotifCreate = Notification.create;
  const origNotifFindOneAndUpdate = Notification.findOneAndUpdate;

  const userId = new mongoose.Types.ObjectId();
  const orderId = new mongoose.Types.ObjectId();
  const sentEmails = [];
  let createdNotifCount = 0;

  EmailService.resetProvider();
  setZeptoMailFetch(async (_url, options) => {
    sentEmails.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ message_id: 'bad' }] }) };
  });

  User.findById = () => makeChain({
    _id: userId,
    name: 'Test Customer',
    email: 'customer@example.com',
    phone: '9876543210',
    notificationPreferences: { email: true, inApp: true, whatsapp: false },
  });
  Notification.create = async (doc) => {
    createdNotifCount += 1;
    return { ...doc, async save() { return this; } };
  };
  Notification.findOneAndUpdate = async () => {
    createdNotifCount += 1;
    return {};
  };

  async function runDispatchWithStaleFallback() {
    return NotificationDispatcher.dispatch({
      userId,
      orderId,
      order: {
        _id: orderId,
        orderNumber: 'BB-FAILCLOSED',
        user: userId,
        deliveryOtpCode: '888888',
        grandTotal: 200,
        items: [],
      },
      eventType: 'OUT_FOR_DELIVERY',
      metadata: { orderNumber: 'BB-FAILCLOSED', deliveryOtp: '777777' },
    });
  }

  try {
    // 1. MongoDB lookup failure
    Order.findById = () => ({
      select() { return this; },
      lean() { return Promise.reject(new Error('DB connection error')); },
    });
    const dbErrRes = await runDispatchWithStaleFallback();
    assert.equal(dbErrRes.success, false);

    // 2. Missing order
    Order.findById = () => makeChain(null);
    const missingRes = await runDispatchWithStaleFallback();
    assert.equal(missingRes.success, false);

    // 3. Null OTP
    Order.findById = () => makeChain({
      _id: orderId,
      orderStatus: 'PICKED_UP',
      deliveryOtpCode: null,
      deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    const nullOtpRes = await runDispatchWithStaleFallback();
    assert.equal(nullOtpRes.success, false);

    // 4. Expired OTP
    Order.findById = () => makeChain({
      _id: orderId,
      orderStatus: 'OUT_FOR_DELIVERY',
      deliveryOtpCode: '123456',
      deliveryOtpExpiresAt: new Date(Date.now() - 1000),
    });
    const expRes = await runDispatchWithStaleFallback();
    assert.equal(expRes.success, false);

    // 5. DELIVERED order
    Order.findById = () => makeChain({
      _id: orderId,
      orderStatus: 'DELIVERED',
      deliveryOtpCode: '123456',
      deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    const deliveredRes = await runDispatchWithStaleFallback();
    assert.equal(deliveredRes.success, false);

    assert.equal(sentEmails.length, 0);
    assert.equal(createdNotifCount, 0);
  } finally {
    Order.findById = origOrderFindById;
    User.findById = origUserFindById;
    Notification.create = origNotifCreate;
    Notification.findOneAndUpdate = origNotifFindOneAndUpdate;
  }
});

test('NotificationDispatcher.dispatch with emailOnly: true sends OTP email without creating IN_APP or WHATSAPP notifications', async () => {
  const origOrderFindById = Order.findById;
  const origUserFindById = User.findById;
  const origNotifFindOne = Notification.findOne;
  const origNotifFindOneAndUpdate = Notification.findOneAndUpdate;
  const origNotifCreate = Notification.create;

  const userId = new mongoose.Types.ObjectId();
  const orderId = new mongoose.Types.ObjectId();
  const sentEmails = [];
  const inAppOrWaCalls = [];

  EmailService.resetProvider();
  setZeptoMailFetch(async (_url, options) => {
    sentEmails.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ message_id: 'email-only-1' }] }) };
  });

  User.findById = () => makeChain({
    _id: userId,
    name: 'Test Customer',
    email: 'customer@example.com',
    phone: '9876543210',
    notificationPreferences: { email: true, inApp: true, whatsapp: true },
  });

  Order.findById = () => makeChain({
    _id: orderId,
    orderNumber: 'BB-EMAILONLY',
    user: userId,
    orderStatus: 'PICKED_UP',
    deliveryOtpCode: '543210',
    deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    grandTotal: 300,
    items: [],
  });

  Notification.findOne = async () => null;
  Notification.findOneAndUpdate = async (filter) => {
    inAppOrWaCalls.push(filter);
    return {};
  };
  Notification.create = async (doc) => {
    if (doc.channel !== 'EMAIL') inAppOrWaCalls.push(doc);
    return { ...doc, async save() { return this; } };
  };

  try {
    const res = await NotificationDispatcher.dispatch({
      userId,
      orderId,
      order: { _id: orderId, orderNumber: 'BB-EMAILONLY', user: userId, grandTotal: 300, items: [] },
      eventType: 'OUT_FOR_DELIVERY',
      metadata: {
        orderNumber: 'BB-EMAILONLY',
        emailOnly: true,
        idempotencySuffix: '_reassign_12345',
      },
    });

    assert.equal(res.success, true);
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].htmlbody, /543210/);
    assert.equal(inAppOrWaCalls.length, 0);
  } finally {
    Order.findById = origOrderFindById;
    User.findById = origUserFindById;
    Notification.findOne = origNotifFindOne;
    Notification.findOneAndUpdate = origNotifFindOneAndUpdate;
    Notification.create = origNotifCreate;
  }
});

test('Email OTP matches website getOrderById OTP, verifies via updateDeliveryStatus, preserves leading zeros, and rejects outdated/expired OTPs', async () => {
  const origOrderFindById = Order.findById;
  const origOrderFindOne = Order.findOne;
  const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
  const origCancelFindOne = CancellationRequest.findOne;
  const origPresenceFindOne = DeliveryPartnerPresence.findOne;
  const origPresenceFindOneAndUpdate = DeliveryPartnerPresence.findOneAndUpdate;

  const userId = new mongoose.Types.ObjectId();
  const riderId = new mongoose.Types.ObjectId();
  const orderId = new mongoose.Types.ObjectId();

  const plainOtp = '042819';
  const otpHash = crypto.createHash('sha256').update(plainOtp).digest('hex');

  const orderDoc = {
    _id: orderId,
    orderNumber: 'BB-VERIFY-1',
    user: { _id: userId, name: 'Test Customer', email: 'c@example.com', phone: '9876543210' },
    assignedDeliveryPartner: riderId,
    orderStatus: 'PICKED_UP',
    deliveryOTP: otpHash,
    deliveryOtpCode: plainOtp,
    deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    failedOtpAttempts: 0,
    toObject() {
      return {
        _id: this._id,
        orderNumber: this.orderNumber,
        orderStatus: this.orderStatus,
        user: this.user,
      };
    },
    toJSON() {
      return this.toObject();
    },
  };

  Order.findOne = () => makeChain(orderDoc);
  Order.findById = () => makeChain(orderDoc);
  CancellationRequest.findOne = () => makeChain(null);
  DeliveryPartnerPresence.findOne = () => makeChain(null);
  DeliveryPartnerPresence.findOneAndUpdate = () => makeChain(null);
  Order.findOneAndUpdate = () => ({
    ...orderDoc,
    orderStatus: 'DELIVERED',
    deliveryOTP: null,
    deliveryOtpCode: null,
  });

  try {
    const websiteRes = createMockRes();
    await OrderController.getOrderById(
      { params: { id: orderId.toString() }, user: { id: userId.toString(), role: 'CUSTOMER' } },
      websiteRes,
      (e) => { throw e; }
    );
    assert.equal(websiteRes.statusCode, 200);
    assert.equal(websiteRes.body.data.deliveryOtp, '042819');

    const badRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(
      {
        params: { id: orderId.toString() },
        user: { id: riderId.toString(), role: 'DELIVERY' },
        body: { status: 'DELIVERED', otp: '111111' },
      },
      badRes,
      (e) => { throw e; }
    );
    assert.equal(badRes.statusCode, 400);
    assert.match(badRes.body.message, /Invalid delivery OTP/i);

    orderDoc.deliveryOtpExpiresAt = new Date(Date.now() - 1000);
    const expRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(
      {
        params: { id: orderId.toString() },
        user: { id: riderId.toString(), role: 'DELIVERY' },
        body: { status: 'DELIVERED', otp: plainOtp },
      },
      expRes,
      (e) => { throw e; }
    );
    assert.equal(expRes.statusCode, 400);
    assert.match(expRes.body.message, /expired/i);

    orderDoc.deliveryOtpExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const okRes = createMockRes();
    await OrderOperationsController.updateDeliveryStatus(
      {
        params: { id: orderId.toString() },
        user: { id: riderId.toString(), role: 'DELIVERY' },
        body: { status: 'DELIVERED', otp: plainOtp },
      },
      okRes,
      (e) => { throw e; }
    );
    assert.equal(okRes.statusCode, 200);
  } finally {
    Order.findById = origOrderFindById;
    Order.findOne = origOrderFindOne;
    Order.findOneAndUpdate = origOrderFindOneAndUpdate;
    CancellationRequest.findOne = origCancelFindOne;
    DeliveryPartnerPresence.findOne = origPresenceFindOne;
    DeliveryPartnerPresence.findOneAndUpdate = origPresenceFindOneAndUpdate;
  }
});

test('AdminOrderController.assignDeliveryPartner dispatches emailOnly OUT_FOR_DELIVERY alongside ORDER_REASSIGNED, and NotificationDispatcher.retry uses current OTP', async () => {
  const origStartSession = mongoose.startSession;
  const origOrderFindById = Order.findById;
  const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
  const origUserFindById = User.findById;
  const origPresenceFindOne = DeliveryPartnerPresence.findOne;
  const origPresenceFindOneAndUpdate = DeliveryPartnerPresence.findOneAndUpdate;
  const origDispatch = NotificationDispatcher.dispatch;

  const orderId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const oldRiderId = new mongoose.Types.ObjectId();
  const newRiderId = new mongoose.Types.ObjectId();
  const dispatchedEvents = [];

  mongoose.startSession = async () => ({
    async withTransaction(fn) { return fn(null); },
    async endSession() {},
  });

  Order.findById = () => makeChain({
    _id: orderId,
    orderNumber: 'BB-REASSIGN',
    user: userId,
    orderStatus: 'PICKED_UP',
    assignedDeliveryPartner: oldRiderId,
  });

  User.findById = () => makeChain({
    _id: newRiderId,
    name: 'New Rider',
    phone: '9999999999',
    role: 'DELIVERY',
    isActive: true,
  });

  DeliveryPartnerPresence.findOne = () => makeChain({
    user: newRiderId,
    accountStatus: 'ACTIVE',
    availabilityStatus: 'ONLINE',
    currentOrderId: null,
    async save() { return this; },
  });
  DeliveryPartnerPresence.findOneAndUpdate = async () => ({ user: newRiderId });

  Order.findOneAndUpdate = async (_q, updateOps) => ({
    _id: orderId,
    orderNumber: 'BB-REASSIGN',
    user: userId,
    orderStatus: 'PICKED_UP',
    assignedDeliveryPartner: newRiderId,
    deliveryOTP: updateOps.$set.deliveryOTP,
    deliveryOtpCode: updateOps.$set.deliveryOtpCode,
    deliveryOtpExpiresAt: updateOps.$set.deliveryOtpExpiresAt,
  });

  NotificationDispatcher.dispatch = async (payload) => {
    dispatchedEvents.push(payload);
    return { success: true };
  };

  try {
    const res = createMockRes();
    await AdminOrderController.assignDeliveryPartner(
      {
        params: { id: orderId.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'ADMIN' },
        body: { deliveryPartnerId: newRiderId.toString(), reassign: true },
      },
      res,
      (e) => { throw e; }
    );

    assert.equal(res.statusCode, 200);
    const reassignedEvent = dispatchedEvents.find((e) => e.eventType === 'ORDER_REASSIGNED');
    const outForDeliveryEvent = dispatchedEvents.find((e) => e.eventType === 'OUT_FOR_DELIVERY');
    const riderEvent = dispatchedEvents.find((e) => e.eventType === 'DELIVERY_ASSIGNMENT');

    assert.ok(reassignedEvent, 'Must preserve ORDER_REASSIGNED notification');
    assert.ok(riderEvent, 'Must preserve DELIVERY_ASSIGNMENT notification');
    assert.ok(outForDeliveryEvent, 'Must dispatch OUT_FOR_DELIVERY email on reassignment');
    assert.equal(outForDeliveryEvent.metadata.emailOnly, true);
    assert.match(outForDeliveryEvent.metadata.idempotencySuffix, /^_reassign_/);
  } finally {
    mongoose.startSession = origStartSession;
    Order.findById = origOrderFindById;
    Order.findOneAndUpdate = origOrderFindOneAndUpdate;
    User.findById = origUserFindById;
    DeliveryPartnerPresence.findOne = origPresenceFindOne;
    DeliveryPartnerPresence.findOneAndUpdate = origPresenceFindOneAndUpdate;
    NotificationDispatcher.dispatch = origDispatch;
  }

  // NotificationDispatcher.retry rebuilds with current OTP and rejects expired OTP
  const origRetryOrderFindById = Order.findById;
  const origRetryUserFindById = User.findById;
  const origRetryNotifFindOneAndUpdate = Notification.findOneAndUpdate;
  const retriedPayloads = [];
  let activeRetryNotif = null;

  EmailService.resetProvider();
  setZeptoMailFetch(async (_url, options) => {
    retriedPayloads.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ message_id: 'retry-1' }] }) };
  });

  Notification.findOneAndUpdate = async () => activeRetryNotif;
  User.findById = () => makeChain({ _id: userId, name: 'Test Customer', email: 'c@example.com' });
  Order.findById = () => makeChain({
    _id: orderId,
    orderNumber: 'BB-REASSIGN',
    orderStatus: 'PICKED_UP',
    deliveryOtpCode: '654321',
    deliveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    grandTotal: 200,
    items: [],
  });

  try {
    const notifDoc = {
      _id: new mongoose.Types.ObjectId(),
      channel: 'EMAIL',
      eventType: 'OUT_FOR_DELIVERY',
      order: orderId,
      user: userId,
      recipient: 'c@example.com',
      subject: 'Out for delivery',
      message: 'Your bento box for order #BB-REASSIGN is out for delivery. Delivery verification email dispatched.',
      status: 'FAILED',
      attempts: 1,
      maxAttempts: 3,
      metadata: { orderNumber: 'BB-REASSIGN' },
      async save() { return this; },
    };

    activeRetryNotif = notifDoc;
    await NotificationDispatcher.retry(notifDoc);
    assert.equal(notifDoc.status, 'SENT');
    assert.equal(retriedPayloads.length, 1);
    assert.match(retriedPayloads[0].htmlbody, /654321/);

    Order.findById = () => makeChain({
      _id: orderId,
      orderNumber: 'BB-REASSIGN',
      orderStatus: 'PICKED_UP',
      deliveryOtpCode: '654321',
      deliveryOtpExpiresAt: new Date(Date.now() - 1000),
    });
    const expiredNotif = { ...notifDoc, status: 'FAILED', attempts: 1, async save() { return this; } };
    activeRetryNotif = expiredNotif;
    await NotificationDispatcher.retry(expiredNotif);
    assert.equal(expiredNotif.status, 'FAILED');
    assert.equal(retriedPayloads.length, 1);
  } finally {
    Order.findById = origRetryOrderFindById;
    User.findById = origRetryUserFindById;
    Notification.findOneAndUpdate = origRetryNotifFindOneAndUpdate;
  }
});

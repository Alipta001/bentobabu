process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const connectDB = require('../app/config/db');
const redisConfig = require('../app/config/redis');
const { User, RefreshSession } = require('../app/models');
const AuthController = require('../app/controllers/authController');

function createMockRes() {
  const cookies = {};
  const res = {
    statusCode: 200,
    data: null,
    cookies,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
    cookie(name, val, opts) {
      cookies[name] = { val, opts };
    },
    clearCookie() {},
  };
  return res;
}

async function callLogin(body, headers = {}) {
  const req = { body, headers };
  const res = createMockRes();
  await AuthController.login(req, res, (err) => {
    if (err) throw err;
  });
  return res;
}

async function runTests() {
  console.log('\n================================================================');
  console.log('   BENTO BABU — CUSTOMER UNREGISTERED LOGIN TEST SUITE          ');
  console.log('================================================================\n');

  await connectDB();

  const ts = Date.now();
  const unregisteredEmail = `unreg_${ts}@example.com`;
  const customerEmail = `reg_cust_${ts}@example.com`;
  const password = 'ValidPassword@123';
  let customerUser = null;

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    customerUser = await User.create({
      name: 'Registered Customer',
      email: customerEmail,
      phone: `9${String(ts).slice(-9)}`,
      password: hashedPassword,
      role: 'CUSTOMER',
      isActive: true,
      isEmailVerified: true,
      isPhoneVerified: true,
    });

    // 1. Unregistered customer receives registration prompt and no cookies/account created
    const resUnregCust = await callLogin(
      { identifier: unregisteredEmail, email: unregisteredEmail, password },
      { 'x-auth-context': 'customer' }
    );
    assert.strictEqual(resUnregCust.statusCode, 401);
    assert.strictEqual(resUnregCust.data.success, false);
    assert.strictEqual(resUnregCust.data.code, 'USER_NOT_REGISTERED');
    assert.strictEqual(
      resUnregCust.data.message,
      'You are not registered yet. Please create account first, then login.'
    );
    assert.strictEqual(Object.keys(resUnregCust.cookies).length, 0);
    assert.strictEqual(await User.countDocuments({ email: unregisteredEmail }), 0);
    console.log('✅ [PASS] 1. Unregistered customer receives registration prompt without auto-creating account or cookies');

    // 2. Admin / Delivery unregistered login remains unchanged
    const resUnregAdmin = await callLogin(
      { identifier: unregisteredEmail, email: unregisteredEmail, password },
      { 'x-auth-context': 'admin' }
    );
    assert.strictEqual(resUnregAdmin.statusCode, 401);
    assert.strictEqual(
      resUnregAdmin.data.message,
      'Invalid credentials. Please check your email/phone and password.'
    );
    console.log('✅ [PASS] 2. Admin unregistered login response remains unchanged');

    // 3. Registered customer with wrong password still gets invalid-credentials message
    const resWrongPass = await callLogin(
      { identifier: customerEmail, email: customerEmail, password: 'WrongPassword@999' },
      { 'x-auth-context': 'customer' }
    );
    assert.strictEqual(resWrongPass.statusCode, 401);
    assert.strictEqual(
      resWrongPass.data.message,
      'Invalid credentials. Please check your email/phone and password.'
    );
    console.log('✅ [PASS] 3. Registered customer with wrong password receives invalid-credentials message');

    // 4. Registered customer with correct password succeeds
    const resSuccess = await callLogin(
      { identifier: customerEmail, email: customerEmail, password },
      { 'x-auth-context': 'customer' }
    );
    assert.strictEqual(resSuccess.statusCode, 200);
    assert.strictEqual(resSuccess.data.success, true);
    assert.ok(resSuccess.cookies.bb_customer_access_token);
    assert.ok(resSuccess.cookies.bb_customer_refresh_token);
    console.log('✅ [PASS] 4. Registered customer with valid credentials logs in successfully');

    console.log('\nALL CUSTOMER UNREGISTERED LOGIN TESTS PASSED\n');
  } finally {
    await redisConfig.clearFailedLogin(unregisteredEmail).catch(() => {});
    await redisConfig.clearFailedLogin(customerEmail).catch(() => {});
    if (customerUser) {
      await RefreshSession.deleteMany({ user: customerUser._id }).catch(() => {});
      await User.deleteOne({ _id: customerUser._id }).catch(() => {});
    }
    if (redisConfig.redisClient && redisConfig.redisClient.isOpen) {
      await redisConfig.redisClient.quit().catch(() => {});
    }
    await mongoose.disconnect();
  }
  process.exit(0);
}

runTests().catch((err) => {
  console.error('CUSTOMER UNREGISTERED LOGIN TEST FAILURE:', err);
  process.exit(1);
});

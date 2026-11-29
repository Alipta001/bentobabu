process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const connectDB = require('../app/config/db');
const redisConfig = require('../app/config/redis');
const { User, PasswordResetChallenge, RefreshSession } = require('../app/models');
const AuthController = require('../app/controllers/authController');
const { EmailService, setZeptoMailFetch } = require('../app/utils/email');
const { setCachedAuthUser, getAuthUserCacheKey } = require('../app/services/authCacheService');

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    cookies: {},
    clearedCookies: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
    cookie(name, val) {
      this.cookies[name] = val;
      return this;
    },
    clearCookie(name) {
      this.clearedCookies.push(name);
      return this;
    },
  };
}

async function callCtrl(fn, body = {}) {
  const req = { body, headers: {}, cookies: {} };
  const res = createMockRes();
  await fn(req, res, (err) => {
    if (err) throw err;
  });
  return res;
}

function extractOtpFromZeptoPayload(payloadStr) {
  const parsed = JSON.parse(payloadStr);
  const text = parsed.textbody || parsed.htmlbody || '';
  const match = text.match(/\b(\d{6})\b/);
  return match ? match[1] : null;
}

async function runTests() {
  console.log('\n================================================================');
  console.log('   BENTO BABU — PASSWORD RESET (ZOHO MAIL + OTP) TEST SUITE     ');
  console.log('================================================================\n');

  await connectDB();
  await redisConfig.initRedis();
  assert.strictEqual(mongoose.connection.name, 'bentobabu_testing', 'Must run only on bentobabu_testing');

  const ts = Date.now();
  const custEmail = `pw_cust_${ts}@example.com`;
  const delivEmail = `pw_deliv_${ts}@example.com`;
  const adminEmail = `pw_admin_${ts}@example.com`;
  const kitchenEmail = `pw_kitchen_${ts}@example.com`;
  const oldPass = 'OldPassword@123';
  const newPass = 'NewStrongPass@456';

  let custUser = null;
  let delivUser = null;
  let adminUser = null;
  let kitchenUser = null;

  const sentEmails = [];
  let failZeptoNext = false;

  // Configure Zoho ZeptoMail provider with mock fetch (never sends real network emails in tests)
  process.env.ZOHO_ZEPTOMAIL_API_KEY = process.env.ZOHO_ZEPTOMAIL_API_KEY || 'test-zoho-key';
  EmailService.setProvider('zoho');
  setZeptoMailFetch(async (_url, opts) => {
    if (failZeptoNext) {
      failZeptoNext = false;
      return { ok: false, status: 502, text: async () => 'Simulated Zoho outage' };
    }
    const body = JSON.parse(opts.body);
    sentEmails.push({
      to: body.to?.[0]?.email_address?.address,
      subject: body.subject,
      otp: extractOtpFromZeptoPayload(opts.body),
    });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ request_id: `zoho_test_${Date.now()}` }),
    };
  });

  async function clearRateKeys(email, role) {
    if (!redisConfig.isRedisReady()) return;
    const client = redisConfig.getRedisClient();
    await client.del(
      `pwreset:cooldown:${role}:${email}`,
      `pwreset:req:${role}:${email}`,
      `pwreset:verify:fail:${role}:${email}`
    );
  }

  try {
    const oldHash = await bcrypt.hash(oldPass, 12);

    custUser = await User.create({
      name: 'Reset Customer',
      email: custEmail,
      phone: `81${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'CUSTOMER',
      isActive: true,
      isEmailVerified: true,
    });

    // Inactive delivery user (e.g. pending approval) must be able to reset password WITHOUT becoming active
    delivUser = await User.create({
      name: 'Reset Delivery',
      email: delivEmail,
      phone: `82${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'DELIVERY',
      isActive: false,
      isEmailVerified: true,
    });

    adminUser = await User.create({
      name: 'Reset Admin',
      email: adminEmail,
      phone: `83${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'ADMIN',
      isActive: true,
    });

    kitchenUser = await User.create({
      name: 'Reset Kitchen',
      email: kitchenEmail,
      phone: `84${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'KITCHEN',
      isActive: true,
    });

    await clearRateKeys(custEmail, 'CUSTOMER');
    await clearRateKeys(delivEmail, 'DELIVERY');
    await clearRateKeys(adminEmail, 'CUSTOMER');

    // 1. Unknown email & mismatched role return generic 200 without sending email
    const rUnknown = await callCtrl(AuthController.forgotPassword, {
      email: `unknown_${ts}@example.com`,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rUnknown.statusCode, 200);
    assert.strictEqual(rUnknown.data.data.maskedEmail, undefined, 'Backend must not return maskedEmail');
    assert.strictEqual(sentEmails.length, 0);

    const rCrossRole = await callCtrl(AuthController.forgotPassword, {
      email: delivEmail,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rCrossRole.statusCode, 200);
    assert.deepStrictEqual(rCrossRole.data, rUnknown.data, 'Cross-role response must be indistinguishable');
    assert.strictEqual(sentEmails.length, 0, 'DELIVERY email must not receive CUSTOMER recovery OTP');

    const rAdminGeneric = await callCtrl(AuthController.forgotPassword, {
      email: adminEmail,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rAdminGeneric.statusCode, 200);
    assert.deepStrictEqual(rAdminGeneric.data, rUnknown.data, 'Admin response must be indistinguishable');
    assert.strictEqual(sentEmails.length, 0, 'ADMIN must not receive recovery OTP');

    const rAdminExplicit = await callCtrl(AuthController.forgotPassword, {
      email: adminEmail,
      accountType: 'ADMIN',
    });
    assert.strictEqual(rAdminExplicit.statusCode, 400);
    const rKitchenExplicit = await callCtrl(AuthController.forgotPassword, {
      email: kitchenEmail,
      accountType: 'KITCHEN',
    });
    assert.strictEqual(rKitchenExplicit.statusCode, 400);
    console.log('PASS 1: Anti-enumeration, role separation, and ADMIN/KITCHEN blocks verified.');

    // 2. Zoho delivery failure returns indistinguishable 200 generic response and cleans up challenge
    failZeptoNext = true;
    await clearRateKeys(custEmail, 'CUSTOMER');
    const rZohoFail = await callCtrl(AuthController.forgotPassword, {
      email: custEmail,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rZohoFail.statusCode, 200);
    assert.deepStrictEqual(rZohoFail.data, rUnknown.data, 'Provider failure must not enumerate account existence');
    assert.strictEqual(
      await PasswordResetChallenge.countDocuments({ identifier: custEmail, accountType: 'CUSTOMER' }),
      0
    );

    // 3. CUSTOMER forgot-password -> sends 6-digit OTP via Zoho & enforces resend cooldown
    await clearRateKeys(custEmail, 'CUSTOMER');
    const rCustReq = await callCtrl(AuthController.forgotPassword, {
      email: `  ${custEmail.toUpperCase()}  `,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rCustReq.statusCode, 200);
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(sentEmails[0].to, custEmail);
    assert.strictEqual(sentEmails[0].subject, 'BentoBabu – Password Reset Verification Code');
    assert.match(sentEmails[0].otp, /^\d{6}$/);

    const rCooldown = await callCtrl(AuthController.forgotPassword, {
      email: custEmail,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rCooldown.statusCode, 429);
    console.log('PASS 2: Zoho failure handling, OTP email dispatch, and 60s resend cooldown verified.');

    // 4. Wrong OTP rejected & brute-force limit returns 429
    const rWrongOtp = await callCtrl(AuthController.verifyResetOtp, {
      email: custEmail,
      accountType: 'CUSTOMER',
      otp: '000000',
    });
    assert.strictEqual(rWrongOtp.statusCode, 400);

    // 5. Valid OTP returns resetToken and cannot be reused
    const otp1 = sentEmails[0].otp;
    const rVerify = await callCtrl(AuthController.verifyResetOtp, {
      email: custEmail,
      accountType: 'CUSTOMER',
      otp: otp1,
    });
    assert.strictEqual(rVerify.statusCode, 200);
    const resetToken1 = rVerify.data.data.resetToken;
    assert.ok(resetToken1 && resetToken1.length >= 32);

    const rReplayOtp = await callCtrl(AuthController.verifyResetOtp, {
      email: custEmail,
      accountType: 'CUSTOMER',
      otp: otp1,
    });
    assert.strictEqual(rReplayOtp.statusCode, 400, 'Consumed OTP cannot be reused');

    // 6. Expired OTP is rejected
    await PasswordResetChallenge.updateMany({ identifier: custEmail }, { $set: { otpConsumed: true } });
    await PasswordResetChallenge.create({
      user: custUser._id,
      identifier: custEmail,
      accountType: 'CUSTOMER',
      otpHash: '0'.repeat(64),
      otpExpiresAt: new Date(Date.now() - 10000),
      expiresAt: new Date(Date.now() + 60000),
    });
    const rExpiredOtp = await callCtrl(AuthController.verifyResetOtp, {
      email: custEmail,
      accountType: 'CUSTOMER',
      otp: '123456',
    });
    assert.strictEqual(rExpiredOtp.statusCode, 400);
    console.log('PASS 3: OTP verification, replay protection, and expiration verified.');

    // 7. Cross-role / wrong-account reset token rejected; password policy enforced
    const rCrossToken = await callCtrl(AuthController.resetPassword, {
      email: delivEmail,
      accountType: 'DELIVERY',
      resetToken: resetToken1,
      newPassword: newPass,
      confirmPassword: newPass,
    });
    assert.strictEqual(rCrossToken.statusCode, 400);

    const rMismatchPass = await callCtrl(AuthController.resetPassword, {
      email: custEmail,
      accountType: 'CUSTOMER',
      resetToken: resetToken1,
      newPassword: newPass,
      confirmPassword: 'DifferentPassword@1',
    });
    assert.strictEqual(rMismatchPass.statusCode, 400);

    // 8. Seed active RefreshSession + auth cache, then run CONCURRENT resetPassword calls -> only 1 succeeds
    await RefreshSession.create({
      user: custUser._id,
      tokenHash: `hash_${ts}`,
      expiresAt: new Date(Date.now() + 86400000),
    });
    await setCachedAuthUser(custUser);
    assert.ok(await redisConfig.redisGet(getAuthUserCacheKey(custUser._id.toString())));

    const [c1, c2] = await Promise.all([
      callCtrl(AuthController.resetPassword, {
        email: custEmail,
        accountType: 'CUSTOMER',
        resetToken: resetToken1,
        newPassword: newPass,
        confirmPassword: newPass,
      }),
      callCtrl(AuthController.resetPassword, {
        email: custEmail,
        accountType: 'CUSTOMER',
        resetToken: resetToken1,
        newPassword: newPass,
        confirmPassword: newPass,
      }),
    ]);
    const statuses = [c1.statusCode, c2.statusCode].sort();
    assert.deepStrictEqual(statuses, [200, 400], 'Concurrent resetPassword must allow only one atomic consumption');

    // Verify refresh session revoked & auth cache invalidated
    const activeSessions = await RefreshSession.countDocuments({ user: custUser._id, revokedAt: null });
    assert.strictEqual(activeSessions, 0, 'All refresh sessions must be revoked after password reset');
    assert.strictEqual(
      await redisConfig.redisGet(getAuthUserCacheKey(custUser._id.toString())),
      null,
      'Auth cache must be invalidated after password reset'
    );

    // 9. Old password fails login; new password succeeds login
    const rOldLogin = await callCtrl(AuthController.login, { email: custEmail, password: oldPass });
    assert.strictEqual(rOldLogin.statusCode, 401);
    const rNewLogin = await callCtrl(AuthController.login, { email: custEmail, password: newPass });
    assert.strictEqual(rNewLogin.statusCode, 200);
    console.log('PASS 4: Atomic reset-token consumption, session revocation, cache invalidation, and login verified.');

    // 10. DELIVERY partner reset preserves inactive status (never bypasses onboarding approval)
    await clearRateKeys(delivEmail, 'DELIVERY');
    const rDelivReq = await callCtrl(AuthController.forgotPassword, {
      email: delivEmail,
      accountType: 'DELIVERY',
    });
    assert.strictEqual(rDelivReq.statusCode, 200);
    const delivOtp = sentEmails[sentEmails.length - 1].otp;
    const rDelivVerify = await callCtrl(AuthController.verifyResetOtp, {
      email: delivEmail,
      accountType: 'DELIVERY',
      otp: delivOtp,
    });
    assert.strictEqual(rDelivVerify.statusCode, 200);
    const rDelivReset = await callCtrl(AuthController.resetPassword, {
      email: delivEmail,
      accountType: 'DELIVERY',
      resetToken: rDelivVerify.data.data.resetToken,
      newPassword: newPass,
      confirmPassword: newPass,
    });
    assert.strictEqual(rDelivReset.statusCode, 200);

    const reloadedDeliv = await User.findById(delivUser._id).select('+password').lean();
    assert.strictEqual(reloadedDeliv.isActive, false, 'Inactive delivery account must stay inactive after reset');
    assert.strictEqual(await bcrypt.compare(newPass, reloadedDeliv.password), true);

    // 11. Redis-offline concurrency & fallback: simultaneous forgotPassword, resend cooldown, and 5-attempt OTP cap
    await PasswordResetChallenge.deleteMany({ identifier: custEmail, accountType: 'CUSTOMER' });
    await PasswordResetChallenge.syncIndexes();
    await redisConfig.disconnectRedis();

    sentEmails.length = 0;
    const [rSim1, rSim2] = await Promise.all([
      callCtrl(AuthController.forgotPassword, { email: custEmail, accountType: 'CUSTOMER' }),
      callCtrl(AuthController.forgotPassword, { email: custEmail, accountType: 'CUSTOMER' }),
    ]);
    assert.strictEqual(rSim1.statusCode, 200);
    assert.strictEqual(rSim2.statusCode, 200);
    assert.strictEqual(sentEmails.length, 1, 'Simultaneous forgotPassword with Redis offline must send only 1 OTP email');
    assert.strictEqual(
      await PasswordResetChallenge.countDocuments({
        identifier: custEmail,
        accountType: 'CUSTOMER',
        otpConsumed: false,
        resetTokenConsumed: false,
      }),
      1
    );

    const rRedisDownCooldown = await callCtrl(AuthController.forgotPassword, {
      email: custEmail,
      accountType: 'CUSTOMER',
    });
    assert.strictEqual(rRedisDownCooldown.statusCode, 200);
    assert.strictEqual(sentEmails.length, 1, 'DB cooldown must suppress resend when Redis is offline');

    // Simulate cooldown expiry and fire two simultaneous resends
    await PasswordResetChallenge.updateMany(
      { identifier: custEmail, accountType: 'CUSTOMER', otpConsumed: false, resetTokenConsumed: false },
      { $set: { lastSentAt: new Date(Date.now() - 120 * 1000) } }
    );
    const [rResend1, rResend2] = await Promise.all([
      callCtrl(AuthController.forgotPassword, { email: custEmail, accountType: 'CUSTOMER' }),
      callCtrl(AuthController.forgotPassword, { email: custEmail, accountType: 'CUSTOMER' }),
    ]);
    assert.strictEqual(rResend1.statusCode, 200);
    assert.strictEqual(rResend2.statusCode, 200);
    assert.strictEqual(sentEmails.length, 2, 'Simultaneous resends after cooldown must send only 1 OTP email');

    // Concurrent OTP brute-force with Redis offline cannot exceed 5 attempts
    const activeOtp = sentEmails[sentEmails.length - 1].otp;
    const bruteResults = await Promise.all(
      Array.from({ length: 7 }, () =>
        callCtrl(AuthController.verifyResetOtp, {
          email: custEmail,
          accountType: 'CUSTOMER',
          otp: '000000',
        })
      )
    );
    const count400 = bruteResults.filter((r) => r.statusCode === 400).length;
    const count429 = bruteResults.filter((r) => r.statusCode === 429).length;
    assert.strictEqual(count400, 5, 'Exactly 5 attempts may be evaluated');
    assert.strictEqual(count429, 2, 'Excess concurrent attempts must return 429');

    const latestChallenge = await PasswordResetChallenge.findOne({
      identifier: custEmail,
      accountType: 'CUSTOMER',
      otpConsumed: false,
      resetTokenConsumed: false,
    }).lean();
    assert.strictEqual(latestChallenge.attempts, 5, 'Challenge attempts must be capped at 5');

    const rAfterLimit = await callCtrl(AuthController.verifyResetOtp, {
      email: custEmail,
      accountType: 'CUSTOMER',
      otp: activeOtp,
    });
    assert.strictEqual(rAfterLimit.statusCode, 429, 'Even valid OTP must be rejected with 429 once 5 attempts are exhausted');
    console.log('PASS 5: Delivery role separation, Redis-offline concurrent cooldown, and atomic 5-attempt OTP cap verified.');
    console.log('ALL BACKEND PASSWORD RESET TESTS PASSED');
  } finally {
    EmailService.resetProvider();
    setZeptoMailFetch(undefined);
    await PasswordResetChallenge.deleteMany({
      identifier: { $in: [custEmail, delivEmail, adminEmail, kitchenEmail] },
    }).catch(() => {});
    if (custUser) {
      await RefreshSession.deleteMany({ user: custUser._id }).catch(() => {});
      await User.deleteOne({ _id: custUser._id }).catch(() => {});
    }
    if (delivUser) await User.deleteOne({ _id: delivUser._id }).catch(() => {});
    if (adminUser) await User.deleteOne({ _id: adminUser._id }).catch(() => {});
    if (kitchenUser) await User.deleteOne({ _id: kitchenUser._id }).catch(() => {});
    await redisConfig.initRedis().catch(() => {});
    await clearRateKeys(custEmail, 'CUSTOMER').catch(() => {});
    await clearRateKeys(delivEmail, 'DELIVERY').catch(() => {});
    await redisConfig.clearFailedLogin(custEmail).catch(() => {});
    await redisConfig.disconnectRedis().catch(() => {});
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('PASSWORD RESET TEST FAILURE:', err);
  process.exit(1);
});

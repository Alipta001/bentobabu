process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const connectDB = require('../app/config/db');
const redisConfig = require('../app/config/redis');
const { User, Product, Category } = require('../app/models');
const {
  runRestore,
  CONFIRMATION_TOKEN,
} = require('../scripts/restoreProductionAdmin');

async function runTests() {
  console.log('\n=== Production Admin Restore Script Test Suite (bentobabu_testing) ===');
  await connectDB();
  await redisConfig.initRedis();

  assert.strictEqual(mongoose.connection.name, 'bentobabu_testing', 'Must run only on bentobabu_testing');
  assert.strictEqual(redisConfig.isRedisReady(), true, 'Test Redis must be ready');

  const ts = Date.now();
  const targetEmail = `restore_admin_${ts}@example.com`;
  const existingCustEmail = `restore_existing_cust_${ts}@example.com`;
  const password = 'RestoreAdminPassword@789';

  let createdAdminId = null;
  let existingCustomer = null;
  let noPhoneCustomer = null;
  let duplicateAdmin = null;
  let category = null;
  let product = null;

  try {
    // Ensure clean state for active admins in test DB during test
    const preExistingAdmins = await User.countDocuments({ role: 'ADMIN', isActive: true });
    assert.strictEqual(preExistingAdmins, 0, 'bentobabu_testing should have 0 active ADMINs before test');

    existingCustomer = await User.create({
      name: `Restore Existing Customer ${ts}`,
      email: existingCustEmail,
      phone: `94${String(ts).slice(-8)}`,
      password: await bcrypt.hash('CustPass@123', 12),
      role: 'CUSTOMER',
      isActive: true,
      isEmailVerified: true,
    });

    noPhoneCustomer = await User.create({
      name: `No Phone Customer ${ts}`,
      email: `nophone_cust_${ts}@example.com`,
      password: await bcrypt.hash('CustPass@123', 12),
      role: 'CUSTOMER',
      isActive: true,
      isEmailVerified: true,
    });

    category = await Category.create({
      name: `Restore Cat ${ts}`,
      slug: `restore-cat-${ts}`,
      isActive: true,
    });

    product = await Product.create({
      name: `Restore Bento ${ts}`,
      slug: `restore-bento-${ts}`,
      description: 'Untouched business product record',
      price: 349,
      category: category._id,
      categories: [category._id],
      isActive: true,
      isAvailable: true,
      stockQuantity: 20,
    });

    const baseEnv = {
      ...process.env,
      MONGODB_URI: process.env.MONGODB_URI,
      ALLOW_TEST_DB_FOR_RESTORE_TEST: 'true',
    };

    // 1. Safety guard: bentobabu_testing and localhost rejected without test override
    await assert.rejects(
      () =>
        runRestore({
          env: {
            ...process.env,
            ALLOW_TEST_DB_FOR_RESTORE_TEST: 'false',
            DRY_RUN: 'true',
            RECOVERY_ADMIN_EMAIL: targetEmail,
          },
          argv: [],
        }),
      /Safety abort/
    );
    await assert.rejects(
      () =>
        runRestore({
          env: {
            MONGODB_URI: 'mongodb://127.0.0.1:27017/bentobabu',
            DRY_RUN: 'true',
            RECOVERY_ADMIN_EMAIL: targetEmail,
          },
          argv: [],
        }),
      /Safety abort/
    );
    console.log('PASS 1: Production DB safety guards reject bentobabu_testing and localhost URIs.');

    // 2. Missing confirmation token aborts write
    await assert.rejects(
      () =>
        runRestore({
          env: {
            ...baseEnv,
            RECOVERY_ADMIN_EMAIL: targetEmail,
            RECOVERY_NEW_PASSWORD: password,
          },
          argv: [],
        }),
      /CONFIRM_PRODUCTION_ADMIN_RESTORE/
    );
    console.log('PASS 2: Missing explicit confirmation env var aborts write.');

    // 3. Schema / validation checks: invalid email, short password, invalid phone
    await assert.rejects(
      () =>
        runRestore({
          env: { ...baseEnv, DRY_RUN: 'true', RECOVERY_ADMIN_EMAIL: 'not-an-email' },
          argv: [],
        }),
      /valid email/
    );
    await assert.rejects(
      () =>
        runRestore({
          env: {
            ...baseEnv,
            CONFIRM_PRODUCTION_ADMIN_RESTORE: CONFIRMATION_TOKEN,
            RECOVERY_ADMIN_EMAIL: targetEmail,
            RECOVERY_NEW_PASSWORD: 'short',
          },
          argv: [],
        }),
      /at least 8 characters/
    );
    await assert.rejects(
      () =>
        runRestore({
          env: {
            ...baseEnv,
            DRY_RUN: 'true',
            RECOVERY_ADMIN_EMAIL: targetEmail,
            RECOVERY_ADMIN_PHONE: '123',
          },
          argv: [],
        }),
      /10-digit/
    );
    console.log('PASS 3: Email, password length, and phone schema validations enforced.');

    // 4. Duplicate prevention: abort if email already exists, phone already exists, or active ADMIN exists
    await assert.rejects(
      () =>
        runRestore({
          env: { ...baseEnv, DRY_RUN: 'true', RECOVERY_ADMIN_EMAIL: existingCustEmail },
          argv: [],
        }),
      /already exists/
    );
    await assert.rejects(
      () =>
        runRestore({
          env: {
            ...baseEnv,
            DRY_RUN: 'true',
            RECOVERY_ADMIN_EMAIL: targetEmail,
            RECOVERY_ADMIN_PHONE: existingCustomer.phone,
          },
          argv: [],
        }),
      /RECOVERY_ADMIN_PHONE/
    );

    duplicateAdmin = await User.create({
      name: `Existing Active Admin ${ts}`,
      email: `existing_admin_${ts}@example.com`,
      password: await bcrypt.hash('ExistingPass@123', 12),
      role: 'ADMIN',
      isActive: true,
    });
    await assert.rejects(
      () =>
        runRestore({
          env: { ...baseEnv, DRY_RUN: 'true', RECOVERY_ADMIN_EMAIL: targetEmail },
          argv: [],
        }),
      /active ADMIN account/
    );
    await User.deleteOne({ _id: duplicateAdmin._id });
    duplicateAdmin = null;
    console.log('PASS 4: Duplicate email and existing active ADMIN guards enforced.');

    // 5. Simulate 5 failed logins -> Redis lockout active; verify DRY_RUN performs ZERO DB or Redis writes
    await redisConfig.initRedis();
    await redisConfig.clearFailedLogin(targetEmail);
    for (let i = 0; i < 5; i += 1) {
      await redisConfig.recordFailedLogin(targetEmail);
    }

    const dryRes = await runRestore({
      env: {
        ...baseEnv,
        DRY_RUN: 'true',
        RECOVERY_ADMIN_EMAIL: `  ${targetEmail.toUpperCase()}  `,
      },
      argv: ['--dry-run'],
    });
    assert.strictEqual(dryRes.mode, 'DRY_RUN');
    assert.strictEqual(dryRes.created, false);
    assert.strictEqual(dryRes.lockoutBefore.isLocked, true);
    assert.strictEqual(await User.exists({ email: targetEmail }), null, 'Dry-run must not create user');

    await redisConfig.initRedis();
    const stillLocked = await redisConfig.checkFailedLoginStatus(targetEmail);
    assert.strictEqual(stillLocked.isLocked, true, 'Dry-run must not clear Redis lockout');
    console.log('PASS 5: Dry-run performs zero DB or Redis writes.');

    // 6. Execute Option A restoration with supplied unique 10-digit phone -> creates ADMIN with single bcrypt cost-12 hash, truthful verification flags, clears Redis lockout
    const adminPhone = `95${String(ts).slice(-8)}`;
    const execRes = await runRestore({
      env: {
        ...baseEnv,
        CONFIRM_PRODUCTION_ADMIN_RESTORE: CONFIRMATION_TOKEN,
        RECOVERY_ADMIN_EMAIL: `  ${targetEmail.toUpperCase()}  `,
        RECOVERY_ADMIN_PHONE: adminPhone,
        RECOVERY_NEW_PASSWORD: password,
      },
      argv: [],
    });
    assert.strictEqual(execRes.mode, 'EXECUTE');
    assert.strictEqual(execRes.created, true);
    assert.strictEqual(execRes.role, 'ADMIN');
    assert.strictEqual(execRes.isActive, true);
    assert.strictEqual(execRes.isEmailVerified, false, 'Must not fabricate isEmailVerified=true');
    assert.strictEqual(execRes.isPhoneVerified, false, 'Must not fabricate isPhoneVerified=true');
    assert.strictEqual(execRes.lockoutAfter.isLocked, false);
    assert.strictEqual(execRes.lockoutAfter.count, 0);

    createdAdminId = execRes.userId;
    const savedAdmin = await User.findById(createdAdminId).select('+password').lean();
    assert.ok(savedAdmin, 'Restored admin must exist in DB');
    assert.strictEqual(savedAdmin.email, targetEmail);
    assert.strictEqual(savedAdmin.phone, adminPhone);
    assert.strictEqual(savedAdmin.role, 'ADMIN');
    assert.strictEqual(savedAdmin.isActive, true);
    assert.strictEqual(savedAdmin.isEmailVerified, false);
    assert.strictEqual(savedAdmin.isPhoneVerified, false);
    assert.deepStrictEqual(savedAdmin.authProviders, ['local']);
    assert.strictEqual(await bcrypt.compare(password, savedAdmin.password), true, 'Password must not be double-hashed');

    await redisConfig.initRedis();
    const postClear = await redisConfig.checkFailedLoginStatus(targetEmail);
    assert.strictEqual(postClear.isLocked, false);
    assert.strictEqual(postClear.count, 0);

    // 7. Existing user & product records remain untouched
    const reloadedCust = await User.findById(existingCustomer._id).lean();
    assert.strictEqual(reloadedCust.role, 'CUSTOMER');
    const reloadedProd = await Product.findById(product._id).lean();
    assert.strictEqual(reloadedProd.name, product.name);
    assert.strictEqual(reloadedProd.price, 349);
    assert.strictEqual(reloadedProd.stockQuantity, 20);

    // 8. Verify duplicate real phone numbers are rejected by MongoDB unique index
    await assert.rejects(
      () =>
        User.create({
          name: `Dup Phone ${ts}`,
          email: `dup_phone_${ts}@example.com`,
          phone: adminPhone,
          password: 'HashPlaceholder123',
          role: 'CUSTOMER',
        }),
      (err) => err && err.code === 11000
    );

    console.log('PASS 6: Option A execute mode creates ADMIN with supplied phone, rejects duplicate real phones, clears lockout, and preserves all other records.');
    console.log('ALL ADMIN RESTORE SCRIPT TESTS PASSED');
  } finally {
    await redisConfig.initRedis().catch(() => {});
    await redisConfig.clearFailedLogin(targetEmail).catch(() => {});
    if (createdAdminId) await User.deleteOne({ _id: createdAdminId });
    if (duplicateAdmin) await User.deleteOne({ _id: duplicateAdmin._id });
    if (noPhoneCustomer) await User.deleteOne({ _id: noPhoneCustomer._id });
    if (existingCustomer) await User.deleteOne({ _id: existingCustomer._id });
    if (product) await Product.deleteOne({ _id: product._id });
    if (category) await Category.deleteOne({ _id: category._id });
    await redisConfig.disconnectRedis();
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('ADMIN RESTORE TEST FAILURE:', err);
  process.exit(1);
});

process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const assert = require('assert');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const connectDB = require('../app/config/db');
const redisConfig = require('../app/config/redis');
const { User, Product, Category } = require('../app/models');
const {
  runRecovery,
  CONFIRMATION_TOKEN,
} = require('../scripts/recoverAdminAccess');

async function runTests() {
  console.log('\n=== Admin Recovery Script Test Suite (bentobabu_testing) ===');
  await connectDB();
  await redisConfig.initRedis();

  assert.strictEqual(mongoose.connection.name, 'bentobabu_testing', 'Must run only on bentobabu_testing');
  assert.strictEqual(redisConfig.isRedisReady(), true, 'Test Redis must be ready');

  const ts = Date.now();
  const adminEmail = `recovery_admin_${ts}@example.com`;
  const customerEmail = `recovery_cust_${ts}@example.com`;
  const inactiveAdminEmail = `recovery_inactive_${ts}@example.com`;
  const oldPassword = 'OldAdminPassword@123';
  const newPassword = 'NewStrongAdminPassword@456';

  let adminUser = null;
  let customerUser = null;
  let inactiveAdmin = null;
  let category = null;
  let product = null;

  try {
    const oldHash = await bcrypt.hash(oldPassword, 12);

    adminUser = await User.create({
      name: `Recovery Admin ${ts}`,
      email: adminEmail,
      phone: `91${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'ADMIN',
      isActive: true,
      isEmailVerified: true,
      isPhoneVerified: true,
    });

    customerUser = await User.create({
      name: `Recovery Customer ${ts}`,
      email: customerEmail,
      phone: `92${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'CUSTOMER',
      isActive: true,
      isEmailVerified: true,
    });

    inactiveAdmin = await User.create({
      name: `Inactive Admin ${ts}`,
      email: inactiveAdminEmail,
      phone: `93${String(ts).slice(-8)}`,
      password: oldHash,
      role: 'ADMIN',
      isActive: false,
      isEmailVerified: true,
    });

    category = await Category.create({
      name: `Recovery Cat ${ts}`,
      slug: `recovery-cat-${ts}`,
      isActive: true,
    });

    product = await Product.create({
      name: `Recovery Bento ${ts}`,
      slug: `recovery-bento-${ts}`,
      description: 'Untouched business product record',
      price: 299,
      category: category._id,
      categories: [category._id],
      isActive: true,
      isAvailable: true,
      stockQuantity: 15,
    });

    const baseEnv = {
      ...process.env,
      MONGODB_URI: process.env.MONGODB_URI,
      ALLOW_TEST_DB_FOR_RECOVERY_TEST: 'true',
    };

    // 1. Strict safety guard: without ALLOW_TEST_DB_FOR_RECOVERY_TEST, bentobabu_testing & localhost are rejected
    await assert.rejects(
      () =>
        runRecovery({
          env: {
            ...process.env,
            ALLOW_TEST_DB_FOR_RECOVERY_TEST: 'false',
            DRY_RUN: 'true',
            RECOVERY_ADMIN_EMAIL: adminEmail,
          },
          argv: [],
        }),
      /Safety abort/
    );
    await assert.rejects(
      () =>
        runRecovery({
          env: {
            MONGODB_URI: 'mongodb://127.0.0.1:27017/bentobabu_prod',
            DRY_RUN: 'true',
            RECOVERY_ADMIN_EMAIL: adminEmail,
          },
          argv: [],
        }),
      /Safety abort/
    );
    console.log('PASS 1: Production DB safety guard rejects bentobabu_testing and localhost URIs.');

    // 2. Missing confirmation env var aborts write
    await assert.rejects(
      () =>
        runRecovery({
          env: {
            ...baseEnv,
            RECOVERY_ADMIN_EMAIL: adminEmail,
            RECOVERY_NEW_PASSWORD: newPassword,
          },
          argv: [],
        }),
      /CONFIRM_PRODUCTION_ADMIN_RECOVERY/
    );
    console.log('PASS 2: Missing explicit confirmation env var aborts write.');

    // 3. Missing, non-admin, and inactive accounts abort cleanly
    await assert.rejects(
      () =>
        runRecovery({
          env: { ...baseEnv, DRY_RUN: 'true', RECOVERY_ADMIN_EMAIL: `missing_${ts}@example.com` },
          argv: [],
        }),
      /No user account found/
    );
    await assert.rejects(
      () =>
        runRecovery({
          env: { ...baseEnv, DRY_RUN: 'true', RECOVERY_ADMIN_EMAIL: customerEmail },
          argv: [],
        }),
      /unexpected role/
    );
    await assert.rejects(
      () =>
        runRecovery({
          env: { ...baseEnv, DRY_RUN: 'true', RECOVERY_ADMIN_EMAIL: inactiveAdminEmail },
          argv: [],
        }),
      /inactive/
    );
    console.log('PASS 3: Missing, CUSTOMER, and inactive accounts are rejected.');

    // 4. Simulate 5 failed logins -> Redis lockout active
    await redisConfig.initRedis();
    await redisConfig.clearFailedLogin(adminEmail);
    for (let i = 0; i < 5; i += 1) {
      await redisConfig.recordFailedLogin(adminEmail);
    }
    const lockedStatus = await redisConfig.checkFailedLoginStatus(adminEmail);
    assert.strictEqual(lockedStatus.isLocked, true, 'Test account should be locked in Redis');
    assert.strictEqual(lockedStatus.count, 5);

    // 5. Dry-run mode does not mutate password or clear lockout
    const dryRes = await runRecovery({
      env: {
        ...baseEnv,
        DRY_RUN: 'true',
        RECOVERY_ADMIN_EMAIL: `  ${adminEmail.toUpperCase()}  `,
      },
      argv: ['--dry-run'],
    });
    assert.strictEqual(dryRes.mode, 'DRY_RUN');
    assert.strictEqual(dryRes.updated, false);
    assert.strictEqual(dryRes.lockoutBefore.isLocked, true);
    await redisConfig.initRedis();
    const stillLocked = await redisConfig.checkFailedLoginStatus(adminEmail);
    assert.strictEqual(stillLocked.isLocked, true, 'Dry-run must not clear lockout');
    const afterDryUser = await User.findById(adminUser._id).select('+password').lean();
    assert.strictEqual(await bcrypt.compare(oldPassword, afterDryUser.password), true);
    console.log('PASS 4: Dry-run verifies normalized email without modifying password or lockout.');

    // 6. Execute recovery -> updates password (bcrypt cost 12) and clears Redis lockout
    const execRes = await runRecovery({
      env: {
        ...baseEnv,
        CONFIRM_PRODUCTION_ADMIN_RECOVERY: CONFIRMATION_TOKEN,
        RECOVERY_ADMIN_EMAIL: `  ${adminEmail.toUpperCase()}  `,
        RECOVERY_NEW_PASSWORD: newPassword,
      },
      argv: [],
    });
    assert.strictEqual(execRes.mode, 'EXECUTE');
    assert.strictEqual(execRes.passwordUpdated, true);
    assert.strictEqual(execRes.lockoutAfter.isLocked, false);
    assert.strictEqual(execRes.lockoutAfter.count, 0);

    const updatedAdmin = await User.findById(adminUser._id).select('+password').lean();
    assert.strictEqual(updatedAdmin.role, 'ADMIN', 'Role must remain unchanged');
    assert.strictEqual(updatedAdmin.isActive, true, 'isActive must remain unchanged');
    assert.strictEqual(await bcrypt.compare(newPassword, updatedAdmin.password), true, 'New password must match hash');
    assert.strictEqual(await bcrypt.compare(oldPassword, updatedAdmin.password), false, 'Old password must no longer match');

    await redisConfig.initRedis();
    const postClearStatus = await redisConfig.checkFailedLoginStatus(adminEmail);
    assert.strictEqual(postClearStatus.isLocked, false);
    assert.strictEqual(postClearStatus.count, 0);

    // 7. Verify product record remained completely untouched
    const reloadedProduct = await Product.findById(product._id).lean();
    assert.strictEqual(reloadedProduct.name, product.name);
    assert.strictEqual(reloadedProduct.price, 299);
    assert.strictEqual(reloadedProduct.stockQuantity, 15);
    console.log('PASS 5: Execute mode updated password, cleared Redis lockout, and left product records untouched.');
    console.log('ALL ADMIN RECOVERY SCRIPT TESTS PASSED');
  } finally {
    await redisConfig.clearFailedLogin(adminEmail);
    if (product) await Product.deleteOne({ _id: product._id });
    if (category) await Category.deleteOne({ _id: category._id });
    if (adminUser) await User.deleteOne({ _id: adminUser._id });
    if (customerUser) await User.deleteOne({ _id: customerUser._id });
    if (inactiveAdmin) await User.deleteOne({ _id: inactiveAdmin._id });
    await redisConfig.disconnectRedis();
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('ADMIN RECOVERY TEST FAILURE:', err);
  process.exit(1);
});

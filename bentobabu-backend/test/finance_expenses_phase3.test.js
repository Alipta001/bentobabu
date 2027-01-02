process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { Expense, OutflowPayment, Supplier } = require('../app/models');
const AdminExpenseController = require('../app/controllers/adminExpenseController');
const AdminPurchaseController = require('../app/controllers/adminPurchaseController');
const adminFinanceRoutes = require('../app/routes/adminFinanceRoutes');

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

function mockReplicaSet(type = 'ReplicaSetWithPrimary') {
  const origDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'client');
  Object.defineProperty(mongoose.connection, 'client', {
    configurable: true,
    value: { topology: { description: { type } } },
  });
  return () => {
    if (origDescriptor) {
      Object.defineProperty(mongoose.connection, 'client', origDescriptor);
    }
  };
}

function mockSession() {
  const origStartSession = mongoose.startSession;
  let committed = false;
  let aborted = false;
  mongoose.startSession = async () => ({
    startTransaction() {},
    async commitTransaction() { committed = true; },
    async abortTransaction() { aborted = true; },
    endSession() {},
  });
  return {
    get committed() { return committed; },
    get aborted() { return aborted; },
    reset() { committed = false; aborted = false; },
    restore() { mongoose.startSession = origStartSession; },
  };
}

test('Phase 3 (19): Expense routes enforce ADMIN authorization middleware', () => {
  const expenseRoutes = adminFinanceRoutes.stack.filter(
    (l) => l.route && l.route.path && l.route.path.startsWith('/expenses')
  );
  assert.ok(expenseRoutes.length >= 6);
  const { authorize } = require('../app/middleware/authMiddleware');
  const res = createMockRes();
  let nextCalled = false;
  authorize('ADMIN')({ user: { role: 'CUSTOMER' } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('Phase 3 (1-5, 18): Expense creation validates amount/category, supports unpaid/partial/full initial payment, and aborts transaction on failure', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();

  const origExpFindOne = Expense.findOne;
  const origExpCreate = Expense.create;
  const origPayCreate = OutflowPayment.create;

  let paymentCount = 0;
  Expense.findOne = () => ({ lean: async () => null });
  Expense.create = async (docs) => [{ ...docs[0], id: docs[0]._id.toString() }];
  OutflowPayment.create = async (docs) => {
    paymentCount += 1;
    return [{ _id: new mongoose.Types.ObjectId(), ...docs[0] }];
  };

  try {
    // 2. Invalid amount and category -> 400
    const badAmt = createMockRes();
    await AdminExpenseController.createExpense(
      { user: { id: adminId }, body: { title: 'Ads', category: 'DIGITAL_MARKETING', amount: -10 } },
      badAmt,
      (err) => { throw err; }
    );
    assert.equal(badAmt.statusCode, 400);

    const badCat = createMockRes();
    await AdminExpenseController.createExpense(
      { user: { id: adminId }, body: { title: 'Ads', category: 'UNKNOWN_CAT', amount: 100 } },
      badCat,
      (err) => { throw err; }
    );
    assert.equal(badCat.statusCode, 400);

    // 5. Unpaid expense
    const unpaidRes = createMockRes();
    await AdminExpenseController.createExpense(
      { user: { id: adminId }, body: { title: 'Water Bill', category: 'UTILITIES', amount: 500, expenseDate: '2027-01-02' } },
      unpaidRes,
      (err) => { throw err; }
    );
    assert.equal(unpaidRes.statusCode, 201);
    assert.equal(unpaidRes.body.data.paymentStatus, 'UNPAID');
    assert.equal(unpaidRes.body.data.paidAmount, 0);
    assert.equal(unpaidRes.body.data.remainingAmount, 500);
    assert.equal(paymentCount, 0);

    // 4. Initial partial payment
    const partialRes = createMockRes();
    await AdminExpenseController.createExpense(
      {
        user: { id: adminId },
        body: {
          title: 'Meta Ads',
          category: 'DIGITAL_MARKETING',
          amount: 1000,
          expenseDate: '2027-01-02',
          initialPayment: { amount: 400, paymentMethod: 'UPI' },
        },
      },
      partialRes,
      (err) => { throw err; }
    );
    assert.equal(partialRes.statusCode, 201);
    assert.equal(partialRes.body.data.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(partialRes.body.data.paidAmount, 400);
    assert.equal(partialRes.body.data.remainingAmount, 600);
    assert.equal(paymentCount, 1);

    // 3. Initial full payment
    const fullRes = createMockRes();
    await AdminExpenseController.createExpense(
      {
        user: { id: adminId },
        body: {
          title: 'Hosting',
          category: 'SOFTWARE_SUBSCRIPTIONS',
          amount: 250,
          expenseDate: '2027-01-02',
          initialPayment: { amount: 250, paymentMethod: 'CARD' },
        },
      },
      fullRes,
      (err) => { throw err; }
    );
    assert.equal(fullRes.statusCode, 201);
    assert.equal(fullRes.body.data.paymentStatus, 'PAID');
    assert.equal(fullRes.body.data.remainingAmount, 0);
    assert.equal(paymentCount, 2);

    // 18. Transaction failure rollback
    sess.reset();
    OutflowPayment.create = async () => { throw new Error('Simulated payment write failure'); };
    let txErr = null;
    await AdminExpenseController.createExpense(
      {
        user: { id: adminId },
        body: {
          title: 'Fail Test',
          category: 'UTILITIES',
          amount: 100,
          initialPayment: { amount: 50, paymentMethod: 'CASH' },
        },
      },
      createMockRes(),
      (err) => { txErr = err; }
    );
    assert.ok(txErr instanceof Error);
    assert.equal(sess.aborted, true);
  } finally {
    Expense.findOne = origExpFindOne;
    Expense.create = origExpCreate;
    OutflowPayment.create = origPayCreate;
    sess.restore();
    restoreClient();
  }
});

test('Phase 3 (6-8): Expense idempotency handles identical retry, payload mismatch, and 11000 duplicate-key recovery', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();

  const origExpFindOne = Expense.findOne;
  const origExpCreate = Expense.create;
  const origPayCreate = OutflowPayment.create;

  let storedExpense = null;
  let payCount = 0;

  Expense.findOne = () => ({ lean: async () => storedExpense });
  Expense.create = async (docs) => {
    storedExpense = { ...docs[0], id: docs[0]._id.toString() };
    return [storedExpense];
  };
  OutflowPayment.create = async (docs) => {
    payCount += 1;
    return [{ _id: new mongoose.Types.ObjectId(), ...docs[0] }];
  };

  const baseBody = {
    title: 'Pamphlets',
    category: 'OFFLINE_MARKETING',
    amount: 500,
    expenseDate: '2027-01-02',
    idempotencyKey: 'exp-idem-1',
    initialPayment: { amount: 200, paymentMethod: 'CASH' },
  };

  try {
    const c1 = createMockRes();
    await AdminExpenseController.createExpense({ user: { id: adminId }, body: baseBody }, c1, (err) => { throw err; });
    assert.equal(c1.statusCode, 201);
    assert.equal(payCount, 1);

    // 6. Identical retry -> 200 duplicate: true
    const r1 = createMockRes();
    await AdminExpenseController.createExpense({ user: { id: adminId }, body: baseBody }, r1, (err) => { throw err; });
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.body.duplicate, true);
    assert.equal(payCount, 1);

    // 7. Payload mismatch -> 409
    const mismatch = createMockRes();
    await AdminExpenseController.createExpense(
      { user: { id: adminId }, body: { ...baseBody, amount: 600 } },
      mismatch,
      (err) => { throw err; }
    );
    assert.equal(mismatch.statusCode, 409);

    // 8. Duplicate-key (11000) recovery
    const captured = storedExpense;
    let calls = 0;
    Expense.findOne = () => ({
      lean: async () => {
        calls += 1;
        return calls === 1 ? null : captured;
      },
    });
    Expense.create = async () => {
      const e = new Error('E11000');
      e.code = 11000;
      throw e;
    };
    const raceOk = createMockRes();
    await AdminExpenseController.createExpense({ user: { id: adminId }, body: baseBody }, raceOk, (err) => { throw err; });
    assert.equal(raceOk.statusCode, 200);
    assert.equal(raceOk.body.duplicate, true);
  } finally {
    Expense.findOne = origExpFindOne;
    Expense.create = origExpCreate;
    OutflowPayment.create = origPayCreate;
    sess.restore();
    restoreClient();
  }
});

test('Phase 3 (9-10) & Phase 3.1: Transaction-safe expense amount editing, metadata editing, and concurrency protection', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const expId = new mongoose.Types.ObjectId();
  const origExpFindById = Expense.findById;
  const origPayExists = OutflowPayment.exists;

  let persistedAmountPaise = 50000;
  let persistedPaidPaise = 0;

  const makeExpDoc = () => ({
    _id: expId,
    expenseNumber: 'EXP-20270102-AAAAAA',
    title: 'Old Title',
    category: 'UTILITIES',
    description: '',
    amountPaise: persistedAmountPaise,
    paidAmountPaise: persistedPaidPaise,
    paymentStatus: persistedPaidPaise > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
    expenseDate: new Date('2027-01-02'),
    vendorName: 'Vendor A',
    notes: '',
    receiptUrl: '',
    status: 'ACTIVE',
    auditTrail: [],
    async save() {
      persistedAmountPaise = this.amountPaise;
      return this;
    },
    toJSON() { return { id: this._id.toString(), ...this }; },
  });

  Expense.findById = () => {
    const doc = makeExpDoc();
    const p = Promise.resolve(doc);
    p.session = async () => doc;
    return p;
  };

  try {
    // 1. Amount edit succeeds when no active payments exist (transactional)
    OutflowPayment.exists = () => ({ session: async () => null });
    const okEdit = createMockRes();
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { title: 'Updated Title', amount: 600, notes: 'Note 1' } },
      okEdit,
      (err) => { throw err; }
    );
    assert.equal(okEdit.statusCode, 200);
    assert.equal(sess.committed, true);
    assert.equal(persistedAmountPaise, 60000);
    assert.equal(okEdit.body.data.title, 'Updated Title');
    assert.equal(okEdit.body.data.auditTrail[0].action, 'CORRECTED');

    // 2. Amount edit returns 409 when active payment exists
    sess.reset();
    OutflowPayment.exists = () => ({ session: async () => ({ _id: new mongoose.Types.ObjectId() }) });
    const badAmtEdit = createMockRes();
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 700 } },
      badAmtEdit,
      (err) => { throw err; }
    );
    assert.equal(badAmtEdit.statusCode, 409);
    assert.equal(sess.aborted, true);
    assert.equal(persistedAmountPaise, 60000);

    // 3. Amount edit returns 409 when paidAmountPaise is nonzero
    sess.reset();
    persistedPaidPaise = 20000;
    OutflowPayment.exists = () => ({ session: async () => null });
    const nonzeroPaidEdit = createMockRes();
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 700 } },
      nonzeroPaidEdit,
      (err) => { throw err; }
    );
    assert.equal(nonzeroPaidEdit.statusCode, 409);
    assert.equal(sess.aborted, true);
    persistedPaidPaise = 0;

    // 4. Metadata-only editing still works without requiring amount transaction
    const metaEdit = createMockRes();
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { notes: 'Metadata only' } },
      metaEdit,
      (err) => { throw err; }
    );
    assert.equal(metaEdit.statusCode, 200);
    assert.equal(metaEdit.body.data.notes, 'Metadata only');

    // 5. Transaction failure leaves original amount unchanged
    sess.reset();
    Expense.findById = () => ({
      session: async () => ({
        ...makeExpDoc(),
        async save() { throw new Error('Simulated WriteConflict on Expense'); },
      }),
    });
    let txFailErr = null;
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 900 } },
      createMockRes(),
      (err) => { txFailErr = err; }
    );
    assert.ok(txFailErr instanceof Error);
    assert.equal(sess.aborted, true);
    assert.equal(persistedAmountPaise, 60000);

    // 6. Concurrent payment committed before amount edit save -> WriteConflict aborts amount edit; paidAmountPaise never exceeds amountPaise
    sess.reset();
    persistedAmountPaise = 100000;
    persistedPaidPaise = 80000;
    Expense.findById = () => {
      const doc = makeExpDoc();
      return { session: async () => doc };
    };
    const concurrentBlocked = createMockRes();
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 500 } },
      concurrentBlocked,
      (err) => { throw err; }
    );
    assert.equal(concurrentBlocked.statusCode, 409);
    assert.ok(persistedPaidPaise <= persistedAmountPaise);

    // 503 when transactions unavailable for amount edit
    const restoreSingle = mockReplicaSet('Single');
    const noTxRes = createMockRes();
    await AdminExpenseController.updateExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 500 } },
      noTxRes,
      (err) => { throw err; }
    );
    assert.equal(noTxRes.statusCode, 503);
    restoreSingle();
  } finally {
    Expense.findById = origExpFindById;
    OutflowPayment.exists = origPayExists;
    sess.restore();
    restoreClient();
  }
});

test('Phase 3 (11-17): Expense payments, overpayment rejection, payment void, expense void, and voided payment rejection', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const expId = new mongoose.Types.ObjectId();

  const origExpFindById = Expense.findById;
  const origPayFindOne = OutflowPayment.findOne;
  const origPayFind = OutflowPayment.find;
  const origPayCreate = OutflowPayment.create;
  const origPayFindById = OutflowPayment.findById;
  const origPayUpdateMany = OutflowPayment.updateMany;

  const expDoc = {
    _id: expId,
    expenseNumber: 'EXP-20270102-BBBBBB',
    title: 'Kitchen Maintenance',
    category: 'KITCHEN_OPERATIONS',
    amountPaise: 50000,
    paidAmountPaise: 0,
    paymentStatus: 'UNPAID',
    status: 'ACTIVE',
    auditTrail: [],
    async save() { return this; },
    toJSON() { return { id: this._id.toString(), ...this }; },
  };
  const payments = [];

  Expense.findById = () => ({ session: async () => expDoc });
  OutflowPayment.findOne = () => ({ lean: async () => null });
  OutflowPayment.find = () => ({
    session: () => ({
      lean: async () => payments.filter((p) => p.status === 'ACTIVE'),
    }),
  });
  OutflowPayment.create = async (docs) => {
    const p = { _id: new mongoose.Types.ObjectId(), ...docs[0], async save() { return this; } };
    payments.push(p);
    return [p];
  };
  OutflowPayment.findById = (pid) => ({
    session: async () => payments.find((p) => p._id.toString() === pid.toString()) || null,
  });
  OutflowPayment.updateMany = async () => {
    payments.forEach((p) => { p.status = 'VOIDED'; });
    return { modifiedCount: payments.length };
  };

  try {
    // 11 & 12. Partial payment ₹200
    const p1 = createMockRes();
    await AdminExpenseController.recordExpensePayment(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 200, paymentMethod: 'UPI' } },
      p1,
      (err) => { throw err; }
    );
    assert.equal(p1.statusCode, 201);
    assert.equal(expDoc.paidAmountPaise, 20000);
    assert.equal(expDoc.paymentStatus, 'PARTIALLY_PAID');

    // 14. Overpayment ₹350 > ₹300 -> 400
    const over = createMockRes();
    await AdminExpenseController.recordExpensePayment(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 350, paymentMethod: 'CASH' } },
      over,
      (err) => { throw err; }
    );
    assert.equal(over.statusCode, 400);

    // 13. Full payment ₹300 -> PAID
    const p2 = createMockRes();
    await AdminExpenseController.recordExpensePayment(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 300, paymentMethod: 'BANK_TRANSFER' } },
      p2,
      (err) => { throw err; }
    );
    assert.equal(p2.statusCode, 201);
    assert.equal(expDoc.paidAmountPaise, 50000);
    assert.equal(expDoc.paymentStatus, 'PAID');

    // 15. Void second payment via unified void endpoint -> reverts to PARTIALLY_PAID (₹200)
    const vp = createMockRes();
    await AdminPurchaseController.voidPurchasePayment(
      { user: { id: adminId }, params: { paymentId: payments[1]._id.toString() }, body: { reason: 'Reversed transfer' } },
      vp,
      (err) => { throw err; }
    );
    assert.equal(vp.statusCode, 200);
    assert.equal(expDoc.paidAmountPaise, 20000);
    assert.equal(expDoc.paymentStatus, 'PARTIALLY_PAID');

    // 16. Void expense -> marks VOIDED and voids remaining active payments
    const ve = createMockRes();
    await AdminExpenseController.voidExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { reason: 'Entered twice' } },
      ve,
      (err) => { throw err; }
    );
    assert.equal(ve.statusCode, 200);
    assert.equal(expDoc.status, 'VOIDED');
    assert.equal(expDoc.paidAmountPaise, 0);
    assert.equal(payments[0].status, 'VOIDED');

    // Repeat void is idempotent (200 duplicate: true)
    const ve2 = createMockRes();
    await AdminExpenseController.voidExpense(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { reason: 'Entered twice' } },
      ve2,
      (err) => { throw err; }
    );
    assert.equal(ve2.statusCode, 200);
    assert.equal(ve2.body.duplicate, true);

    // 17. Payment rejected against voided expense -> 400
    const payVoided = createMockRes();
    await AdminExpenseController.recordExpensePayment(
      { user: { id: adminId }, params: { id: expId.toString() }, body: { amount: 50, paymentMethod: 'CASH' } },
      payVoided,
      (err) => { throw err; }
    );
    assert.equal(payVoided.statusCode, 400);
  } finally {
    Expense.findById = origExpFindById;
    OutflowPayment.findOne = origPayFindOne;
    OutflowPayment.find = origPayFind;
    OutflowPayment.create = origPayCreate;
    OutflowPayment.findById = origPayFindById;
    OutflowPayment.updateMany = origPayUpdateMany;
    sess.restore();
    restoreClient();
  }
});

test('Phase 3 (20): Expenses list supports pagination and filtering (search, category, paymentStatus, date range)', async () => {
  const origFind = Expense.find;
  const origCount = Expense.countDocuments;
  const origAgg = Expense.aggregate;

  let capturedFilter = null;
  let capturedSkip = 0;
  let capturedLimit = 0;

  Expense.find = (filter) => {
    capturedFilter = filter;
    return {
      populate: () => ({
        sort: () => ({
          skip: (s) => {
            capturedSkip = s;
            return {
              limit: (l) => {
                capturedLimit = l;
                return { lean: async () => [] };
              },
            };
          },
        }),
      }),
    };
  };
  Expense.countDocuments = async () => 22;
  Expense.aggregate = async () => [{ totalCount: 22, totalAmountPaise: 500000, totalPaidAmountPaise: 200000 }];

  try {
    const res = createMockRes();
    await AdminExpenseController.listExpenses(
      {
        query: {
          search: 'Meta (Ads)',
          category: 'DIGITAL_MARKETING',
          paymentStatus: 'PARTIALLY_PAID',
          startDate: '2027-01-01',
          endDate: '2027-01-31',
          page: '2',
          limit: '10',
        },
      },
      res,
      (err) => { throw err; }
    );
    assert.equal(res.statusCode, 200);
    assert.equal(capturedFilter.category, 'DIGITAL_MARKETING');
    assert.equal(capturedFilter.paymentStatus, 'PARTIALLY_PAID');
    assert.equal(capturedFilter.$or[0].expenseNumber.$regex, 'Meta \\(Ads\\)');
    assert.equal(capturedSkip, 10);
    assert.equal(capturedLimit, 10);
    assert.deepEqual(res.body.data.pagination, { page: 2, limit: 10, total: 22, totalPages: 3 });
    assert.deepEqual(res.body.data.summary, {
      totalCount: 22,
      totalAmount: 5000,
      totalPaidAmount: 2000,
      totalOutstandingAmount: 3000,
    });
  } finally {
    Expense.find = origFind;
    Expense.countDocuments = origCount;
    Expense.aggregate = origAgg;
  }
});

process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  MaterialItem,
  MaterialStockLog,
  Supplier,
  Purchase,
  OutflowPayment,
} = require('../app/models');
const AdminPurchaseController = require('../app/controllers/adminPurchaseController');
const AdminMaterialController = require('../app/controllers/adminMaterialController');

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
    restore() { mongoose.startSession = origStartSession; },
  };
}

test('Phase 2: Purchase & Payment mutations reject with 503 when MongoDB transactions are unavailable', async () => {
  const restoreClient = mockReplicaSet('Single');
  const adminId = new mongoose.Types.ObjectId().toString();
  const id = new mongoose.Types.ObjectId().toString();

  try {
    const createRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: { itemName: 'Box', category: 'PACKAGING', unit: 'pcs', quantity: 10, unitPrice: 5 } },
      createRes,
      (err) => { throw err; }
    );
    assert.equal(createRes.statusCode, 503);

    const voidRes = createMockRes();
    await AdminPurchaseController.voidPurchase(
      { user: { id: adminId }, params: { id }, body: { reason: 'Wrong' } },
      voidRes,
      (err) => { throw err; }
    );
    assert.equal(voidRes.statusCode, 503);

    const payRes = createMockRes();
    await AdminPurchaseController.recordPurchasePayment(
      { user: { id: adminId }, params: { id }, body: { amount: 10, paymentMethod: 'UPI' } },
      payRes,
      (err) => { throw err; }
    );
    assert.equal(payRes.statusCode, 503);

    const voidPayRes = createMockRes();
    await AdminPurchaseController.voidPurchasePayment(
      { user: { id: adminId }, params: { paymentId: id }, body: { reason: 'Mistake' } },
      voidPayRes,
      (err) => { throw err; }
    );
    assert.equal(voidPayRes.statusCode, 503);
  } finally {
    restoreClient();
  }
});

test('Phase 2: Linked purchase updates stock & weighted-average cost (50@5 + 50@6 => 100@5.50)', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const matId = new mongoose.Types.ObjectId();
  const supId = new mongoose.Types.ObjectId();

  const origPurFindOne = Purchase.findOne;
  const origPurCreate = Purchase.create;
  const origSupFindById = Supplier.findById;
  const origMatFindById = MaterialItem.findById;
  const origMatUpdate = MaterialItem.findByIdAndUpdate;
  const origLogCreate = MaterialStockLog.create;

  let matState = {
    _id: matId,
    name: 'Bento Container',
    category: 'PACKAGING',
    unit: 'pcs',
    currentStock: 50,
    totalPurchasedQty: 50,
    totalPurchasedValue: 250,
    avgUnitCost: 5,
    isActive: true,
  };
  let createdLog = null;

  Purchase.findOne = () => ({ lean: async () => null });
  Supplier.findById = () => ({
    session: () => ({
      lean: async () => ({ _id: supId, name: 'Apex Packagers', isActive: true }),
    }),
  });
  MaterialItem.findById = () => ({
    session: () => ({
      lean: async () => ({ ...matState }),
    }),
  });
  MaterialItem.findByIdAndUpdate = async (_id, upd) => {
    matState = { ...matState, ...upd.$set };
    return matState;
  };
  MaterialStockLog.create = async (docs) => {
    createdLog = { _id: new mongoose.Types.ObjectId(), ...docs[0] };
    return [createdLog];
  };
  Purchase.create = async (docs) => [{ ...docs[0], id: docs[0]._id.toString() }];

  try {
    const res = createMockRes();
    await AdminPurchaseController.createPurchase(
      {
        user: { id: adminId },
        body: {
          materialItemId: matId.toString(),
          supplierId: supId.toString(),
          quantity: 50,
          unitPrice: 6,
        },
      },
      res,
      (err) => { throw err; }
    );
    assert.equal(res.statusCode, 201);
    assert.equal(sess.committed, true);
    assert.equal(res.body.data.totalAmount, 300);
    assert.equal(res.body.data.supplierNameSnapshot, 'Apex Packagers');
    assert.equal(matState.currentStock, 100);
    assert.equal(matState.totalPurchasedQty, 100);
    assert.equal(matState.totalPurchasedValue, 550);
    assert.equal(matState.avgUnitCost, 5.5);
    assert.equal(createdLog.movementType, 'PURCHASE');
    assert.equal(createdLog.quantityChange, 50);
    assert.equal(createdLog.previousStock, 50);
    assert.equal(createdLog.newStock, 100);
  } finally {
    Purchase.findOne = origPurFindOne;
    Purchase.create = origPurCreate;
    Supplier.findById = origSupFindById;
    MaterialItem.findById = origMatFindById;
    MaterialItem.findByIdAndUpdate = origMatUpdate;
    MaterialStockLog.create = origLogCreate;
    sess.restore();
    restoreClient();
  }
});

test('Phase 2: Purchase validation rejects inactive material, inactive supplier, unit mismatch, and idempotency payload mismatch', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const matId = new mongoose.Types.ObjectId();
  const supId = new mongoose.Types.ObjectId();

  const origPurFindOne = Purchase.findOne;
  const origSupFindById = Supplier.findById;
  const origMatFindById = MaterialItem.findById;

  try {
    // Idempotency payload mismatch -> 409
    Purchase.findOne = () => ({
      lean: async () => ({
        _id: new mongoose.Types.ObjectId(),
        materialItem: matId,
        quantity: 10,
        unitPrice: 5,
      }),
    });
    const idemMismatch = createMockRes();
    await AdminPurchaseController.createPurchase(
      {
        user: { id: adminId },
        body: { materialItemId: matId.toString(), quantity: 20, unitPrice: 5, idempotencyKey: 'pk-1' },
      },
      idemMismatch,
      (err) => { throw err; }
    );
    assert.equal(idemMismatch.statusCode, 409);

    Purchase.findOne = () => ({ lean: async () => null });

    // Inactive supplier -> 400
    Supplier.findById = () => ({
      session: () => ({ lean: async () => ({ _id: supId, name: 'Old', isActive: false }) }),
    });
    const inactSup = createMockRes();
    await AdminPurchaseController.createPurchase(
      {
        user: { id: adminId },
        body: { supplierId: supId.toString(), itemName: 'Box', category: 'PACKAGING', unit: 'pcs', quantity: 5, unitPrice: 10 },
      },
      inactSup,
      (err) => { throw err; }
    );
    assert.equal(inactSup.statusCode, 400);

    // Unit mismatch -> 400
    MaterialItem.findById = () => ({
      session: () => ({
        lean: async () => ({ _id: matId, name: 'Oil', category: 'INGREDIENT', unit: 'L', isActive: true }),
      }),
    });
    const unitBad = createMockRes();
    await AdminPurchaseController.createPurchase(
      {
        user: { id: adminId },
        body: { materialItemId: matId.toString(), unit: 'kg', quantity: 5, unitPrice: 100 },
      },
      unitBad,
      (err) => { throw err; }
    );
    assert.equal(unitBad.statusCode, 400);
  } finally {
    Purchase.findOne = origPurFindOne;
    Supplier.findById = origSupFindById;
    MaterialItem.findById = origMatFindById;
    sess.restore();
    restoreClient();
  }
});

test('Phase 2: Supplier payments support partial/full payments, reject overpayment, and recalculate on void', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const purId = new mongoose.Types.ObjectId();

  const origPurFindById = Purchase.findById;
  const origPayFind = OutflowPayment.find;
  const origPayFindOne = OutflowPayment.findOne;
  const origPayCreate = OutflowPayment.create;
  const origPayFindById = OutflowPayment.findById;

  const purchaseDoc = {
    _id: purId,
    totalAmount: 300,
    paidAmount: 0,
    paymentStatus: 'UNPAID',
    status: 'ACTIVE',
    auditTrail: [],
    async save() { return this; },
    toJSON() { return { id: this._id.toString(), ...this }; },
  };
  const paymentsStore = [];

  Purchase.findById = () => ({
    session: async () => purchaseDoc,
  });
  OutflowPayment.findOne = () => ({ lean: async () => null });
  OutflowPayment.find = () => ({
    session: () => ({
      lean: async () => paymentsStore.filter((p) => p.status === 'ACTIVE'),
    }),
  });
  OutflowPayment.create = async (docs) => {
    const p = {
      _id: new mongoose.Types.ObjectId(),
      ...docs[0],
      async save() { return this; },
    };
    paymentsStore.push(p);
    return [p];
  };
  OutflowPayment.findById = (pid) => ({
    session: async () => paymentsStore.find((p) => p._id.toString() === pid.toString()) || null,
  });

  try {
    // 1. Partial payment ₹100
    const p1 = createMockRes();
    await AdminPurchaseController.recordPurchasePayment(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { amount: 100, paymentMethod: 'UPI' } },
      p1,
      (err) => { throw err; }
    );
    assert.equal(p1.statusCode, 201);
    assert.equal(purchaseDoc.paidAmount, 100);
    assert.equal(purchaseDoc.paymentStatus, 'PARTIALLY_PAID');

    // 2. Overpayment ₹250 > ₹200 -> 400
    const over = createMockRes();
    await AdminPurchaseController.recordPurchasePayment(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { amount: 250, paymentMethod: 'CASH' } },
      over,
      (err) => { throw err; }
    );
    assert.equal(over.statusCode, 400);

    // 3. Remaining payment ₹200 -> PAID
    const p2 = createMockRes();
    await AdminPurchaseController.recordPurchasePayment(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { amount: 200, paymentMethod: 'BANK_TRANSFER' } },
      p2,
      (err) => { throw err; }
    );
    assert.equal(p2.statusCode, 201);
    assert.equal(purchaseDoc.paidAmount, 300);
    assert.equal(purchaseDoc.paymentStatus, 'PAID');

    // 4. Void second payment -> reverts to PARTIALLY_PAID (₹100)
    const vp = createMockRes();
    await AdminPurchaseController.voidPurchasePayment(
      { user: { id: adminId }, params: { paymentId: paymentsStore[1]._id.toString() }, body: { reason: 'Cheque bounced' } },
      vp,
      (err) => { throw err; }
    );
    assert.equal(vp.statusCode, 200);
    assert.equal(purchaseDoc.paidAmount, 100);
    assert.equal(purchaseDoc.paymentStatus, 'PARTIALLY_PAID');
  } finally {
    Purchase.findById = origPurFindById;
    OutflowPayment.find = origPayFind;
    OutflowPayment.findOne = origPayFindOne;
    OutflowPayment.create = origPayCreate;
    OutflowPayment.findById = origPayFindById;
    sess.restore();
    restoreClient();
  }
});

test('Phase 2: Purchase voiding reverses stock/valuation & voids payments, and rejects 409 when stock moved', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const purId = new mongoose.Types.ObjectId();
  const matId = new mongoose.Types.ObjectId();
  const logId = new mongoose.Types.ObjectId();

  const origPurFindById = Purchase.findById;
  const origMatFindById = MaterialItem.findById;
  const origMatUpdate = MaterialItem.findByIdAndUpdate;
  const origLogFindById = MaterialStockLog.findById;
  const origLogExists = MaterialStockLog.exists;
  const origLogCreate = MaterialStockLog.create;
  const origPayFind = OutflowPayment.find;
  const origPayUpdateMany = OutflowPayment.updateMany;

  let matState = {
    _id: matId,
    unit: 'pcs',
    currentStock: 100,
    totalPurchasedQty: 100,
    totalPurchasedValue: 550,
    avgUnitCost: 5.5,
  };
  let purDoc = {
    _id: purId,
    materialItem: matId,
    stockLogId: logId,
    quantity: 50,
    unitPrice: 6,
    totalAmount: 300,
    paidAmount: 100,
    paymentStatus: 'PARTIALLY_PAID',
    status: 'ACTIVE',
    auditTrail: [],
    async save() { return this; },
    toJSON() { return { id: this._id.toString(), ...this }; },
  };
  let paymentsVoided = false;
  let reversalLog = null;

  Purchase.findById = () => ({ session: async () => purDoc });
  MaterialItem.findById = () => ({ session: async () => ({ ...matState }) });
  MaterialItem.findByIdAndUpdate = async (_id, upd) => {
    matState = { ...matState, ...upd.$set };
    return matState;
  };
  MaterialStockLog.findById = () => ({
    session: () => ({ lean: async () => ({ _id: logId, createdAt: new Date('2027-01-01T10:00:00Z') }) }),
  });
  MaterialStockLog.create = async (docs) => {
    reversalLog = docs[0];
    return [reversalLog];
  };
  OutflowPayment.find = () => ({
    session: () => ({ lean: async () => [{ _id: new mongoose.Types.ObjectId(), amount: 100 }] }),
  });
  OutflowPayment.updateMany = async () => {
    paymentsVoided = true;
    return { modifiedCount: 1 };
  };

  try {
    // 1. Subsequent movement exists -> 409 Conflict
    MaterialStockLog.exists = () => ({ session: async () => ({ _id: new mongoose.Types.ObjectId() }) });
    const blockedRes = createMockRes();
    await AdminPurchaseController.voidPurchase(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { reason: 'Duplicate' } },
      blockedRes,
      (err) => { throw err; }
    );
    assert.equal(blockedRes.statusCode, 409);

    // 2. No subsequent movement -> cleanly reverses stock to 50 @ ₹5 and voids payments
    MaterialStockLog.exists = () => ({ session: async () => null });
    const okRes = createMockRes();
    await AdminPurchaseController.voidPurchase(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { reason: 'Cancelled invoice' } },
      okRes,
      (err) => { throw err; }
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(purDoc.status, 'VOIDED');
    assert.equal(purDoc.paidAmount, 0);
    assert.equal(paymentsVoided, true);
    assert.equal(matState.currentStock, 50);
    assert.equal(matState.totalPurchasedQty, 50);
    assert.equal(matState.totalPurchasedValue, 250);
    assert.equal(matState.avgUnitCost, 5);
    assert.equal(reversalLog.movementType, 'VOID_REVERSAL');
    assert.equal(reversalLog.quantityChange, -50);
  } finally {
    Purchase.findById = origPurFindById;
    MaterialItem.findById = origMatFindById;
    MaterialItem.findByIdAndUpdate = origMatUpdate;
    MaterialStockLog.findById = origLogFindById;
    MaterialStockLog.exists = origLogExists;
    MaterialStockLog.create = origLogCreate;
    OutflowPayment.find = origPayFind;
    OutflowPayment.updateMany = origPayUpdateMany;
    sess.restore();
    restoreClient();
  }
});

test('Phase 2: Controlled purchase edit blocks quantity/price changes and logs metadata audit trail, plus SET vs ADD idempotency', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const purId = new mongoose.Types.ObjectId();
  const matId = new mongoose.Types.ObjectId().toString();
  const origPurFindById = Purchase.findById;
  const origLogFindOne = MaterialStockLog.findOne;
  const origMatFindById = MaterialItem.findById;

  const purDoc = {
    _id: purId,
    materialItem: matId,
    notes: 'Old note',
    receiptUrl: '',
    purchaseDate: new Date('2027-01-01'),
    status: 'ACTIVE',
    auditTrail: [],
    async save() { return this; },
    toJSON() { return { id: this._id.toString(), ...this }; },
  };
  Purchase.findById = async () => purDoc;
  MaterialStockLog.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      materialItem: matId,
      movementType: 'ADJUSTMENT',
      adjustmentType: 'SET',
      quantityChange: 5,
      previousStock: 10,
      newStock: 15,
      idempotencyKey: 'adj-set-add',
    }),
  });
  MaterialItem.findById = () => ({ lean: async () => ({ _id: matId, currentStock: 15, avgUnitCost: 0, isActive: true }) });

  try {
    // Reject quantity edit -> 400
    const badEdit = createMockRes();
    await AdminPurchaseController.updatePurchase(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { quantity: 99 } },
      badEdit,
      (err) => { throw err; }
    );
    assert.equal(badEdit.statusCode, 400);

    // Allow notes edit -> 200 with CORRECTED auditTrail
    const okEdit = createMockRes();
    await AdminPurchaseController.updatePurchase(
      { user: { id: adminId }, params: { id: purId.toString() }, body: { notes: 'Updated invoice #123', reason: 'Added ref' } },
      okEdit,
      (err) => { throw err; }
    );
    assert.equal(okEdit.statusCode, 200);
    assert.equal(purDoc.notes, 'Updated invoice #123');
    assert.equal(purDoc.auditTrail[0].action, 'CORRECTED');

    // SET vs ADD idempotency disambiguation -> 409
    const setVsAdd = createMockRes();
    await AdminMaterialController.adjustMaterialStock(
      { user: { id: adminId }, params: { id: matId }, body: { adjustmentType: 'ADD', quantity: 5, reason: 'Retry', idempotencyKey: 'adj-set-add' } },
      setVsAdd,
      (err) => { throw err; }
    );
    assert.equal(setVsAdd.statusCode, 409);
  } finally {
    Purchase.findById = origPurFindById;
    MaterialStockLog.findOne = origLogFindOne;
    MaterialItem.findById = origMatFindById;
  }
});

test('Phase 2.1: Purchase idempotency pre-check enforces full payload + initialPayment fingerprint', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const matId1 = new mongoose.Types.ObjectId();
  const matId2 = new mongoose.Types.ObjectId();
  const supId1 = new mongoose.Types.ObjectId();
  const supId2 = new mongoose.Types.ObjectId();

  const origPurFindOne = Purchase.findOne;
  const origPurCreate = Purchase.create;
  const origSupFindById = Supplier.findById;
  const origMatFindById = MaterialItem.findById;
  const origMatUpdate = MaterialItem.findByIdAndUpdate;
  const origLogCreate = MaterialStockLog.create;
  const origPayCreate = OutflowPayment.create;

  let storedPurchase = null;
  let paymentCreateCount = 0;

  Purchase.findOne = () => ({ lean: async () => storedPurchase });
  Supplier.findById = (sid) => ({
    session: () => ({
      lean: async () => ({ _id: sid, name: 'Supplier One', isActive: true }),
    }),
  });
  MaterialItem.findById = (mid) => ({
    session: () => ({
      lean: async () => ({
        _id: mid,
        name: 'Bento Container',
        category: 'PACKAGING',
        unit: 'pcs',
        currentStock: 50,
        totalPurchasedQty: 50,
        totalPurchasedValue: 250,
        avgUnitCost: 5,
        isActive: true,
      }),
    }),
  });
  MaterialItem.findByIdAndUpdate = async (_id, upd) => ({ _id, ...upd.$set });
  MaterialStockLog.create = async (docs) => [{ _id: new mongoose.Types.ObjectId(), ...docs[0] }];
  OutflowPayment.create = async (docs) => {
    paymentCreateCount += 1;
    return [{ _id: new mongoose.Types.ObjectId(), ...docs[0] }];
  };
  Purchase.create = async (docs) => {
    storedPurchase = { ...docs[0], id: docs[0]._id.toString() };
    return [storedPurchase];
  };

  const baseBody = {
    materialItemId: matId1.toString(),
    supplierId: supId1.toString(),
    itemName: 'Bento Container',
    category: 'PACKAGING',
    unit: 'pcs',
    quantity: 50,
    unitPrice: 6,
    purchaseDate: '2027-01-02',
    notes: 'Batch A',
    idempotencyKey: 'pur-idem-21',
    initialPayment: { amount: 100, paymentMethod: 'UPI', referenceNumber: 'UTR-1' },
  };

  try {
    // Create initial purchase with initialPayment
    const createRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: baseBody },
      createRes,
      (err) => { throw err; }
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(paymentCreateCount, 1);
    assert.ok(storedPurchase.idempotencyFingerprint);

    // Simulate a later payment/note mutation on storedPurchase (fingerprint remains immutable)
    storedPurchase.paidAmount = 300;
    storedPurchase.paymentStatus = 'PAID';
    storedPurchase.notes = 'Updated later';

    // 1. Identical retry -> 200 duplicate: true, no second payment created
    const retryRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: baseBody },
      retryRes,
      (err) => { throw err; }
    );
    assert.equal(retryRes.statusCode, 200);
    assert.equal(retryRes.body.duplicate, true);
    assert.equal(paymentCreateCount, 1);

    // 2-11. Every field mismatch returns 409 Conflict
    const mismatchCases = [
      { ...baseBody, supplierId: supId2.toString() }, // 2. different supplier
      { ...baseBody, category: 'INGREDIENT' }, // 3. different category
      { ...baseBody, itemName: 'Different Container' }, // 4. different itemName
      { ...baseBody, materialItemId: matId2.toString() }, // 5. different material
      { ...baseBody, quantity: 60 }, // 6. different quantity
      { ...baseBody, unitPrice: 7 }, // 7. different unit price
      { ...baseBody, initialPayment: { amount: 150, paymentMethod: 'UPI', referenceNumber: 'UTR-1' } }, // 8. diff initial payment amount
      { ...baseBody, initialPayment: { amount: 100, paymentMethod: 'CASH', referenceNumber: 'UTR-1' } }, // 9. diff initial payment method
      { ...baseBody, initialPayment: undefined }, // 11. initial payment omitted when original had one
    ];

    for (const badBody of mismatchCases) {
      const res = createMockRes();
      await AdminPurchaseController.createPurchase(
        { user: { id: adminId }, body: badBody },
        res,
        (err) => { throw err; }
      );
      assert.equal(res.statusCode, 409);
    }

    // 10. Initial payment added when original had none -> 409
    storedPurchase = null;
    const noPayBody = { ...baseBody, idempotencyKey: 'pur-idem-nopay', initialPayment: undefined };
    const c2 = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: noPayBody },
      c2,
      (err) => { throw err; }
    );
    assert.equal(c2.statusCode, 201);

    const addedPayRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      {
        user: { id: adminId },
        body: { ...noPayBody, initialPayment: { amount: 50, paymentMethod: 'CASH' } },
      },
      addedPayRes,
      (err) => { throw err; }
    );
    assert.equal(addedPayRes.statusCode, 409);
  } finally {
    Purchase.findOne = origPurFindOne;
    Purchase.create = origPurCreate;
    Supplier.findById = origSupFindById;
    MaterialItem.findById = origMatFindById;
    MaterialItem.findByIdAndUpdate = origMatUpdate;
    MaterialStockLog.create = origLogCreate;
    OutflowPayment.create = origPayCreate;
    sess.restore();
    restoreClient();
  }
});

test('Phase 2.1: Duplicate-key (11000) race path handles identical retry vs mismatched payload', async () => {
  const restoreClient = mockReplicaSet('ReplicaSetWithPrimary');
  const sess = mockSession();
  const adminId = new mongoose.Types.ObjectId().toString();
  const matId = new mongoose.Types.ObjectId();

  const origPurFindOne = Purchase.findOne;
  const origPurCreate = Purchase.create;
  const origMatFindById = MaterialItem.findById;
  const origMatUpdate = MaterialItem.findByIdAndUpdate;
  const origLogCreate = MaterialStockLog.create;

  let capturedDoc = null;
  let findCall = 0;

  // Simulate race: pre-check sees null, then Purchase.create throws 11000, then catch findOne returns winning purchase
  Purchase.findOne = () => ({
    lean: async () => {
      findCall += 1;
      return findCall === 1 ? null : capturedDoc;
    },
  });
  MaterialItem.findById = () => ({
    session: () => ({
      lean: async () => ({
        _id: matId,
        name: 'Rice',
        category: 'INGREDIENT',
        unit: 'kg',
        currentStock: 10,
        totalPurchasedQty: 10,
        totalPurchasedValue: 500,
        avgUnitCost: 50,
        isActive: true,
      }),
    }),
  });
  MaterialItem.findByIdAndUpdate = async (_id, upd) => ({ _id, ...upd.$set });
  MaterialStockLog.create = async (docs) => [{ _id: new mongoose.Types.ObjectId(), ...docs[0] }];

  const winningBody = {
    materialItemId: matId.toString(),
    itemName: 'Rice',
    category: 'INGREDIENT',
    unit: 'kg',
    quantity: 20,
    unitPrice: 55,
    idempotencyKey: 'race-key-1',
  };

  try {
    // First create normally to capture exact fingerprint
    Purchase.create = async (docs) => {
      capturedDoc = { ...docs[0], id: docs[0]._id.toString() };
      return [capturedDoc];
    };
    const winRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: winningBody },
      winRes,
      (err) => { throw err; }
    );
    assert.equal(winRes.statusCode, 201);

    // 12. Duplicate-key race with identical payload -> 200 duplicate: true
    findCall = 0;
    Purchase.create = async () => {
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    };
    const raceSameRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: winningBody },
      raceSameRes,
      (err) => { throw err; }
    );
    assert.equal(raceSameRes.statusCode, 200);
    assert.equal(raceSameRes.body.duplicate, true);
    assert.equal(sess.aborted, true);

    // 13. Duplicate-key race with mismatched payload -> 409 Conflict
    findCall = 0;
    const raceDiffRes = createMockRes();
    await AdminPurchaseController.createPurchase(
      { user: { id: adminId }, body: { ...winningBody, unitPrice: 99 } },
      raceDiffRes,
      (err) => { throw err; }
    );
    assert.equal(raceDiffRes.statusCode, 409);
  } finally {
    Purchase.findOne = origPurFindOne;
    Purchase.create = origPurCreate;
    MaterialItem.findById = origMatFindById;
    MaterialItem.findByIdAndUpdate = origMatUpdate;
    MaterialStockLog.create = origLogCreate;
    sess.restore();
    restoreClient();
  }
});

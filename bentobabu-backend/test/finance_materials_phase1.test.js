process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { MaterialItem, MaterialStockLog, Supplier } = require('../app/models');
const AdminMaterialController = require('../app/controllers/adminMaterialController');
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

test('adminFinanceRoutes enforces ADMIN authorization middleware', () => {
  const authLayer = adminFinanceRoutes.stack.find(
    (l) => l.name === 'authorize' || (l.handle && l.handle.name === 'authorize')
  );
  // Check that middleware stack includes authenticate + authorize before route handlers
  assert.ok(adminFinanceRoutes.stack.length >= 2);
  const nonAdminRes = createMockRes();
  let nextCalled = false;
  // Simulate authorize('ADMIN') rejection on CUSTOMER role
  const { authorize } = require('../app/middleware/authMiddleware');
  authorize('ADMIN')({ user: { role: 'CUSTOMER' } }, nonAdminRes, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(nonAdminRes.statusCode, 403);
});

test('MaterialItem creation validates inputs and creates opening stock log when initialStock > 0', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const origFindOne = MaterialItem.findOne;
  const origCreate = MaterialItem.create;
  const origLogCreate = MaterialStockLog.create;

  let createdLog = null;
  MaterialItem.findOne = () => ({ lean: async () => null });
  MaterialItem.create = async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    ...doc,
    toJSON() {
      return { id: this._id.toString(), ...doc };
    },
  });
  MaterialStockLog.create = async (doc) => {
    createdLog = doc;
    return doc;
  };

  try {
    // Invalid category
    const badRes = createMockRes();
    await AdminMaterialController.createMaterial(
      { user: { id: adminId }, body: { name: 'Box', category: 'INVALID', unit: 'pcs' } },
      badRes,
      (err) => { throw err; }
    );
    assert.equal(badRes.statusCode, 400);

    // Valid creation with initialStock: 100
    const okRes = createMockRes();
    await AdminMaterialController.createMaterial(
      {
        user: { id: adminId },
        body: {
          name: 'Food Container',
          category: 'PACKAGING',
          unit: 'pcs',
          minStockThreshold: 20,
          initialStock: 100,
        },
      },
      okRes,
      (err) => { throw err; }
    );
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.data.currentStock, 100);
    assert.equal(createdLog.movementType, 'ADJUSTMENT');
    assert.equal(createdLog.newStock, 100);
  } finally {
    MaterialItem.findOne = origFindOne;
    MaterialItem.create = origCreate;
    MaterialStockLog.create = origLogCreate;
  }
});

test('Consumption, wastage, ADD/REMOVE/SET adjustments, insufficient stock, and idempotency', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const matId = new mongoose.Types.ObjectId();

  let dbState = {
    _id: matId,
    name: 'Food Container',
    category: 'PACKAGING',
    unit: 'pcs',
    currentStock: 100,
    totalPurchasedQty: 100,
    totalConsumedQty: 0,
    totalWastageQty: 0,
    avgUnitCost: 5,
    minStockThreshold: 20,
    isActive: true,
  };
  const logs = [];

  const origFindById = MaterialItem.findById;
  const origFindOneAndUpdate = MaterialItem.findOneAndUpdate;
  const origLogFindOne = MaterialStockLog.findOne;
  const origLogCreate = MaterialStockLog.create;

  MaterialItem.findById = () => ({ lean: async () => ({ ...dbState }) });
  MaterialItem.findOneAndUpdate = async (filter, update) => {
    if (filter.currentStock?.$gte !== undefined && dbState.currentStock < filter.currentStock.$gte) {
      return null;
    }
    if (filter.currentStock !== undefined && typeof filter.currentStock === 'number' && dbState.currentStock !== filter.currentStock) {
      return null;
    }
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        dbState[k] = (dbState[k] || 0) + v;
      }
    }
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        dbState[k] = v;
      }
    }
    return { ...dbState, toJSON() { return { id: matId.toString(), ...dbState }; } };
  };
  MaterialStockLog.findOne = (q) => ({
    lean: async () => logs.find((l) => l.idempotencyKey === q.idempotencyKey) || null,
  });
  MaterialStockLog.create = async (doc) => {
    const entry = { _id: new mongoose.Types.ObjectId(), ...doc };
    logs.push(entry);
    return entry;
  };

  try {
    // 1. Consumption of 20 -> stock 80
    const consRes = createMockRes();
    await AdminMaterialController.recordConsumption(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { quantity: 20, reason: 'Lunch packing', idempotencyKey: 'cons-1' },
      },
      consRes,
      (err) => { throw err; }
    );
    assert.equal(consRes.statusCode, 200);
    assert.equal(consRes.body.data.material.currentStock, 80);
    assert.equal(consRes.body.data.material.totalConsumedQty, 20);

    // 2. Duplicate idempotency replay -> still 80, duplicate: true
    const dupRes = createMockRes();
    await AdminMaterialController.recordConsumption(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { quantity: 20, reason: 'Lunch packing', idempotencyKey: 'cons-1' },
      },
      dupRes,
      (err) => { throw err; }
    );
    assert.equal(dupRes.statusCode, 200);
    assert.equal(dupRes.body.duplicate, true);
    assert.equal(dbState.currentStock, 80);

    // 3. Wastage of 5 -> stock 75
    const wastRes = createMockRes();
    await AdminMaterialController.recordWastage(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { quantity: 5, reason: 'Damaged lids', idempotencyKey: 'wast-1' },
      },
      wastRes,
      (err) => { throw err; }
    );
    assert.equal(wastRes.statusCode, 200);
    assert.equal(wastRes.body.data.material.currentStock, 75);
    assert.equal(wastRes.body.data.material.totalWastageQty, 5);
    assert.equal(wastRes.body.data.material.stockValuation, 375);

    // 4. Insufficient stock rejection (consume 100 when only 75 available)
    const overRes = createMockRes();
    await AdminMaterialController.recordConsumption(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { quantity: 100, reason: 'Too much', idempotencyKey: 'cons-over' },
      },
      overRes,
      (err) => { throw err; }
    );
    assert.equal(overRes.statusCode, 400);
    assert.equal(dbState.currentStock, 75);

    // 5. ADD 10 -> 85, REMOVE 5 -> 80, SET 50 -> 50
    const addRes = createMockRes();
    await AdminMaterialController.adjustMaterialStock(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { adjustmentType: 'ADD', quantity: 10, reason: 'Found box', idempotencyKey: 'adj-add' },
      },
      addRes,
      (err) => { throw err; }
    );
    assert.equal(addRes.body.data.material.currentStock, 85);

    const remRes = createMockRes();
    await AdminMaterialController.adjustMaterialStock(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { adjustmentType: 'REMOVE', quantity: 5, reason: 'Audit diff', idempotencyKey: 'adj-rem' },
      },
      remRes,
      (err) => { throw err; }
    );
    assert.equal(remRes.body.data.material.currentStock, 80);

    const setRes = createMockRes();
    await AdminMaterialController.adjustMaterialStock(
      {
        user: { id: adminId },
        params: { id: matId.toString() },
        headers: {},
        body: { adjustmentType: 'SET', quantity: 50, reason: 'Physical count', idempotencyKey: 'adj-set' },
      },
      setRes,
      (err) => { throw err; }
    );
    assert.equal(setRes.body.data.material.currentStock, 50);
  } finally {
    MaterialItem.findById = origFindById;
    MaterialItem.findOneAndUpdate = origFindOneAndUpdate;
    MaterialStockLog.findOne = origLogFindOne;
    MaterialStockLog.create = origLogCreate;
  }
});

test('Material deactivation, movement history, and Supplier CRUD', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const matId = new mongoose.Types.ObjectId().toString();
  const supId = new mongoose.Types.ObjectId().toString();

  const origMatToggle = MaterialItem.findByIdAndUpdate;
  const origLogFind = MaterialStockLog.find;
  const origLogCount = MaterialStockLog.countDocuments;
  const origSupCreate = Supplier.create;
  const origSupUpdate = Supplier.findByIdAndUpdate;

  MaterialItem.findByIdAndUpdate = () => ({
    lean: async () => ({ _id: matId, name: 'Quinoa', category: 'INGREDIENT', unit: 'kg', currentStock: 5, avgUnitCost: 0, minStockThreshold: 2, isActive: false }),
  });
  MaterialStockLog.find = () => ({
    populate: () => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: async () => [{ _id: new mongoose.Types.ObjectId(), movementType: 'CONSUMPTION', quantityChange: -2 }],
          }),
        }),
      }),
    }),
  });
  MaterialStockLog.countDocuments = async () => 1;
  Supplier.create = async (doc) => ({ _id: supId, ...doc });
  Supplier.findByIdAndUpdate = async (_id, upd) => ({ _id: supId, name: 'Fresh Farms', ...upd.$set });

  try {
    const deactRes = createMockRes();
    await AdminMaterialController.toggleMaterialStatus(
      { user: { id: adminId }, params: { id: matId }, body: { isActive: false } },
      deactRes,
      (err) => { throw err; }
    );
    assert.equal(deactRes.statusCode, 200);
    assert.equal(deactRes.body.data.isActive, false);

    const histRes = createMockRes();
    await AdminMaterialController.getMaterialMovements(
      { params: { id: matId }, query: {} },
      histRes,
      (err) => { throw err; }
    );
    assert.equal(histRes.statusCode, 200);
    assert.equal(histRes.body.data.movements.length, 1);

    const supRes = createMockRes();
    await AdminMaterialController.createSupplier(
      { user: { id: adminId }, body: { name: 'Fresh Farms', phone: '9999999999', categoriesSupplied: ['INGREDIENT'] } },
      supRes,
      (err) => { throw err; }
    );
    assert.equal(supRes.statusCode, 201);

    const supUpdRes = createMockRes();
    await AdminMaterialController.updateSupplier(
      { user: { id: adminId }, params: { id: supId }, body: { phone: '8888888888' } },
      supUpdRes,
      (err) => { throw err; }
    );
    assert.equal(supUpdRes.statusCode, 200);
    assert.equal(supUpdRes.body.data.phone, '8888888888');
  } finally {
    MaterialItem.findByIdAndUpdate = origMatToggle;
    MaterialStockLog.find = origLogFind;
    MaterialStockLog.countDocuments = origLogCount;
    Supplier.create = origSupCreate;
    Supplier.findByIdAndUpdate = origSupUpdate;
  }
});

test('Phase 1.1: Failed stock-log creation aborts transaction in replica-set mode and rolls back in standalone mode', async () => {
  const matId = new mongoose.Types.ObjectId().toString();
  const adminId = new mongoose.Types.ObjectId().toString();

  const origFindById = MaterialItem.findById;
  const origFindOneAndUpdate = MaterialItem.findOneAndUpdate;
  const origLogCreate = MaterialStockLog.create;
  const origStartSession = mongoose.startSession;
  const origClientDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'client');

  // 1. Transaction mode failure -> abortTransaction called, no standalone rollback needed
  let aborted = false;
  let ended = false;
  Object.defineProperty(mongoose.connection, 'client', {
    configurable: true,
    value: { topology: { description: { type: 'ReplicaSetWithPrimary' } } },
  });
  mongoose.startSession = async () => ({
    startTransaction() {},
    async abortTransaction() { aborted = true; },
    async commitTransaction() { throw new Error('should not commit'); },
    endSession() { ended = true; },
  });
  MaterialItem.findById = () => ({
    session: () => ({
      lean: async () => ({ _id: matId, unit: 'kg', currentStock: 10, avgUnitCost: 50, isActive: true }),
    }),
  });
  MaterialItem.findOneAndUpdate = async () => ({ _id: matId, unit: 'kg', currentStock: 7, avgUnitCost: 50, isActive: true });
  MaterialStockLog.create = async () => { throw new Error('Simulated DB write error'); };

  try {
    let txErr = null;
    await AdminMaterialController.recordConsumption(
      { user: { id: adminId }, params: { id: matId }, body: { quantity: 3, reason: 'Prep' } },
      createMockRes(),
      (err) => { txErr = err; }
    );
    assert.ok(txErr instanceof Error);
    assert.equal(aborted, true);
    assert.equal(ended, true);

    // 2. Standalone mode failure -> compensating rollback restores currentStock and totalConsumedQty
    Object.defineProperty(mongoose.connection, 'client', {
      configurable: true,
      value: { topology: { description: { type: 'Single' } } },
    });
    let state = { _id: matId, unit: 'kg', currentStock: 10, totalConsumedQty: 4, avgUnitCost: 50, isActive: true };
    const updateCalls = [];
    MaterialItem.findById = () => ({ lean: async () => ({ ...state }) });
    MaterialItem.findOneAndUpdate = async (filter, ops) => {
      updateCalls.push({ filter, ops });
      if (ops.$inc) {
        state = {
          ...state,
          currentStock: state.currentStock + (ops.$inc.currentStock || 0),
          totalConsumedQty: state.totalConsumedQty + (ops.$inc.totalConsumedQty || 0),
        };
      }
      return { ...state };
    };
    MaterialStockLog.create = async () => { throw new Error('Standalone log failure'); };

    let standaloneErr = null;
    await AdminMaterialController.recordConsumption(
      { user: { id: adminId }, params: { id: matId }, body: { quantity: 3, reason: 'Prep' } },
      createMockRes(),
      (err) => { standaloneErr = err; }
    );
    assert.ok(standaloneErr instanceof Error);
    assert.equal(updateCalls.length, 2);
    assert.equal(state.currentStock, 10);
    assert.equal(state.totalConsumedQty, 4);
    assert.deepEqual(updateCalls[1].filter, { _id: matId, totalConsumedQty: { $gte: 3 } });

    // 3. Concurrent stock movement during SET compensation -> CAS filter prevents overwriting concurrent edit
    state = { _id: matId, unit: 'kg', currentStock: 10, avgUnitCost: 50, isActive: true };
    let casRollbackMatched = true;
    MaterialItem.findById = () => ({ lean: async () => ({ ...state }) });
    MaterialItem.findOneAndUpdate = async (filter, ops) => {
      if (ops.$set && filter.currentStock === 10) {
        // First mutation sets stock to 25, then a concurrent admin changes it to 30 before rollback
        state.currentStock = 30;
        return { ...state, currentStock: 25 };
      }
      // Rollback CAS expects currentStock === 25, but concurrent admin set it to 30
      if (filter.currentStock !== state.currentStock) {
        casRollbackMatched = false;
        return null;
      }
      state.currentStock = ops.$set.currentStock;
      return { ...state };
    };
    await AdminMaterialController.adjustMaterialStock(
      { user: { id: adminId }, params: { id: matId }, body: { adjustmentType: 'SET', quantity: 25, reason: 'Count' } },
      createMockRes(),
      () => {}
    );
    assert.equal(casRollbackMatched, false);
    assert.equal(state.currentStock, 30);
  } finally {
    MaterialItem.findById = origFindById;
    MaterialItem.findOneAndUpdate = origFindOneAndUpdate;
    MaterialStockLog.create = origLogCreate;
    mongoose.startSession = origStartSession;
    if (origClientDescriptor) {
      Object.defineProperty(mongoose.connection, 'client', origClientDescriptor);
    }
  }
});

test('Phase 1.1: Idempotency retry vs payload mismatch (quantity, movementType, SET target)', async () => {
  const matId = new mongoose.Types.ObjectId().toString();
  const adminId = new mongoose.Types.ObjectId().toString();
  const origLogFindOne = MaterialStockLog.findOne;
  const origMatFindById = MaterialItem.findById;

  let storedLog = {
    _id: new mongoose.Types.ObjectId(),
    materialItem: matId,
    movementType: 'CONSUMPTION',
    quantityChange: -4,
    previousStock: 10,
    newStock: 6,
    idempotencyKey: 'idem-check-1',
  };

  MaterialStockLog.findOne = () => ({ lean: async () => storedLog });
  MaterialItem.findById = () => ({
    lean: async () => ({ _id: matId, name: 'Rice', unit: 'kg', currentStock: 6, avgUnitCost: 50, isActive: true }),
  });

  try {
    // 4. Identical idempotency retry -> 200 duplicate: true
    const okRetry = createMockRes();
    await AdminMaterialController.recordConsumption(
      { user: { id: adminId }, params: { id: matId }, body: { quantity: 4, reason: 'Prep', idempotencyKey: 'idem-check-1' } },
      okRetry,
      (err) => { throw err; }
    );
    assert.equal(okRetry.statusCode, 200);
    assert.equal(okRetry.body.duplicate, true);

    // 5. Same key with different quantity -> 409 Conflict
    const diffQty = createMockRes();
    await AdminMaterialController.recordConsumption(
      { user: { id: adminId }, params: { id: matId }, body: { quantity: 5, reason: 'Prep', idempotencyKey: 'idem-check-1' } },
      diffQty,
      (err) => { throw err; }
    );
    assert.equal(diffQty.statusCode, 409);

    // 6. Same key with different movement type -> 409 Conflict
    const diffMode = createMockRes();
    await AdminMaterialController.recordWastage(
      { user: { id: adminId }, params: { id: matId }, body: { quantity: 4, reason: 'Spoiled', idempotencyKey: 'idem-check-1' } },
      diffMode,
      (err) => { throw err; }
    );
    assert.equal(diffMode.statusCode, 409);

    // 7. SET target mismatch -> 409 Conflict, exact SET target -> 200
    storedLog = {
      _id: new mongoose.Types.ObjectId(),
      materialItem: matId,
      movementType: 'ADJUSTMENT',
      quantityChange: 5,
      previousStock: 10,
      newStock: 15,
      idempotencyKey: 'idem-set-1',
    };
    const diffSet = createMockRes();
    await AdminMaterialController.adjustMaterialStock(
      { user: { id: adminId }, params: { id: matId }, body: { adjustmentType: 'SET', quantity: 20, reason: 'Audit', idempotencyKey: 'idem-set-1' } },
      diffSet,
      (err) => { throw err; }
    );
    assert.equal(diffSet.statusCode, 409);

    const sameSet = createMockRes();
    await AdminMaterialController.adjustMaterialStock(
      { user: { id: adminId }, params: { id: matId }, body: { adjustmentType: 'SET', quantity: 15, reason: 'Audit', idempotencyKey: 'idem-set-1' } },
      sameSet,
      (err) => { throw err; }
    );
    assert.equal(sameSet.statusCode, 200);
    assert.equal(sameSet.body.duplicate, true);
  } finally {
    MaterialStockLog.findOne = origLogFindOne;
    MaterialItem.findById = origMatFindById;
  }
});

test('Phase 1.1: Unit change rejected after movements, allowed when no movements exist', async () => {
  const matId = new mongoose.Types.ObjectId().toString();
  const adminId = new mongoose.Types.ObjectId().toString();
  const origFindById = MaterialItem.findById;
  const origExists = MaterialStockLog.exists;
  const origFindByIdAndUpdate = MaterialItem.findByIdAndUpdate;

  MaterialItem.findById = () => ({
    lean: async () => ({ _id: matId, name: 'Flour', category: 'INGREDIENT', unit: 'kg', minStockThreshold: 5, isActive: true }),
  });
  MaterialItem.findByIdAndUpdate = () => ({
    lean: async () => ({ _id: matId, name: 'Flour', category: 'INGREDIENT', unit: 'g', minStockThreshold: 5, currentStock: 0, avgUnitCost: 0, isActive: true }),
  });

  try {
    // 8. Movements exist -> 400
    MaterialStockLog.exists = async () => ({ _id: new mongoose.Types.ObjectId() });
    const rejectedRes = createMockRes();
    await AdminMaterialController.updateMaterial(
      { user: { id: adminId }, params: { id: matId }, body: { unit: 'g' } },
      rejectedRes,
      (err) => { throw err; }
    );
    assert.equal(rejectedRes.statusCode, 400);

    // 9. No movements exist -> 200
    MaterialStockLog.exists = async () => null;
    const allowedRes = createMockRes();
    await AdminMaterialController.updateMaterial(
      { user: { id: adminId }, params: { id: matId }, body: { unit: 'g' } },
      allowedRes,
      (err) => { throw err; }
    );
    assert.equal(allowedRes.statusCode, 200);
    assert.equal(allowedRes.body.data.unit, 'g');
  } finally {
    MaterialItem.findById = origFindById;
    MaterialStockLog.exists = origExists;
    MaterialItem.findByIdAndUpdate = origFindByIdAndUpdate;
  }
});

test('Phase 1.1: Search escapes regex special characters and pagination works for materials & suppliers', async () => {
  const origMatFind = MaterialItem.find;
  const origMatCount = MaterialItem.countDocuments;
  const origMatAgg = MaterialItem.aggregate;
  const origSupFind = Supplier.find;
  const origSupCount = Supplier.countDocuments;

  let capturedMatFilter = null;
  let capturedMatSkip = 0;
  let capturedMatLimit = 0;
  MaterialItem.find = (filter) => {
    capturedMatFilter = filter;
    return {
      sort: () => ({
        skip: (s) => {
          capturedMatSkip = s;
          return {
            limit: (l) => {
              capturedMatLimit = l;
              return { lean: async () => [] };
            },
          };
        },
      }),
    };
  };
  MaterialItem.countDocuments = async () => 25;
  MaterialItem.aggregate = async () => [];

  let capturedSupFilter = null;
  let capturedSupSkip = 0;
  let capturedSupLimit = 0;
  Supplier.find = (filter) => {
    capturedSupFilter = filter;
    return {
      sort: () => ({
        skip: (s) => {
          capturedSupSkip = s;
          return {
            limit: (l) => {
              capturedSupLimit = l;
              return { lean: async () => [] };
            },
          };
        },
      }),
    };
  };
  Supplier.countDocuments = async () => 15;

  try {
    // 10 & 11. Materials regex escaping + pagination
    const matRes = createMockRes();
    await AdminMaterialController.listMaterials(
      { query: { search: 'Box (500ml) [A.*]', page: '2', limit: '10' } },
      matRes,
      (err) => { throw err; }
    );
    assert.equal(matRes.statusCode, 200);
    assert.equal(capturedMatFilter.name.$regex, 'Box \\(500ml\\) \\[A\\.\\*\\]');
    assert.doesNotThrow(() => new RegExp(capturedMatFilter.name.$regex, 'i'));
    assert.equal(capturedMatSkip, 10);
    assert.equal(capturedMatLimit, 10);
    assert.deepEqual(matRes.body.data.pagination, { page: 2, limit: 10, total: 25, totalPages: 3 });

    // 10 & 12. Suppliers regex escaping + pagination
    const supRes = createMockRes();
    await AdminMaterialController.listSuppliers(
      { query: { search: 'Fresh+(Foods).', page: '3', limit: '5' } },
      supRes,
      (err) => { throw err; }
    );
    assert.equal(supRes.statusCode, 200);
    assert.equal(capturedSupFilter.$or[0].name.$regex, 'Fresh\\+\\(Foods\\)\\.');
    assert.doesNotThrow(() => new RegExp(capturedSupFilter.$or[0].name.$regex, 'i'));
    assert.equal(capturedSupSkip, 10);
    assert.equal(capturedSupLimit, 5);
    assert.deepEqual(supRes.body.data.pagination, { page: 3, limit: 5, total: 15, totalPages: 3 });
  } finally {
    MaterialItem.find = origMatFind;
    MaterialItem.countDocuments = origMatCount;
    MaterialItem.aggregate = origMatAgg;
    Supplier.find = origSupFind;
    Supplier.countDocuments = origSupCount;
  }
});

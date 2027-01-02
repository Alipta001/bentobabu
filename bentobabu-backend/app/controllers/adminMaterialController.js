const mongoose = require('mongoose');
const { MaterialItem, MaterialStockLog, Supplier } = require('../models');
const { MATERIAL_CATEGORIES, MATERIAL_UNITS } = require('../models/MaterialItem');

const roundCurrency = (val) => Math.round((Number(val) || 0) * 100) / 100;
const roundQty = (val) => Math.round((Number(val) || 0) * 1000) / 1000;
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isIdempotencyPayloadMatch(existingLog, { mode, adjustmentType, qty }) {
  if (!existingLog || existingLog.movementType !== mode) return false;
  if (mode === 'CONSUMPTION' || mode === 'WASTAGE') {
    return existingLog.quantityChange < 0 && roundQty(Math.abs(existingLog.quantityChange)) === roundQty(qty);
  }
  if (mode === 'ADJUSTMENT') {
    if (existingLog.adjustmentType && existingLog.adjustmentType !== adjustmentType) {
      return false;
    }
    if (adjustmentType === 'SET') {
      return roundQty(existingLog.newStock) === roundQty(qty);
    }
    if (adjustmentType === 'ADD') {
      return existingLog.quantityChange > 0 && roundQty(existingLog.quantityChange) === roundQty(qty);
    }
    if (adjustmentType === 'REMOVE') {
      return existingLog.quantityChange < 0 && roundQty(Math.abs(existingLog.quantityChange)) === roundQty(qty);
    }
  }
  return false;
}

async function rollbackStandaloneStockUpdate({ id, mode, adjustmentType, qty, previousStock, newStock }) {
  let rollbackFilter = { _id: id };
  let rollbackOps = null;

  if (mode === 'CONSUMPTION') {
    rollbackFilter.totalConsumedQty = { $gte: qty };
    rollbackOps = { $inc: { currentStock: qty, totalConsumedQty: -qty } };
  } else if (mode === 'WASTAGE') {
    rollbackFilter.totalWastageQty = { $gte: qty };
    rollbackOps = { $inc: { currentStock: qty, totalWastageQty: -qty } };
  } else if (adjustmentType === 'ADD') {
    rollbackFilter.currentStock = { $gte: qty };
    rollbackOps = { $inc: { currentStock: -qty } };
  } else if (adjustmentType === 'REMOVE') {
    rollbackOps = { $inc: { currentStock: qty } };
  } else if (adjustmentType === 'SET') {
    rollbackFilter.currentStock = newStock;
    rollbackOps = { $set: { currentStock: previousStock } };
  }

  if (!rollbackOps) return null;
  return MaterialItem.findOneAndUpdate(rollbackFilter, rollbackOps, { returnDocument: 'after' });
}

function isReplicaSetSupported() {
  try {
    const topoType = mongoose.connection?.client?.topology?.description?.type;
    return topoType === 'ReplicaSetWithPrimary' || topoType === 'Sharded';
  } catch {
    return false;
  }
}

function formatMaterial(doc) {
  if (!doc) return null;
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  if (obj._id && !obj.id) {
    obj.id = obj._id.toString();
    delete obj._id;
  }
  const currentStock = Number(obj.currentStock) || 0;
  const avgUnitCost = Number(obj.avgUnitCost) || 0;
  const minStockThreshold = Number(obj.minStockThreshold) || 0;
  obj.stockValuation = roundCurrency(currentStock * avgUnitCost);
  obj.isLowStock = Boolean(obj.isActive) && currentStock <= minStockThreshold;
  return obj;
}

function parsePositiveNumber(raw, allowZero = false) {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  if (allowZero ? num < 0 : num <= 0) return null;
  return roundQty(num);
}

function parseOptionalDate(raw) {
  if (raw === undefined || raw === null || raw === '') return new Date();
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

class AdminMaterialController {
  /**
   * GET /api/v1/admin/finance/materials
   */
  static async listMaterials(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const { search, category, isActive, lowStock } = req.query;

      const filter = {};
      if (typeof search === 'string' && search.trim()) {
        filter.name = { $regex: escapeRegex(search.trim()), $options: 'i' };
      }
      if (typeof category === 'string' && category.trim() && category.toUpperCase() !== 'ALL') {
        const cat = category.trim().toUpperCase();
        if (!MATERIAL_CATEGORIES.includes(cat)) {
          return res.status(400).json({ success: false, message: 'Invalid material category.' });
        }
        filter.category = cat;
      }
      if (isActive === 'true') filter.isActive = true;
      else if (isActive === 'false') filter.isActive = false;

      if (lowStock === 'true') {
        filter.isActive = true;
        filter.$expr = { $lte: ['$currentStock', '$minStockThreshold'] };
      }

      const [materials, total, summaryAgg] = await Promise.all([
        MaterialItem.find(filter)
          .sort({ isActive: -1, name: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        MaterialItem.countDocuments(filter),
        MaterialItem.aggregate([
          { $match: { isActive: true } },
          {
            $group: {
              _id: null,
              totalActiveMaterials: { $sum: 1 },
              lowStockCount: {
                $sum: {
                  $cond: [{ $lte: ['$currentStock', '$minStockThreshold'] }, 1, 0],
                },
              },
              totalStockValuation: {
                $sum: { $multiply: ['$currentStock', '$avgUnitCost'] },
              },
            },
          },
        ]),
      ]);

      const stats = summaryAgg[0] || {};
      return res.status(200).json({
        success: true,
        data: {
          materials: materials.map(formatMaterial),
          summary: {
            totalActiveMaterials: stats.totalActiveMaterials || 0,
            lowStockCount: stats.lowStockCount || 0,
            totalStockValuation: roundCurrency(stats.totalStockValuation || 0),
          },
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/materials
   */
  static async createMaterial(req, res, next) {
    try {
      const body = req.body || {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const category = typeof body.category === 'string' ? body.category.trim().toUpperCase() : '';
      const unit = typeof body.unit === 'string' ? body.unit.trim() : '';

      if (!name || name.length > 150) {
        return res.status(400).json({
          success: false,
          message: 'Material name is required and cannot exceed 150 characters.',
        });
      }
      if (!MATERIAL_CATEGORIES.includes(category)) {
        return res.status(400).json({
          success: false,
          message: `Invalid category. Allowed: ${MATERIAL_CATEGORIES.join(', ')}.`,
        });
      }
      if (!MATERIAL_UNITS.includes(unit)) {
        return res.status(400).json({
          success: false,
          message: `Invalid unit. Allowed: ${MATERIAL_UNITS.join(', ')}.`,
        });
      }

      const minStockThreshold =
        body.minStockThreshold === undefined ? 0 : parsePositiveNumber(body.minStockThreshold, true);
      if (minStockThreshold === null) {
        return res.status(400).json({
          success: false,
          message: 'minStockThreshold must be a non-negative number.',
        });
      }

      const initialStock =
        body.initialStock === undefined ? 0 : parsePositiveNumber(body.initialStock, true);
      if (initialStock === null) {
        return res.status(400).json({
          success: false,
          message: 'initialStock must be a non-negative number.',
        });
      }

      const existing = await MaterialItem.findOne({
        name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
        unit,
        isActive: true,
      }).lean();
      if (existing) {
        return res.status(409).json({
          success: false,
          message: `An active material "${name}" (${unit}) already exists.`,
        });
      }

      const adminId = req.user.id;
      const material = await MaterialItem.create({
        name,
        category,
        unit,
        currentStock: initialStock,
        minStockThreshold,
        isActive: true,
        createdBy: adminId,
      });

      if (initialStock > 0) {
        await MaterialStockLog.create({
          materialItem: material._id,
          movementType: 'ADJUSTMENT',
          quantityChange: initialStock,
          previousStock: 0,
          newStock: initialStock,
          unitCost: 0,
          totalCost: 0,
          movementDate: new Date(),
          reason: 'Opening stock on material creation',
          referenceType: 'ADJUSTMENT',
          admin: adminId,
        });
      }

      return res.status(201).json({
        success: true,
        message: 'Material created successfully.',
        data: formatMaterial(material),
      });
    } catch (error) {
      if (error && error.code === 11000) {
        return res.status(409).json({
          success: false,
          message: 'A material with this name and unit already exists.',
        });
      }
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/finance/materials/:id
   */
  static async getMaterialDetail(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid material ID.' });
      }
      const material = await MaterialItem.findById(id).lean();
      if (!material) {
        return res.status(404).json({ success: false, message: 'Material not found.' });
      }
      return res.status(200).json({ success: true, data: formatMaterial(material) });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/finance/materials/:id
   */
  static async updateMaterial(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid material ID.' });
      }

      const body = req.body || {};
      const updates = {};

      if (body.name !== undefined) {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 150) {
          return res.status(400).json({
            success: false,
            message: 'Material name must be between 1 and 150 characters.',
          });
        }
        updates.name = name;
      }

      if (body.category !== undefined) {
        const category = typeof body.category === 'string' ? body.category.trim().toUpperCase() : '';
        if (!MATERIAL_CATEGORIES.includes(category)) {
          return res.status(400).json({
            success: false,
            message: `Invalid category. Allowed: ${MATERIAL_CATEGORIES.join(', ')}.`,
          });
        }
        updates.category = category;
      }

      const existingMaterial = await MaterialItem.findById(id).lean();
      if (!existingMaterial) {
        return res.status(404).json({ success: false, message: 'Material not found.' });
      }

      if (body.unit !== undefined) {
        const unit = typeof body.unit === 'string' ? body.unit.trim() : '';
        if (!MATERIAL_UNITS.includes(unit)) {
          return res.status(400).json({
            success: false,
            message: `Invalid unit. Allowed: ${MATERIAL_UNITS.join(', ')}.`,
          });
        }
        if (unit !== existingMaterial.unit) {
          const hasMovements = await MaterialStockLog.exists({ materialItem: id });
          if (hasMovements) {
            return res.status(400).json({
              success: false,
              message: 'Cannot change unit after stock movements have been recorded for this material.',
            });
          }
        }
        updates.unit = unit;
      }

      if (body.minStockThreshold !== undefined) {
        const threshold = parsePositiveNumber(body.minStockThreshold, true);
        if (threshold === null) {
          return res.status(400).json({
            success: false,
            message: 'minStockThreshold must be a non-negative number.',
          });
        }
        updates.minStockThreshold = threshold;
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ success: false, message: 'No valid fields provided for update.' });
      }

      updates.updatedBy = req.user.id;
      const updated = await MaterialItem.findByIdAndUpdate(
        id,
        { $set: updates },
        { returnDocument: 'after', runValidators: true }
      ).lean();

      if (!updated) {
        return res.status(404).json({ success: false, message: 'Material not found.' });
      }

      return res.status(200).json({
        success: true,
        message: 'Material updated successfully.',
        data: formatMaterial(updated),
      });
    } catch (error) {
      if (error && error.code === 11000) {
        return res.status(409).json({
          success: false,
          message: 'Another active material with this name and unit already exists.',
        });
      }
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/finance/materials/:id/status
   */
  static async toggleMaterialStatus(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid material ID.' });
      }
      if (typeof req.body?.isActive !== 'boolean') {
        return res.status(400).json({ success: false, message: 'isActive boolean is required.' });
      }

      const updated = await MaterialItem.findByIdAndUpdate(
        id,
        { $set: { isActive: req.body.isActive, updatedBy: req.user.id } },
        { returnDocument: 'after' }
      ).lean();

      if (!updated) {
        return res.status(404).json({ success: false, message: 'Material not found.' });
      }

      return res.status(200).json({
        success: true,
        message: updated.isActive ? 'Material reactivated.' : 'Material deactivated.',
        data: formatMaterial(updated),
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/finance/materials/:id/movements
   */
  static async getMaterialMovements(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid material ID.' });
      }

      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
      const filter = { materialItem: id };

      if (typeof req.query.movementType === 'string' && req.query.movementType.toUpperCase() !== 'ALL') {
        filter.movementType = req.query.movementType.trim().toUpperCase();
      }

      const [logs, total] = await Promise.all([
        MaterialStockLog.find(filter)
          .populate('admin', 'name email role')
          .sort({ movementDate: -1, createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        MaterialStockLog.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          movements: logs.map((l) => ({
            ...l,
            id: l._id ? l._id.toString() : l.id,
          })),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Shared atomic stock movement handler for CONSUMPTION, WASTAGE, and ADJUSTMENT
   */
  static async executeStockMovement({ req, res, next, mode }) {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid material ID.' });
    }

    const body = req.body || {};
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason || reason.length > 300) {
      return res.status(400).json({
        success: false,
        message: 'A reason (1–300 characters) is required for every stock movement.',
      });
    }

    const movementDate = parseOptionalDate(body.movementDate);
    if (!movementDate) {
      return res.status(400).json({ success: false, message: 'Invalid movementDate provided.' });
    }

    const idempotencyKey =
      (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
      (typeof req.headers?.['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
      null;

    let adjustmentType = null;
    if (mode === 'ADJUSTMENT') {
      adjustmentType =
        typeof body.adjustmentType === 'string' ? body.adjustmentType.trim().toUpperCase() : '';
      if (!['ADD', 'REMOVE', 'SET'].includes(adjustmentType)) {
        return res.status(400).json({
          success: false,
          message: 'adjustmentType must be ADD, REMOVE, or SET.',
        });
      }
    }

    const allowZero = mode === 'ADJUSTMENT' && adjustmentType === 'SET';
    const qty = parsePositiveNumber(body.quantity, allowZero);
    if (qty === null) {
      return res.status(400).json({
        success: false,
        message: allowZero
          ? 'Quantity must be a non-negative number.'
          : 'Quantity must be a positive number greater than 0.',
      });
    }

    if (idempotencyKey) {
      const existingLog = await MaterialStockLog.findOne({
        materialItem: id,
        idempotencyKey,
      }).lean();
      if (existingLog) {
        if (!isIdempotencyPayloadMatch(existingLog, { mode, adjustmentType, qty })) {
          return res.status(409).json({
            success: false,
            message: 'Idempotency key was already used with a different stock movement payload.',
          });
        }
        const currentMat = await MaterialItem.findById(id).lean();
        return res.status(200).json({
          success: true,
          duplicate: true,
          message: 'Duplicate request detected; returning existing stock movement.',
          data: {
            material: formatMaterial(currentMat),
            movement: { ...existingLog, id: existingLog._id?.toString() },
          },
        });
      }
    }

    const session = isReplicaSetSupported() ? await mongoose.startSession() : null;
    if (session) session.startTransaction();

    let updatedMat = null;
    let previousStock = 0;

    try {
      const existingQuery = MaterialItem.findById(id);
      const currentMat = session ? await existingQuery.session(session).lean() : await existingQuery.lean();

      if (!currentMat) {
        if (session) {
          await session.abortTransaction();
          session.endSession();
        }
        return res.status(404).json({ success: false, message: 'Material not found.' });
      }

      if (!currentMat.isActive) {
        if (session) {
          await session.abortTransaction();
          session.endSession();
        }
        return res.status(400).json({
          success: false,
          message: 'Cannot record stock movement for an inactive material. Reactivate it first.',
        });
      }

      previousStock = roundQty(currentMat.currentStock);
      let newStock;
      let quantityChange;
      let findFilter = { _id: id, isActive: true };
      let updateOps;

      if (mode === 'CONSUMPTION') {
        findFilter.currentStock = { $gte: qty };
        quantityChange = -qty;
        newStock = roundQty(previousStock - qty);
        updateOps = {
          $inc: { currentStock: -qty, totalConsumedQty: qty },
          $set: { updatedBy: req.user.id },
        };
      } else if (mode === 'WASTAGE') {
        findFilter.currentStock = { $gte: qty };
        quantityChange = -qty;
        newStock = roundQty(previousStock - qty);
        updateOps = {
          $inc: { currentStock: -qty, totalWastageQty: qty },
          $set: { updatedBy: req.user.id },
        };
      } else if (adjustmentType === 'ADD') {
        quantityChange = qty;
        newStock = roundQty(previousStock + qty);
        updateOps = {
          $inc: { currentStock: qty },
          $set: { updatedBy: req.user.id },
        };
      } else if (adjustmentType === 'REMOVE') {
        findFilter.currentStock = { $gte: qty };
        quantityChange = -qty;
        newStock = roundQty(previousStock - qty);
        updateOps = {
          $inc: { currentStock: -qty },
          $set: { updatedBy: req.user.id },
        };
      } else {
        // SET
        findFilter.currentStock = currentMat.currentStock;
        newStock = qty;
        quantityChange = roundQty(qty - previousStock);
        updateOps = {
          $set: { currentStock: qty, updatedBy: req.user.id },
        };
      }

      if (newStock < 0) {
        if (session) {
          await session.abortTransaction();
          session.endSession();
        }
        return res.status(400).json({
          success: false,
          message: `Insufficient stock. Available: ${previousStock} ${currentMat.unit}, requested: ${qty} ${currentMat.unit}.`,
        });
      }

      const updateOpts = session ? { returnDocument: 'after', session } : { returnDocument: 'after' };
      updatedMat = await MaterialItem.findOneAndUpdate(findFilter, updateOps, updateOpts);

      if (!updatedMat) {
        if (session) {
          await session.abortTransaction();
          session.endSession();
        }
        return res.status(409).json({
          success: false,
          message: 'Insufficient stock or concurrent stock update occurred. Please retry.',
        });
      }

      const unitCost = roundCurrency(currentMat.avgUnitCost || 0);
      const totalCost = roundCurrency(Math.abs(quantityChange) * unitCost);

      const logDoc = {
        materialItem: updatedMat._id,
        movementType: mode,
        quantityChange,
        previousStock,
        newStock: roundQty(updatedMat.currentStock),
        unitCost,
        totalCost,
        movementDate,
        reason,
        referenceType: mode === 'ADJUSTMENT' ? 'ADJUSTMENT' : 'MANUAL',
        ...(mode === 'ADJUSTMENT' && adjustmentType ? { adjustmentType } : {}),
        admin: req.user.id,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      };

      const createdLogs = session
        ? await MaterialStockLog.create([logDoc], { session })
        : [await MaterialStockLog.create(logDoc)];

      if (session) {
        await session.commitTransaction();
        session.endSession();
      }

      return res.status(200).json({
        success: true,
        message: 'Stock movement recorded successfully.',
        data: {
          material: formatMaterial(updatedMat),
          movement: createdLogs[0],
        },
      });
    } catch (error) {
      if (session) {
        await session.abortTransaction().catch(() => {});
        session.endSession();
      } else if (updatedMat) {
        const rolledBack = await rollbackStandaloneStockUpdate({
          id,
          mode,
          adjustmentType,
          qty,
          previousStock,
          newStock: roundQty(updatedMat.currentStock),
        }).catch((rbErr) => {
          console.error('[Finance] Standalone stock rollback failed:', rbErr);
          return null;
        });
        if (!rolledBack) {
          console.error('[Finance] Standalone stock rollback could not safely revert due to concurrent modification:', {
            id,
            mode,
            adjustmentType,
            qty,
          });
        }
      }

      if (error && error.code === 11000 && idempotencyKey) {
        const existingLog = await MaterialStockLog.findOne({ materialItem: id, idempotencyKey }).lean();
        if (existingLog && !isIdempotencyPayloadMatch(existingLog, { mode, adjustmentType, qty })) {
          return res.status(409).json({
            success: false,
            message: 'Idempotency key was already used with a different stock movement payload.',
          });
        }
        const currentMat = await MaterialItem.findById(id).lean();
        return res.status(200).json({
          success: true,
          duplicate: true,
          message: 'Duplicate request detected; returning existing stock movement.',
          data: {
            material: formatMaterial(currentMat),
            movement: existingLog,
          },
        });
      }
      next(error);
    }
  }

  static async recordConsumption(req, res, next) {
    return AdminMaterialController.executeStockMovement({ req, res, next, mode: 'CONSUMPTION' });
  }

  static async recordWastage(req, res, next) {
    return AdminMaterialController.executeStockMovement({ req, res, next, mode: 'WASTAGE' });
  }

  static async adjustMaterialStock(req, res, next) {
    return AdminMaterialController.executeStockMovement({ req, res, next, mode: 'ADJUSTMENT' });
  }

  // ==================== SUPPLIERS ====================

  /**
   * GET /api/v1/admin/finance/suppliers
   */
  static async listSuppliers(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const { search, isActive } = req.query;

      const filter = {};
      if (typeof search === 'string' && search.trim()) {
        const regex = { $regex: escapeRegex(search.trim()), $options: 'i' };
        filter.$or = [{ name: regex }, { phone: regex }, { email: regex }];
      }
      if (isActive === 'true') filter.isActive = true;
      else if (isActive === 'false') filter.isActive = false;

      const [suppliers, total] = await Promise.all([
        Supplier.find(filter)
          .sort({ isActive: -1, name: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Supplier.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          suppliers: suppliers.map((s) => ({ ...s, id: s._id ? s._id.toString() : s.id })),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/finance/suppliers
   */
  static async createSupplier(req, res, next) {
    try {
      const body = req.body || {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 150) {
        return res.status(400).json({
          success: false,
          message: 'Supplier name is required and cannot exceed 150 characters.',
        });
      }

      const categoriesSupplied = Array.isArray(body.categoriesSupplied)
        ? body.categoriesSupplied.map((c) => String(c).trim()).filter(Boolean)
        : [];

      const supplier = await Supplier.create({
        name,
        phone: typeof body.phone === 'string' ? body.phone.trim().slice(0, 30) : '',
        email: typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 120) : '',
        address: typeof body.address === 'string' ? body.address.trim().slice(0, 300) : '',
        categoriesSupplied,
        notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
        isActive: true,
        createdBy: req.user.id,
      });

      return res.status(201).json({
        success: true,
        message: 'Supplier created successfully.',
        data: supplier,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/finance/suppliers/:id
   */
  static async updateSupplier(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid supplier ID.' });
      }

      const body = req.body || {};
      const updates = {};
      if (body.name !== undefined) {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 150) {
          return res.status(400).json({
            success: false,
            message: 'Supplier name must be between 1 and 150 characters.',
          });
        }
        updates.name = name;
      }
      if (body.phone !== undefined) {
        updates.phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 30) : '';
      }
      if (body.email !== undefined) {
        updates.email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 120) : '';
      }
      if (body.address !== undefined) {
        updates.address = typeof body.address === 'string' ? body.address.trim().slice(0, 300) : '';
      }
      if (body.categoriesSupplied !== undefined) {
        updates.categoriesSupplied = Array.isArray(body.categoriesSupplied)
          ? body.categoriesSupplied.map((c) => String(c).trim()).filter(Boolean)
          : [];
      }
      if (body.notes !== undefined) {
        updates.notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ success: false, message: 'No valid fields provided for update.' });
      }

      updates.updatedBy = req.user.id;
      const updated = await Supplier.findByIdAndUpdate(
        id,
        { $set: updates },
        { returnDocument: 'after', runValidators: true }
      );

      if (!updated) {
        return res.status(404).json({ success: false, message: 'Supplier not found.' });
      }

      return res.status(200).json({
        success: true,
        message: 'Supplier updated successfully.',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/finance/suppliers/:id/status
   */
  static async toggleSupplierStatus(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid supplier ID.' });
      }
      if (typeof req.body?.isActive !== 'boolean') {
        return res.status(400).json({ success: false, message: 'isActive boolean is required.' });
      }

      const updated = await Supplier.findByIdAndUpdate(
        id,
        { $set: { isActive: req.body.isActive, updatedBy: req.user.id } },
        { returnDocument: 'after' }
      );

      if (!updated) {
        return res.status(404).json({ success: false, message: 'Supplier not found.' });
      }

      return res.status(200).json({
        success: true,
        message: updated.isActive ? 'Supplier reactivated.' : 'Supplier deactivated.',
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = AdminMaterialController;

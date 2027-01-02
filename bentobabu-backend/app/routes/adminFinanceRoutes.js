const express = require('express');
const router = express.Router();
const AdminMaterialController = require('../controllers/adminMaterialController');
const AdminPurchaseController = require('../controllers/adminPurchaseController');
const AdminExpenseController = require('../controllers/adminExpenseController');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// All Finance & Operations admin routes strictly require ADMIN authentication
router.use(authenticate, authorize('ADMIN'));

// Materials & Packaging Inventory
router.get('/materials', AdminMaterialController.listMaterials);
router.post('/materials', AdminMaterialController.createMaterial);
router.get('/materials/:id', AdminMaterialController.getMaterialDetail);
router.patch('/materials/:id', AdminMaterialController.updateMaterial);
router.patch('/materials/:id/status', AdminMaterialController.toggleMaterialStatus);
router.get('/materials/:id/movements', AdminMaterialController.getMaterialMovements);
router.post('/materials/:id/consumption', AdminMaterialController.recordConsumption);
router.post('/materials/:id/wastage', AdminMaterialController.recordWastage);
router.post('/materials/:id/adjust', AdminMaterialController.adjustMaterialStock);

// Suppliers
router.get('/suppliers', AdminMaterialController.listSuppliers);
router.post('/suppliers', AdminMaterialController.createSupplier);
router.patch('/suppliers/:id', AdminMaterialController.updateSupplier);
router.patch('/suppliers/:id/status', AdminMaterialController.toggleSupplierStatus);

// Purchases & Supplier Payments (Phase 2)
router.get('/purchases', AdminPurchaseController.listPurchases);
router.post('/purchases', AdminPurchaseController.createPurchase);
router.get('/purchases/:id', AdminPurchaseController.getPurchaseDetail);
router.patch('/purchases/:id', AdminPurchaseController.updatePurchase);
router.post('/purchases/:id/void', AdminPurchaseController.voidPurchase);
router.get('/purchases/:id/payments', AdminPurchaseController.listPurchasePayments);
router.post('/purchases/:id/payments', AdminPurchaseController.recordPurchasePayment);
router.post('/payments/:paymentId/void', AdminPurchaseController.voidPurchasePayment);

// Operational Expenses (Phase 3)
router.get('/expenses', AdminExpenseController.listExpenses);
router.post('/expenses', AdminExpenseController.createExpense);
router.get('/expenses/:id', AdminExpenseController.getExpenseDetail);
router.patch('/expenses/:id', AdminExpenseController.updateExpense);
router.post('/expenses/:id/void', AdminExpenseController.voidExpense);
router.get('/expenses/:id/payments', AdminExpenseController.listExpensePayments);
router.post('/expenses/:id/payments', AdminExpenseController.recordExpensePayment);

module.exports = router;

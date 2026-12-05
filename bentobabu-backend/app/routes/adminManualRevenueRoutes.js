const express = require('express');
const router = express.Router();
const AdminManualRevenueController = require('../controllers/adminManualRevenueController');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// All manual offline revenue endpoints require ADMIN authentication and role
router.use(authenticate, authorize('ADMIN'));

router.get('/', AdminManualRevenueController.listEntries);
router.post('/', AdminManualRevenueController.createEntry);
router.patch('/:id', AdminManualRevenueController.correctEntry);
router.post('/:id/void', AdminManualRevenueController.voidEntry);

module.exports = router;

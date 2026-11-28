const express = require('express');
const OrderController = require('../controllers/orderController');
const CancellationController = require('../controllers/cancellationController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { checkoutRateLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

// Specific routes must precede dynamic /:id
router.post(
  '/checkout-summary',
  authenticate,
  authorize('CUSTOMER'),
  checkoutRateLimiter,
  OrderController.getCheckoutSummary
);

router.post(
  '/expire-pending',
  authenticate,
  authorize('ADMIN'),
  OrderController.handleExpirePendingOrders
);

router.post(
  '/',
  authenticate,
  authorize('CUSTOMER'),
  checkoutRateLimiter,
  OrderController.placeOrder
);

router.get(
  '/',
  authenticate,
  authorize('CUSTOMER'),
  OrderController.getOrders
);

router.get(
  '/:id/receipt',
  authenticate,
  OrderController.downloadReceipt
);

router.post(
  '/:id/receipt/regenerate',
  authenticate,
  authorize('ADMIN'),
  OrderController.regenerateReceipt
);

router.get(
  '/:id',
  authenticate,
  OrderController.getOrderById
);

router.patch(
  '/:id/cancel',
  authenticate,
  authorize('CUSTOMER', 'ADMIN'),
  OrderController.cancelOrder
);

router.post(
  '/:id/cancel-request',
  authenticate,
  authorize('CUSTOMER'),
  CancellationController.createRequest
);

router.get(
  '/:id/cancel-request',
  authenticate,
  CancellationController.getOrderCancellationRequest
);

module.exports = router;


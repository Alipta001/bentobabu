const express = require('express');
const OfferController = require('../controllers/offerController');
const { authenticate, authorize, optionalAuthenticate } = require('../middleware/authMiddleware');

const router = express.Router();

// Public / Customer endpoints
router.get('/public', OfferController.getActivePublicOffers);
router.post('/evaluate', optionalAuthenticate, OfferController.evaluateOffers);

// Admin Offer Management endpoints (must precede any generic param routes)
router.get('/admin', authenticate, authorize('ADMIN'), OfferController.getAdminOffers);
router.post('/admin', authenticate, authorize('ADMIN'), OfferController.createOffer);
router.get('/admin/:id', authenticate, authorize('ADMIN'), OfferController.getAdminOfferById);
router.patch('/admin/:id', authenticate, authorize('ADMIN'), OfferController.updateOffer);
router.patch('/admin/:id/status', authenticate, authorize('ADMIN'), OfferController.updateOfferStatus);
router.post('/admin/:id/duplicate', authenticate, authorize('ADMIN'), OfferController.duplicateOffer);
router.delete('/admin/:id', authenticate, authorize('ADMIN'), OfferController.deleteOffer);

module.exports = router;

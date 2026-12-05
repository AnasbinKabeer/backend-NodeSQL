const express = require('express');
const router = express.Router();
const controller = require('../controllers/glocal.controller');
const authMiddleware = require('../middleware/auth.middleware');
const adminMiddleware = require('../middleware/admin.middleware');

// Student endpoints
router.get('/wallet', authMiddleware, controller.getWallet);
router.get('/activities', authMiddleware, controller.getActivities);
router.post('/claim', authMiddleware, controller.claimCoins);
router.post('/welcome-reward', authMiddleware, controller.claimWelcomeReward);
router.get('/transactions', authMiddleware, controller.getTransactions);

// Merchant actions
router.post('/merchant/preview', adminMiddleware, controller.merchantPreview);
router.post('/merchant/redeem', adminMiddleware, controller.merchantRedeem);


// Admin endpoints

// router.get('/admin/events', adminMiddleware, controller.adminEvents);
router.get('/admin/activities', adminMiddleware, controller.adminActivities);
router.post('/admin/activities', adminMiddleware, controller.createActivity);
router.post('/admin/activities/:id/location', adminMiddleware, controller.setActivityVenueLocation);
router.post('/admin/activities/:id/regenerate-qr', adminMiddleware, controller.regenerateActivityQR);
router.get('/admin/transactions', adminMiddleware, controller.adminTransactions);
router.get('/admin/award/students', adminMiddleware, controller.searchAwardStudents);
router.post('/admin/award', adminMiddleware, controller.awardCompetitionWinner);
router.post('/admin/adjust', adminMiddleware, controller.adjustWallet);
router.get('/admin/wallets', adminMiddleware, controller.adminWallets);

module.exports = router;

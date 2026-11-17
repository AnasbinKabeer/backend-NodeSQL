const express = require("express");
const router = express.Router();

const controller = require("../controllers/glocal.controller");
const authMiddleware = require("../middleware/auth.middleware");
const adminMiddleware = require("../middleware/admin.middleware");

// =====================================
// STUDENT ROUTES
// =====================================

router.get(
    "/wallet",
    authMiddleware,
    controller.getWallet
);

router.get(
    "/activities",
    authMiddleware,
    controller.getActivities
);

router.post(
    "/claim",
    authMiddleware,
    controller.claimCoins
);

router.get(
    "/transactions",
    authMiddleware,
    controller.getTransactions
);

router.post(
    "/redeem-qr",
    authMiddleware,
    controller.generateRedeemQR
);

// =====================================
// MERCHANT ROUTES
// Existing admin authentication
// =====================================

router.post(
    "/merchant/preview",
    adminMiddleware,
    controller.merchantPreview
);

router.post(
    "/merchant/redeem",
    adminMiddleware,
    controller.merchantRedeem
);

// =====================================
// ADMIN ROUTES
// =====================================

router.get(
    "/admin/activities",
    adminMiddleware,
    controller.adminActivities
);

router.post(
    "/admin/activities",
    adminMiddleware,
    controller.createActivity
);

router.post(
    "/admin/activities/:id/regenerate-qr",
    adminMiddleware,
    controller.regenerateActivityQR
);

router.get(
    "/admin/transactions",
    adminMiddleware,
    controller.adminTransactions
);

router.post(
    "/admin/adjust",
    adminMiddleware,
    controller.adjustWallet
);

router.get(
    "/admin/wallets",
    adminMiddleware,
    controller.adminWallets
);

module.exports = router;
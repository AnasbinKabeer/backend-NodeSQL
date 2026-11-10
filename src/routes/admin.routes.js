const express = require("express");
const router = express.Router();

const adminController = require("../controllers/admin.controller");
const dashboardController = require("../controllers/adminDashboard.controller");
const notificationController = require("../controllers/adminNotification.controller");
const audienceController = require("../controllers/adminAudience.controller");

const adminMiddleware = require("../middleware/admin.middleware");

router.post("/login", adminController.login);

// All routes below require admin authentication
router.get("/me", adminMiddleware, (req, res) => {
    res.json({
        success: true,
        admin: req.admin,
    });
});

router.get(
    "/dashboard",
    adminMiddleware,
    dashboardController.getDashboard
);

router.post(
    "/notifications/send",
    adminMiddleware,
    notificationController.sendNotification
);

router.get(
    "/notifications",
    adminMiddleware,
    notificationController.getCampaigns
);


router.get(
    "/notifications/options",
    adminMiddleware,
    audienceController.getAudienceOptions
);

router.get(
    "/notifications/participants",
    adminMiddleware,
    audienceController.searchParticipants
);

router.post(
    "/notifications/preview",
    adminMiddleware,
    audienceController.previewAudience
);


module.exports = router;
const express = require("express");
const router = express.Router();

const controller = require("../controllers/notification.controller");

const authMiddleware = require("../middleware/auth.middleware");
const adminMiddleware = require("../middleware/admin.middleware");

// Participant routes
router.post("/register", authMiddleware, controller.registerDevice);

router.get("/", authMiddleware, controller.getNotifications);

router.patch("/read-all", authMiddleware, controller.markAllAsRead);

router.patch("/:id/read", authMiddleware, controller.markAsRead);

// Admin notification routes
router.post(
    "/send-user",
    adminMiddleware,
    controller.sendToUser
);

router.post(
    "/broadcast",
    adminMiddleware,
    controller.broadcastNotification
);

router.post(
    "/send-program",
    adminMiddleware,
    controller.sendToProgram
);

module.exports = router;
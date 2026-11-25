
const express = require("express");
const router = express.Router();

const eventController = require("../controllers/eventController");
const authMiddleware = require("../middleware/auth.middleware");

// All event operations require an authenticated participant.
router.use(authMiddleware);

router.get("/", eventController.getEvents);

router.get("/my/registrations",
    eventController.getMyRegistrations
);

router.get("/:id", eventController.getEventDetails);

router.post("/:id/register",
    eventController.registerEvent
);

router.delete("/:id/register",
    eventController.cancelRegistration
);

module.exports = router;

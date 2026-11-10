
const express = require("express");
const router = express.Router();

const liveController = require("../controllers/live.controller");

// GET /api/live/stages
router.get("/stages", liveController.getPublicStages);

module.exports = router;

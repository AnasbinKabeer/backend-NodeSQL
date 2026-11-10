
const express = require("express");
const router = express.Router();

const liveController = require("../controllers/live.controller");

// GET all stages
router.get("/stages", liveController.getAllStages);

// CREATE stage
router.post("/stages", liveController.createStage);

// REORDER stages
router.patch("/stages/reorder", liveController.reorderStages);

// UPDATE stage status
router.patch(
    "/stages/:id/status",
    liveController.updateStageStatus
);

// UPDATE stage
router.put("/stages/:id", liveController.updateStage);

// DELETE stage
router.delete("/stages/:id", liveController.deleteStage);

module.exports = router;

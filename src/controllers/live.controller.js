
const liveService = require("../services/live.service");

const handleError = (res, error) => {
    console.error("Live API Error:", error);

    return res.status(error.statusCode || 500).json({
        success: false,
        message: error.statusCode
            ? error.message
            : "Internal server error",
    });
};

// PUBLIC: Get enabled stages
exports.getPublicStages = async (req, res) => {
    try {
        const stages = await liveService.getPublicStages();

        return res.json({
            success: true,
            data: stages,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// ADMIN: Get all stages
exports.getAllStages = async (req, res) => {
    try {
        const stages = await liveService.getAllStages();

        return res.json({
            success: true,
            data: stages,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// ADMIN: Create stage
exports.createStage = async (req, res) => {
    try {
        const stage = await liveService.createStage(req.body);

        return res.status(201).json({
            success: true,
            message: "Stage created successfully",
            data: stage,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// ADMIN: Update stage
exports.updateStage = async (req, res) => {
    try {
        const stage = await liveService.updateStage(
            req.params.id,
            req.body
        );

        return res.json({
            success: true,
            message: "Stage updated successfully",
            data: stage,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// ADMIN: Update status
exports.updateStageStatus = async (req, res) => {
    try {
        const stage = await liveService.updateStageStatus(
            req.params.id,
            req.body.status
        );

        return res.json({
            success: true,
            message: "Stage status updated successfully",
            data: stage,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// ADMIN: Reorder stages
exports.reorderStages = async (req, res) => {
    try {
        const stages = await liveService.reorderStages(
            req.body.stages
        );

        return res.json({
            success: true,
            message: "Stages reordered successfully",
            data: stages,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// ADMIN: Delete stage
exports.deleteStage = async (req, res) => {
    try {
        await liveService.deleteStage(req.params.id);

        return res.json({
            success: true,
            message: "Stage deleted successfully",
        });
    } catch (error) {
        return handleError(res, error);
    }
};


const db = require("../config/db");

const VALID_STATUSES = ["LIVE", "UPCOMING", "OFFLINE"];

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

// Accept either a YouTube video ID or a YouTube URL.
function extractVideoId(value) {
    if (!value) return null;

    const input = String(value).trim();

    let videoId = input;

    if (input.includes("youtube.com") || input.includes("youtu.be")) {
        try {
            const url = new URL(input);

            if (url.hostname.includes("youtu.be")) {
                videoId = url.pathname.split("/")[1];
            } else if (url.searchParams.get("v")) {
                videoId = url.searchParams.get("v");
            } else {
                const parts = url.pathname.split("/").filter(Boolean);
                const index = parts.findIndex(part =>
                    ["embed", "live", "shorts"].includes(part)
                );

                videoId = index >= 0 ? parts[index + 1] : null;
            }
        } catch {
            throw createError("Invalid YouTube URL");
        }
    }

    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        throw createError("Invalid YouTube video ID");
    }

    return videoId;
}

function validateStageData(data, partial = false) {
    const result = {};

    if (!partial || data.name !== undefined) {
        const name = String(data.name || "").trim();

        if (!name || name.length > 150) {
            throw createError("Stage name is required (maximum 150 characters)");
        }

        result.stage_name = name;
    }

    if (!partial || data.location !== undefined) {
        const location = String(data.location || "").trim();

        if (!location || location.length > 150) {
            throw createError("Stage location is required (maximum 150 characters)");
        }

        result.stage_location = location;
    }

    if (data.videoId !== undefined) {
        result.youtube_video_id = extractVideoId(data.videoId);
    }

    if (data.status !== undefined) {
        if (!VALID_STATUSES.includes(data.status)) {
            throw createError("Invalid stage status");
        }

        result.status = data.status;
    }

    if (data.startTime !== undefined) {
        const value = data.startTime;

        if (value !== null && typeof value !== "string") {
            throw createError("Invalid start time");
        }

        if (value && value.length > 100) {
            throw createError("Start time must be under 100 characters");
        }

        result.start_time = value || null;
    }

    if (data.sortOrder !== undefined) {
        const order = Number(data.sortOrder);

        if (!Number.isInteger(order) || order < 0) {
            throw createError("Invalid sort order");
        }

        result.sort_order = order;
    }

    if (data.isEnabled !== undefined) {
        if (
            data.isEnabled !== true &&
            data.isEnabled !== false &&
            data.isEnabled !== 0 &&
            data.isEnabled !== 1
        ) {
            throw createError("Invalid enabled value");
        }

        result.is_enabled = data.isEnabled ? 1 : 0;
    }

    return result;
}

function validateLiveVideo(data) {
    if (
        data.status === "LIVE" &&
        !data.youtube_video_id
    ) {
        throw createError("A YouTube video is required for a LIVE stage");
    }
}

// Convert database fields to mobile-friendly response.
function formatStage(row) {
    return {
        id: row.id,
        name: row.stage_name,
        location: row.stage_location,
        videoId: row.youtube_video_id,
        status: row.status,
        startTime: row.start_time,
        sortOrder: row.sort_order,
        isEnabled: Boolean(row.is_enabled),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

const SELECT_FIELDS = `
    id,
    stage_name,
    stage_location,
    youtube_video_id,
    status,
    start_time,
    sort_order,
    is_enabled,
    created_at,
    updated_at
`;

// Public: Fetch enabled stages only.
exports.getPublicStages = async () => {
    const [rows] = await db.execute(
        `SELECT ${SELECT_FIELDS}
         FROM live_stages
         WHERE is_enabled = 1
         ORDER BY sort_order ASC, id ASC`
    );

    return rows.map(formatStage);
};

// Admin: Fetch all stages, including disabled.
exports.getAllStages = async () => {
    const [rows] = await db.execute(
        `SELECT ${SELECT_FIELDS}
         FROM live_stages
         ORDER BY sort_order ASC, id ASC`
    );

    return rows.map(formatStage);
};

// Admin: Create stage.
exports.createStage = async (data) => {
    const values = validateStageData(data);

    validateLiveVideo(values);

    const [result] = await db.execute(
        `INSERT INTO live_stages
         (
            stage_name,
            stage_location,
            youtube_video_id,
            status,
            start_time,
            sort_order,
            is_enabled
         )
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            values.stage_name,
            values.stage_location,
            values.youtube_video_id || null,
            values.status || "OFFLINE",
            values.start_time || null,
            values.sort_order ?? 0,
            values.is_enabled ?? 1,
        ]
    );

    return exports.getStageById(result.insertId);
};

// Get one stage.
exports.getStageById = async (id) => {
    const [rows] = await db.execute(
        `SELECT ${SELECT_FIELDS}
         FROM live_stages
         WHERE id = ?
         LIMIT 1`,
        [id]
    );

    if (!rows.length) {
        throw createError("Stage not found", 404);
    }

    return formatStage(rows[0]);
};

// Admin: Update stage.
exports.updateStage = async (id, data) => {
    const current = await exports.getStageById(id);

    const updates = validateStageData(data, true);

    if (!Object.keys(updates).length) {
        throw createError("No update fields provided");
    }

    const merged = {
        youtube_video_id:
            current.videoId === null
                ? null
                : current.videoId,

        status: current.status,
        ...updates,
    };

    validateLiveVideo(merged);

    const columns = Object.keys(updates);

    const setClause = columns
        .map(column => `${column} = ?`)
        .join(", ");

    const values = columns.map(column => updates[column]);

    await db.execute(
        `UPDATE live_stages
         SET ${setClause}
         WHERE id = ?`,
        [...values, id]
    );

    return exports.getStageById(id);
};

// Admin: Change status.
exports.updateStageStatus = async (id, status) => {
    if (!VALID_STATUSES.includes(status)) {
        throw createError("Invalid stage status");
    }

    const current = await exports.getStageById(id);

    if (status === "LIVE" && !current.videoId) {
        throw createError("Add a YouTube video before going LIVE");
    }

    await db.execute(
        `UPDATE live_stages
         SET status = ?
         WHERE id = ?`,
        [status, id]
    );

    return exports.getStageById(id);
};

// Admin: Reorder stages.
exports.reorderStages = async (stages) => {
    if (!Array.isArray(stages) || stages.length === 0) {
        throw createError("Stages array is required");
    }

    const ids = stages.map(item => Number(item.id));

    if (
        ids.some(id => !Number.isInteger(id) || id <= 0) ||
        new Set(ids).size !== ids.length ||
        stages.some(item =>
            !Number.isInteger(Number(item.sortOrder)) ||
            Number(item.sortOrder) < 0
        )
    ) {
        throw createError("Invalid stage ordering data");
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        for (const stage of stages) {
            const [result] = await connection.execute(
                `UPDATE live_stages
                 SET sort_order = ?
                 WHERE id = ?`,
                [Number(stage.sortOrder), Number(stage.id)]
            );

            if (result.affectedRows === 0) {
                const [rows] = await connection.execute(
                    "SELECT id FROM live_stages WHERE id = ?",
                    [Number(stage.id)]
                );

                if (!rows.length) {
                    throw createError(`Stage ${stage.id} not found`, 404);
                }
            }
        }

        await connection.commit();

        return exports.getAllStages();

    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// Admin: Delete stage.
exports.deleteStage = async (id) => {
    await exports.getStageById(id);

    await db.execute(
        `DELETE FROM live_stages WHERE id = ?`,
        [id]
    );

    return true;
};

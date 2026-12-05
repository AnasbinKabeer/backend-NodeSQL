const crypto = require("node:crypto");
const express = require("express");
const pool = require("../config/db");
const glocalController = require("../controllers/glocal.controller");

const router = express.Router();
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
const WEBHOOK_SOURCE = "eventpro-home";
const TYPES = {
    "/program-result.php": "program-result",
    "/team-leaderboard.php": "team-leaderboard",
};
const SNAPSHOT_TABLES = {
    "program-result": { table: "program_result_snapshots", entityColumn: "program_id" },
    "team-leaderboard": { table: "team_leaderboard_snapshots", entityColumn: "category" },
};

function sendError(res, status, error) {
    res.set("Cache-Control", "no-store").status(status).json({ success: false, error });
}

function validData(type, entity, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    if (type === "program-result") {
        return Number.isSafeInteger(data.id) && String(data.id) === entity
            && typeof data.name === "string"
            && Array.isArray(data.result)
            && data.result.every((row) => row && typeof row === "object" && !Array.isArray(row)
                && Number.isFinite(row.rank) && typeof row.studentName === "string"
                && typeof row.jamiaNo === "string" && typeof row.campus === "string");
    }
    return data.category === entity
        && Number.isSafeInteger(data.after) && data.after >= 0
        && Array.isArray(data.data)
        && data.data.every((row) => row && typeof row === "object" && !Array.isArray(row)
            && Number.isFinite(row.rank) && typeof row.campus === "string" && Number.isFinite(row.point));
}

function verifyRequest(req) {
    const secret = process.env.RESULTS_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) throw new Error("Webhook secret is not configured");
    const timestamp = req.get("X-Webhook-Timestamp") || "";
    const signature = req.get("X-Webhook-Signature") || "";
    if (!/^\d{1,12}$/.test(timestamp) || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
    const sentAt = Number(timestamp);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(sentAt) || Math.abs(now - sentAt) > MAX_CLOCK_SKEW_SECONDS) return false;
    const expected = crypto.createHmac("sha256", secret)
        .update(timestamp, "utf8").update(".").update(req.body).digest();
    const received = Buffer.from(signature, "hex");
    return received.length === expected.length && crypto.timingSafeEqual(expected, received);
}

async function applySnapshot(event) {
    const { table, entityColumn } = SNAPSHOT_TABLES[event.type];
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const [rows] = await connection.execute(
                `SELECT version, payload FROM ${table}
                 WHERE source = ? AND ${entityColumn} = ? FOR UPDATE`,
                [event.source, event.entity],
            );

            if (rows.length && BigInt(event.version) <= BigInt(rows[0].version)) {
                await connection.commit();
                return { applied: false, awarded: 0, corrected: 0, skippedParticipants: 0 };
            }

            let awardResult = { awarded: 0, corrected: 0, skippedParticipants: 0 };
            if (event.type === "program-result") {
                const previousData = rows.length
                    ? typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload
                    : null;
                awardResult = await glocalController.reconcileWebhookIndividualResults(
                    connection,
                    event.data,
                    previousData,
                );
            }

            await connection.execute(
                `INSERT INTO ${table} (source, ${entityColumn}, event_id, version, payload)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE event_id = VALUES(event_id), version = VALUES(version),
                     payload = VALUES(payload), updated_at = CURRENT_TIMESTAMP(3)`,
                [event.source, event.entity, event.id, event.version, JSON.stringify(event.data)],
            );
            await connection.commit();
            return { applied: true, ...awardResult };
        } catch (error) {
            try { await connection.rollback(); } catch (_) { /* Preserve the storage error. */ }
            if (attempt < 2 && (error.code === "ER_LOCK_DEADLOCK" || error.code === "ER_LOCK_WAIT_TIMEOUT")) continue;
            throw error;
        } finally {
            connection.release();
        }
    }
    throw new Error("Snapshot transaction retry limit reached");
}

router.post(["/program-result.php", "/team-leaderboard.php"], async (req, res) => {
    const expectedType = TYPES[req.path];
    if (!Buffer.isBuffer(req.body)) return sendError(res, 400, "Expected application/json request body");
    let event;
    try {
        event = JSON.parse(req.body.toString("utf8"));
    } catch (_) {
        return sendError(res, 400, "Invalid JSON body");
    }

    if (!event || typeof event !== "object" || Array.isArray(event)
        || typeof event.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(event.id)
        || typeof event.source !== "string" || typeof event.type !== "string"
        || typeof event.entity !== "string" || !/^(0|[1-9]\d*)$/.test(event.version)
        || BigInt(event.version) > 18446744073709551615n
        || event.type !== expectedType || !validData(expectedType, event.entity, event.data)) {
        return sendError(res, 400, "Invalid event payload or endpoint/type mismatch");
    }
    if (event.source !== WEBHOOK_SOURCE) {
        return sendError(res, 403, "Unauthorized event source");
    }
    try {
        if (!req.is("application/json")) return sendError(res, 400, "Expected application/json request body");
        if (!verifyRequest(req)) return sendError(res, 401, "Invalid webhook signature or timestamp");
    } catch (_) {
        return sendError(res, 500, "Webhook receiver is not configured");
    }

    try {
        const result = await applySnapshot(event);
        return res.json({ success: true, ...result });
    } catch (error) {
        console.error("Results webhook processing failed:", error.message);
        return sendError(res, 500, "Results processing failed");
    }
});

router.get("/snapshots.php", async (req, res) => {
    const { type, entity } = req.query;
    if (!Object.hasOwn(SNAPSHOT_TABLES, type)) {
        return sendError(res, 400, "A valid type is required");
    }
    if (type === "program-result" && entity === undefined) {
        try {
            const [rows] = await pool.execute(
                `SELECT p.id, p.name, p.category, p.status, s.payload
                 FROM programs AS p
                 LEFT JOIN program_result_snapshots AS s
                   ON s.source = ? AND s.program_id = CAST(p.id AS CHAR)
                 ORDER BY p.id DESC`,
                [WEBHOOK_SOURCE],
            );
            const data = rows.map((row) => {
                const snapshot = row.payload
                    ? typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload
                    : null;
                return {
                    id: row.id,
                    name: row.name,
                    category: row.category,
                    status: row.status,
                    result: snapshot?.result ?? [],
                };
            });
            return res.set("Cache-Control", "public, max-age=60").json({ success: true, data });
        } catch (error) {
            console.error("Results snapshot list failed:", error.message);
            return sendError(res, 500, "Snapshot read failed");
        }
    }
    if (typeof entity !== "string" || entity.length < 1 || entity.length > 128) {
        return sendError(res, 400, "entity is required");
    }
    const { table, entityColumn } = SNAPSHOT_TABLES[type];
    try {
        const [rows] = await pool.execute(
            `SELECT payload FROM ${table} WHERE source = ? AND ${entityColumn} = ? LIMIT 1`,
            [WEBHOOK_SOURCE, entity],
        );
        const data = rows.length
            ? [typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload]
            : [];
        return res.set("Cache-Control", "public, max-age=60").json({ success: true, data });
    } catch (error) {
        console.error("Results snapshot read failed:", error.message);
        return sendError(res, 500, "Snapshot read failed");
    }
});

// Explicitly return 405 for other methods on the receiver and read paths.
router.all(["/program-result.php", "/team-leaderboard.php", "/snapshots.php"], (req, res) => {
    res.set("Allow", req.path === "/snapshots.php" ? "GET" : "POST");
    return sendError(res, 405, "Method not allowed");
});

module.exports = router;

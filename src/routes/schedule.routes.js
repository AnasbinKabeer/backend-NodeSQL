// routes/schedule.routes.js
// Express + mysql2/promise. Mount with: app.use("/api/schedule", require("./routes/schedule.routes"));

const express = require("express");
const router = express.Router();

// Express 5 no longer supports regex in paths (e.g. "/:id(\\d+)"),
// so validate the id here instead. Runs for every route with ":id".
router.param("id", (req, res, next, value) => {
    if (!/^\d+$/.test(value)) {
        return res.status(400).json({ success: false, message: "Invalid id" });
    }
    next();
});

// Your existing mysql2/promise pool, e.g. mysql.createPool({...})
const db = require("../config/db");
const { getSchedules } = require("../controllers/schedule.controller");

const STATUSES = ["upcoming", "live", "completed"];

/* ---------------- helpers ---------------- */

// "13:05:00" -> "1:05 PM"
const fmtTime = (t) => {
    const [h, m] = String(t).split(":").map(Number);
    const ampm = h >= 12 ? "PM" : "AM";
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ampm}`;
};

const toMinutes = (t) => {
    const [h, m] = String(t).split(":").map(Number);
    return h * 60 + m;
};

const fmtDate = (d) => new Date(d).toISOString().slice(0, 10);

const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);

// Validate body for create/update. Returns error string or null.
function validate(b, partial = false) {
    const need = ["program_name", "stage_id", "event_date", "start_time", "end_time"];
    if (!partial) {
        const missing = need.filter((k) => b[k] === undefined || b[k] === "");
        if (missing.length) return `Missing: ${missing.join(", ")}`;
    }
    if (b.event_date !== undefined && !isDate(b.event_date)) return "event_date must be YYYY-MM-DD";
    if (b.start_time !== undefined && !isTime(b.start_time)) return "start_time must be HH:MM";
    if (b.end_time !== undefined && !isTime(b.end_time)) return "end_time must be HH:MM";
    if (b.status !== undefined && !STATUSES.includes(b.status)) return `status must be one of ${STATUSES.join(", ")}`;
    if (b.start_time && b.end_time && toMinutes(b.end_time) <= toMinutes(b.start_time))
        return "end_time must be after start_time";
    return null;
}

// Simple admin guard for write routes. Replace with your real auth middleware.
const requireAdmin = (req, res, next) => {
    if (req.headers["x-api-key"] !== process.env.ADMIN_API_KEY) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    next();
};

/* ---------------- GET /api/schedule ----------------
   Returns every stage with its events (what the app screen needs).
   Optional query: ?date=2026-11-20  ?status=live  ?stage_id=3
---------------------------------------------------- */
router.get("/", getSchedules);

/* ---------------- GET /api/schedule/stages ---------------- */
router.get("/stages", async (_req, res) => {
    try {
        const [rows] = await db.query("SELECT id, name, location FROM stages ORDER BY id");
        res.json({ success: true, data: rows });
    } catch (err) {
        console.error("GET /schedule/stages", err);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

/* ---------------- GET /api/schedule/:id ---------------- */
router.get("/:id", async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT sc.*, s.name AS stage_name, s.location
               FROM schedule sc JOIN stages s ON s.id = sc.stage_id
              WHERE sc.id = ?`,
            [req.params.id]
        );
        if (!rows.length) return res.status(404).json({ success: false, message: "Not found" });
        res.json({ success: true, data: rows[0] });
    } catch (err) {
        console.error("GET /schedule/:id", err);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

/* ---------------- POST /api/schedule ---------------- */
router.post("/", requireAdmin, async (req, res) => {
    const err = validate(req.body);
    if (err) return res.status(400).json({ success: false, message: err });

    try {
        const { program_name, category = "General", stage_id, event_date, start_time, end_time, status = "upcoming" } = req.body;

        const [result] = await db.query(
            `INSERT INTO schedule
                (program_name, category, stage_id, event_date, start_time, end_time, status)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [program_name, category, stage_id, event_date, start_time, end_time, status]
        );
        res.status(201).json({ success: true, id: result.insertId });
    } catch (e) {
        if (e.code === "ER_NO_REFERENCED_ROW_2")
            return res.status(400).json({ success: false, message: "Invalid stage_id" });
        console.error("POST /schedule", e);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

/* ---------------- PUT /api/schedule/:id (partial update) ---------------- */
router.put("/:id", requireAdmin, async (req, res) => {
    const err = validate(req.body, true);
    if (err) return res.status(400).json({ success: false, message: err });

    const allowed = ["program_name", "category", "stage_id", "event_date", "start_time", "end_time", "status"];
    const fields = allowed.filter((k) => req.body[k] !== undefined);
    if (!fields.length) return res.status(400).json({ success: false, message: "Nothing to update" });

    try {
        const [result] = await db.query(
            `UPDATE schedule SET ${fields.map((f) => `${f} = ?`).join(", ")} WHERE id = ?`,
            [...fields.map((f) => req.body[f]), req.params.id]
        );
        if (!result.affectedRows) return res.status(404).json({ success: false, message: "Not found" });
        res.json({ success: true });
    } catch (e) {
        if (e.code === "ER_NO_REFERENCED_ROW_2")
            return res.status(400).json({ success: false, message: "Invalid stage_id" });
        if (e.code === "ER_CHECK_CONSTRAINT_VIOLATED")
            return res.status(400).json({ success: false, message: "end_time must be after start_time" });
        console.error("PUT /schedule/:id", e);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

/* ---------------- PATCH /api/schedule/:id/status ---------------- */
router.patch("/:id/status", requireAdmin, async (req, res) => {
    const { status } = req.body;
    if (!STATUSES.includes(status))
        return res.status(400).json({ success: false, message: `status must be one of ${STATUSES.join(", ")}` });

    try {
        const [result] = await db.query("UPDATE schedule SET status = ? WHERE id = ?", [status, req.params.id]);
        if (!result.affectedRows) return res.status(404).json({ success: false, message: "Not found" });
        res.json({ success: true });
    } catch (e) {
        console.error("PATCH /schedule/:id/status", e);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

/* ---------------- DELETE /api/schedule/:id ---------------- */
router.delete("/:id", requireAdmin, async (req, res) => {
    try {
        const [result] = await db.query("DELETE FROM schedule WHERE id = ?", [req.params.id]);
        if (!result.affectedRows) return res.status(404).json({ success: false, message: "Not found" });
        res.json({ success: true });
    } catch (e) {
        console.error("DELETE /schedule/:id", e);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

module.exports = router;
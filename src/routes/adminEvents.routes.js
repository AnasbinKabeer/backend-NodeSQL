const express = require("express");
const db = require("../config/db");
const adminMiddleware = require("../middleware/admin.middleware");

const router = express.Router();
const STATUSES = ["draft", "published", "cancelled"];

router.use(adminMiddleware);

function validateEvent(body) {
    if (typeof body.title !== "string" || !body.title.trim()) {
        return "Event title is required";
    }
    if (body.title.trim().length > 180) {
        return "Event title must be 180 characters or fewer";
    }
    if (typeof body.event_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.event_date)) {
        return "event_date must be YYYY-MM-DD";
    }
    for (const field of ["start_time", "end_time"]) {
        const value = body[field];
        if (value != null && value !== "" && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) {
            return `${field} must be HH:MM`;
        }
    }
    if (body.start_time && body.end_time && body.end_time <= body.start_time) {
        return "End time must be after start time";
    }
    if (body.status !== undefined && !STATUSES.includes(body.status)) {
        return `status must be one of ${STATUSES.join(", ")}`;
    }
    for (const field of ["description", "category", "venue", "image_url", "organizer"]) {
        if (body[field] != null && typeof body[field] !== "string") {
            return `${field} must be text`;
        }
    }
    return null;
}

router.get("/", async (_req, res) => {
    try {
        const [events] = await db.execute(
            `SELECT id, title, description, category, venue, event_date,
                    start_time, end_time, image_url, organizer, status
             FROM events
             ORDER BY event_date DESC, start_time DESC, id DESC`
        );
        return res.json({ success: true, events });
    } catch (error) {
        console.error("Admin events list:", error);
        return res.status(500).json({ success: false, message: "Unable to load events" });
    }
});

router.post("/", async (req, res) => {
    const validationError = validateEvent(req.body || {});
    if (validationError) {
        return res.status(400).json({ success: false, message: validationError });
    }

    const {
        title, description = null, category = null, venue = null,
        event_date, start_time = null, end_time = null,
        image_url = null, organizer = null, status = "draft",
    } = req.body;

    try {
        const [result] = await db.execute(
            `INSERT INTO events
                (title, description, category, venue, event_date, start_time,
                 end_time, image_url, organizer, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [title.trim(), description, category, venue, event_date,
                start_time || null, end_time || null, image_url, organizer, status]
        );
        return res.status(201).json({ success: true, id: result.insertId });
    } catch (error) {
        console.error("Admin event create:", error);
        return res.status(500).json({ success: false, message: "Unable to create event" });
    }
});

router.put("/:id", async (req, res) => {
    if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1) {
        return res.status(400).json({ success: false, message: "Invalid event ID" });
    }
    const validationError = validateEvent(req.body || {});
    if (validationError) {
        return res.status(400).json({ success: false, message: validationError });
    }

    const {
        title, description = null, category = null, venue = null,
        event_date, start_time = null, end_time = null,
        image_url = null, organizer = null, status = "draft",
    } = req.body;

    try {
        const [result] = await db.execute(
            `UPDATE events
             SET title = ?, description = ?, category = ?, venue = ?, event_date = ?,
                 start_time = ?, end_time = ?, image_url = ?, organizer = ?, status = ?
             WHERE id = ?`,
            [title.trim(), description, category, venue, event_date,
                start_time || null, end_time || null, image_url, organizer,
                status, Number(req.params.id)]
        );
        if (!result.affectedRows) {
            return res.status(404).json({ success: false, message: "Event not found" });
        }
        return res.json({ success: true });
    } catch (error) {
        console.error("Admin event update:", error);
        return res.status(500).json({ success: false, message: "Unable to update event" });
    }
});

router.delete("/:id", async (req, res) => {
    if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1) {
        return res.status(400).json({ success: false, message: "Invalid event ID" });
    }
    try {
        const [result] = await db.execute("DELETE FROM events WHERE id = ?", [Number(req.params.id)]);
        if (!result.affectedRows) {
            return res.status(404).json({ success: false, message: "Event not found" });
        }
        return res.json({ success: true });
    } catch (error) {
        if (error.code === "ER_ROW_IS_REFERENCED_2" || error.code === "ER_ROW_IS_REFERENCED") {
            return res.status(409).json({ success: false, message: "This event is linked to registrations or activities and cannot be deleted." });
        }
        console.error("Admin event delete:", error);
        return res.status(500).json({ success: false, message: "Unable to delete event" });
    }
});

module.exports = router;

const db = require("../config/db");
const crypto = require("crypto");

// Resolve the logged-in participant. The auth middleware must populate req.user.
async function getParticipant(req) {
    const user = req.user;

    if (!user || (!user.id && !user.jamiaNo)) {
        throw new Error("UNAUTHORIZED");
    }

    const identity = user.jamiaNo || String(user.id);
    const numericId = Number.isFinite(Number(user.id)) ? Number(user.id) : 0;

    const [rows] = await db.execute(
        `SELECT jamiaNo, name
         FROM students
         WHERE jamiaNo = ? OR id = ?
         ORDER BY (jamiaNo = ?) DESC
         LIMIT 1`,
        [identity, numericId, identity]
    );

    if (!rows.length) throw new Error("PARTICIPANT_NOT_FOUND");
    return rows[0];
}

const sendError = (res, error, fallback) => {
    console.error(fallback, error);
    const status = error.message === "UNAUTHORIZED"
        ? 401
        : error.message === "PARTICIPANT_NOT_FOUND"
            ? 404
            : error.status || 500;

    return res.status(status).json({
        success: false,
        message: status === 401
            ? "Authentication required"
            : status === 404 && error.message === "PARTICIPANT_NOT_FOUND"
                ? "Participant account not found"
                : status === 500
                    ? fallback
                    : error.message
    });
};

// GET /api/events
exports.getEvents = async (req, res) => {
    try {
        const participant = await getParticipant(req);

        const [events] = await db.execute(
            `SELECT
                e.*,
                CASE WHEN r.id IS NOT NULL THEN 1 ELSE 0 END AS isRegistered,
                r.registration_code AS registrationCode
             FROM events e
             LEFT JOIN event_registrations r
                ON r.event_id = e.id
                AND r.jamiaNo = ?
                AND r.status = 'registered'
             WHERE e.status = 'published'
             ORDER BY e.event_date ASC, e.start_time ASC`,
            [participant.jamiaNo]
        );

        return res.json({ success: true, events });
    } catch (error) {
        return sendError(res, error, "Failed to fetch events");
    }
};

// GET /api/events/:id
exports.getEventDetails = async (req, res) => {
    try {
        const participant = await getParticipant(req);
        const eventId = Number(req.params.id);

        if (!Number.isSafeInteger(eventId) || eventId <= 0) {
            return res.status(400).json({ success: false, message: "Invalid event ID" });
        }

        const [rows] = await db.execute(
            `SELECT
                e.*,
                CASE WHEN r.id IS NOT NULL THEN 1 ELSE 0 END AS isRegistered,
                r.registration_code AS registrationCode
             FROM events e
             LEFT JOIN event_registrations r
                ON r.event_id = e.id
                AND r.jamiaNo = ?
                AND r.status = 'registered'
             WHERE e.id = ? AND e.status = 'published'
             LIMIT 1`,
            [participant.jamiaNo, eventId]
        );

        if (!rows.length) {
            return res.status(404).json({ success: false, message: "Event not found" });
        }

        return res.json({ success: true, event: rows[0] });
    } catch (error) {
        return sendError(res, error, "Failed to fetch event");
    }
};

// POST /api/events/:id/register
exports.registerEvent = async (req, res) => {
    let conn;
    let transactionStarted = false;

    try {
        const participant = await getParticipant(req);
        const eventId = Number(req.params.id);

        if (!Number.isSafeInteger(eventId) || eventId <= 0) {
            return res.status(400).json({ success: false, message: "Invalid event ID" });
        }

        conn = await db.getConnection();
        await conn.beginTransaction();
        transactionStarted = true;

        // Lock the event row so concurrent registration attempts for this
        // event are serialized even if a unique composite index is absent.
        const [events] = await conn.execute(
            `SELECT id FROM events
             WHERE id = ? AND status = 'published'
             LIMIT 1 FOR UPDATE`,
            [eventId]
        );

        if (!events.length) {
            await conn.rollback();
            transactionStarted = false;
            return res.status(404).json({ success: false, message: "Event is not available" });
        }

        const [existing] = await conn.execute(
            `SELECT id, registration_code, status
             FROM event_registrations
             WHERE event_id = ? AND jamiaNo = ?
             LIMIT 1 FOR UPDATE`,
            [eventId, participant.jamiaNo]
        );

        if (existing.length) {
            const registration = existing[0];

            if (registration.status !== "cancelled") {
                await conn.rollback();
                transactionStarted = false;
                return res.status(409).json({
                    success: false,
                    message: "You are already registered for this event",
                    registrationCode: registration.registration_code
                });
            }

            await conn.execute(
                `UPDATE event_registrations
                 SET status = 'registered', registered_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [registration.id]
            );

            await conn.commit();
            transactionStarted = false;

            return res.json({
                success: true,
                message: "Registration successful",
                registrationCode: registration.registration_code
            });
        }

        const registrationCode = "RDV26-" + crypto.randomBytes(6).toString("hex").toUpperCase();

        await conn.execute(
            `INSERT INTO event_registrations
             (event_id, jamiaNo, registration_code)
             VALUES (?, ?, ?)`,
            [eventId, participant.jamiaNo, registrationCode]
        );

        await conn.commit();
        transactionStarted = false;

        return res.status(201).json({
            success: true,
            message: "Registration successful",
            registrationCode
        });
    } catch (error) {
        if (transactionStarted && conn) {
            try { await conn.rollback(); } catch (rollbackError) {
                console.error("Registration rollback:", rollbackError);
            }
        }

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ success: false, message: "You are already registered" });
        }

        return sendError(res, error, "Registration failed");
    } finally {
        if (conn) conn.release();
    }
};

// GET /api/events/my/registrations
exports.getMyRegistrations = async (req, res) => {
    try {
        const participant = await getParticipant(req);
        const [registrations] = await db.execute(
            `SELECT
                r.id AS registrationId,
                r.registration_code AS registrationCode,
                r.status AS registrationStatus,
                r.registered_at AS registeredAt,
                e.*
             FROM event_registrations r
             INNER JOIN events e ON e.id = r.event_id
             WHERE r.jamiaNo = ?
             ORDER BY r.registered_at DESC`,
            [participant.jamiaNo]
        );

        return res.json({ success: true, registrations });
    } catch (error) {
        return sendError(res, error, "Failed to fetch registrations");
    }
};

// DELETE /api/events/:id/register
exports.cancelRegistration = async (req, res) => {
    try {
        const participant = await getParticipant(req);
        const eventId = Number(req.params.id);

        if (!Number.isSafeInteger(eventId) || eventId <= 0) {
            return res.status(400).json({ success: false, message: "Invalid event ID" });
        }

        const [result] = await db.execute(
            `UPDATE event_registrations
             SET status = 'cancelled'
             WHERE event_id = ?
               AND jamiaNo = ?
               AND status = 'registered'`,
            [eventId, participant.jamiaNo]
        );

        if (!result.affectedRows) {
            return res.status(404).json({ success: false, message: "Active registration not found" });
        }

        return res.json({ success: true, message: "Registration cancelled" });
    } catch (error) {
        return sendError(res, error, "Unable to cancel registration");
    }
};

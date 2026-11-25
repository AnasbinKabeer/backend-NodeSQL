
const db = require("../config/db");
const crypto = require("crypto");

// Resolve the logged-in participant.
// Existing auth middleware must populate req.user.
async function getParticipant(req) {
    const user = req.user;

    if (!user || (!user.id && !user.jamiaNo)) {
        throw new Error("UNAUTHORIZED");
    }

    const [rows] = await db.execute(
        `SELECT jamiaNo, name
         FROM students
         WHERE jamiaNo = ? OR id = ?
         ORDER BY (jamiaNo = ?) DESC
         LIMIT 1`,
        [
            user.jamiaNo || String(user.id),
            Number.isFinite(Number(user.id)) ? Number(user.id) : 0,
            user.jamiaNo || String(user.id)
        ]
    );

    if (!rows.length) {
        throw new Error("PARTICIPANT_NOT_FOUND");
    }

    return rows[0];
}

// GET /api/events
exports.getEvents = async (req, res) => {
    try {
        const participant = await getParticipant(req);

        const [events] = await db.execute(
            `SELECT
                e.*,
                CASE
                    WHEN r.id IS NOT NULL THEN 1
                    ELSE 0
                END AS isRegistered,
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

        res.json({
            success: true,
            events
        });
    } catch (error) {
        console.error("Get events:", error);

        res.status(error.message === "UNAUTHORIZED" ? 401 : 500)
            .json({
                success: false,
                message: error.message === "UNAUTHORIZED"
                    ? "Authentication required"
                    : "Failed to fetch events"
            });
    }
};

// GET /api/events/:id
exports.getEventDetails = async (req, res) => {
    try {
        const participant = await getParticipant(req);

        const [rows] = await db.execute(
            `SELECT
                e.*,
                CASE
                    WHEN r.id IS NOT NULL THEN 1
                    ELSE 0
                END AS isRegistered,
                r.registration_code AS registrationCode
             FROM events e
             LEFT JOIN event_registrations r
                ON r.event_id = e.id
                AND r.jamiaNo = ?
                AND r.status = 'registered'
             WHERE e.id = ? AND e.status = 'published'
             LIMIT 1`,
            [participant.jamiaNo, req.params.id]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Event not found"
            });
        }

        res.json({
            success: true,
            event: rows[0]
        });
    } catch (error) {
        console.error("Event details:", error);
        res.status(500).json({
            success: false,
            message: "Failed to fetch event"
        });
    }
};

// POST /api/events/:id/register
exports.registerEvent = async (req, res) => {
    try {
        const participant = await getParticipant(req);
        const eventId = Number(req.params.id);

        if (!Number.isInteger(eventId) || eventId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid event ID"
            });
        }

        const [events] = await db.execute(
            `SELECT id FROM events
             WHERE id = ? AND status = 'published'
             LIMIT 1`,
            [eventId]
        );

        if (!events.length) {
            return res.status(404).json({
                success: false,
                message: "Event is not available"
            });
        }

        const [existing] = await db.execute(
            `SELECT id, registration_code
             FROM event_registrations
             WHERE event_id = ?
             AND jamiaNo = ?
             LIMIT 1`,
            [eventId, participant.jamiaNo]
        );

        if (existing.length) {
            if (existing[0].status === "cancelled") {
                await db.execute(
                    `UPDATE event_registrations
                     SET status = 'registered',
                         registered_at = CURRENT_TIMESTAMP
                     WHERE id = ?`,
                    [existing[0].id]
                );
            } else {
                return res.status(409).json({
                    success: false,
                    message: "You are already registered for this event",
                    registrationCode: existing[0].registration_code
                });
            }

            return res.json({
                success: true,
                message: "Registration successful",
                registrationCode: existing[0].registration_code
            });
        }

        const registrationCode =
            "RDV26-" + crypto.randomBytes(6).toString("hex").toUpperCase();

        await db.execute(
            `INSERT INTO event_registrations
             (event_id, jamiaNo, registration_code)
             VALUES (?, ?, ?)`,
            [eventId, participant.jamiaNo, registrationCode]
        );

        res.status(201).json({
            success: true,
            message: "Registration successful",
            registrationCode
        });

    } catch (error) {
        console.error("Register event:", error);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "You are already registered"
            });
        }

        res.status(
            error.message === "UNAUTHORIZED" ? 401 :
                error.message === "PARTICIPANT_NOT_FOUND" ? 404 : 500
        ).json({
            success: false,
            message: error.message === "PARTICIPANT_NOT_FOUND"
                ? "Participant account not found"
                : "Registration failed"
        });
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

        res.json({
            success: true,
            registrations
        });
    } catch (error) {
        console.error("My registrations:", error);
        res.status(500).json({
            success: false,
            message: "Failed to fetch registrations"
        });
    }
};

// DELETE /api/events/:id/register
exports.cancelRegistration = async (req, res) => {
    try {
        const participant = await getParticipant(req);

        const [result] = await db.execute(
            `UPDATE event_registrations
             SET status = 'cancelled'
             WHERE event_id = ?
             AND jamiaNo = ?
             AND status = 'registered'`,
            [req.params.id, participant.jamiaNo]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Active registration not found"
            });
        }

        res.json({
            success: true,
            message: "Registration cancelled"
        });
    } catch (error) {
        console.error("Cancel registration:", error);
        res.status(500).json({
            success: false,
            message: "Unable to cancel registration"
        });
    }
};

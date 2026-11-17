
const db = require("../config/db");

/* ---------------- HELPERS ---------------- */

// Format date as YYYY-MM-DD
const fmtDate = (d) => {
    if (!d) return null;

    if (typeof d === "string") {
        return d.slice(0, 10);
    }

    return new Date(d).toISOString().slice(0, 10);
};

// Format 13:05:00 -> 1:05 PM
const fmtTime = (t) => {
    const [h, m] = String(t).split(":").map(Number);
    const ampm = h >= 12 ? "PM" : "AM";

    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ampm}`;
};

const toMinutes = (t) => {
    const [h, m] = String(t).split(":").map(Number);
    return h * 60 + m;
};

/* ---------------- GET ALL SCHEDULES ---------------- */

// GET /api/schedule
// Optional: ?date=2026-11-20
// Optional: ?status=live
// Optional: ?stage_id=3

exports.getSchedules = async (req, res) => {
    try {
        const { date, status, stage_id } = req.query;

        const joinFilter = [];
        const joinParams = [];

        if (date) {
            joinFilter.push("sc.event_date = ?");
            joinParams.push(date);
        }

        if (status) {
            joinFilter.push("sc.status = ?");
            joinParams.push(status);
        }

        const [rows] = await db.query(
            `SELECT
                s.id AS stage_id,
                s.name AS stage_name,
                s.location,
                sc.id AS event_id,
                sc.program_name,
                sc.category,
                sc.event_date,
                sc.start_time,
                sc.end_time,
                sc.status

            FROM stages s

            LEFT JOIN schedule sc
                ON sc.stage_id = s.id
                ${joinFilter.length
                ? "AND " + joinFilter.join(" AND ")
                : ""
            }

            ${stage_id ? "WHERE s.id = ?" : ""}

            ORDER BY
                s.id,
                sc.event_date,
                sc.start_time`,
            [
                ...joinParams,
                ...(stage_id ? [stage_id] : [])
            ]
        );

        const map = new Map();

        for (const r of rows) {
            if (!map.has(r.stage_id)) {
                map.set(r.stage_id, {
                    id: r.stage_id,
                    name: r.stage_name,
                    location: r.location,
                    events: [],
                });
            }

            if (r.event_id) {
                map.get(r.stage_id).events.push({
                    id: String(r.event_id),
                    title: r.program_name,
                    category: r.category,
                    venue: r.stage_name,
                    date: fmtDate(r.event_date),
                    time: `${fmtTime(r.start_time)} - ${fmtTime(r.end_time)}`,
                    startMinutes: toMinutes(r.start_time),
                    endMinutes: toMinutes(r.end_time),
                    status: r.status,
                });
            }
        }

        return res.json({
            success: true,
            data: [...map.values()],
        });

    } catch (err) {
        console.error("GET /schedule:", err);

        return res.status(500).json({
            success: false,
            message: "Server error",
        });
    }
};

const db = require("../config/db");

// GET /api/admin/dashboard
exports.getDashboard = async (req, res) => {
    try {
        const [
            [studentRows],
            [deviceRows],
            [notificationRows],
            [programRows],
            [recentNotifications],
        ] = await Promise.all([
            db.execute(
                "SELECT COUNT(*) AS total FROM students"
            ),

            db.execute(
                `SELECT
                    COUNT(*) AS total,
                    COUNT(DISTINCT push_token) AS uniqueDevices
                 FROM device_push_tokens
                 WHERE is_active = TRUE`
            ),

            db.execute(
                "SELECT COUNT(*) AS total FROM notifications"
            ),

            db.execute(
                "SELECT COUNT(*) AS total FROM programs"
            ),

            db.execute(
                `SELECT
                    title,
                    body,
                    type,
                    created_at,
                    COUNT(*) AS recipients
                 FROM notifications
                 GROUP BY title, body, type, created_at
                 ORDER BY created_at DESC
                 LIMIT 5`
            ),
        ]);

        return res.json({
            success: true,
            data: {
                statistics: {
                    participants: studentRows[0].total,
                    activeDevices: deviceRows[0].total,
                    notifications: notificationRows[0].total,
                    programs: programRows[0].total,
                },
                recentNotifications,
            },
        });

    } catch (error) {
        console.error("Dashboard statistics error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to load dashboard statistics",
        });
    }
};
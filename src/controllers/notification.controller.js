
const db = require("../config/db");
const { sendPushNotifications } = require("../services/notification.service");


// Register an authenticated device
exports.registerDevice = async (req, res) => {
    try {
        const userId = req.user.id;
        const { pushToken, platform } = req.body;

        if (
            !pushToken ||
            !["android", "ios"].includes(platform) ||
            !pushToken.startsWith("ExponentPushToken[")
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid push token or platform",
            });
        }

        await db.execute(
            `INSERT INTO device_push_tokens
        (user_id, push_token, platform, is_active)
       VALUES (?, ?, ?, TRUE)
       ON DUPLICATE KEY UPDATE
        user_id = VALUES(user_id),
        platform = VALUES(platform),
        is_active = TRUE`,
            [userId, pushToken, platform]
        );

        res.json({
            success: true,
            message: "Device registered successfully",
        });

    } catch (error) {
        console.error("Device registration:", error);

        res.status(500).json({
            success: false,
            message: "Device registration failed",
        });
    }
};

// Send a notification to one participant
exports.sendToUser = async (req, res) => {
    try {
        const { userId, title, body, data } = req.body;

        if (!userId || !title || !body) {
            return res.status(400).json({
                success: false,
                message: "userId, title and body are required",
            });
        }

        const [rows] = await db.execute(
            `SELECT push_token
       FROM device_push_tokens
       WHERE user_id = ? AND is_active = TRUE`,
            [userId]
        );

        if (rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No registered devices found",
            });
        }

        const { sendPushNotifications } =
            require("../services/notification.service");

        const tokens = rows.map(row => row.push_token);

        const tickets = await sendPushNotifications(
            tokens,
            title,
            body,
            data || {}
        );

        res.json({
            success: true,
            message: "Notification submitted to Expo",
            tickets,
        });

    } catch (error) {
        console.error("Send notification:", error);

        res.status(500).json({
            success: false,
            message: "Notification sending failed",
        });
    }
};

// Broadcast notification to all registered participants
exports.broadcastToAll = async (req, res) => {
    try {
        const { title, body, data } = req.body;

        // Validate input
        if (
            !title ||
            !body ||
            typeof title !== "string" ||
            typeof body !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Title and body are required",
            });
        }

        // Get all active device tokens
        const [devices] = await db.execute(
            `SELECT DISTINCT push_token
       FROM device_push_tokens
       WHERE is_active = TRUE`
        );

        if (devices.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No registered devices found",
            });
        }

        const tokens = devices.map(
            device => device.push_token
        );

        // Send notification through Expo
        const result = await sendPushNotifications(
            tokens,
            title.trim(),
            body.trim(),
            data || {}
        );

        const accepted = result.tickets.filter(
            ticket => ticket.status === "ok"
        ).length;

        const rejected = result.tickets.filter(
            ticket => ticket.status === "error"
        ).length;

        return res.json({
            success: true,
            message: "Broadcast notification processed",

            statistics: {
                registeredDevices: devices.length,
                validTokens: result.totalMessages,
                invalidTokens: result.invalidTokens,
                expoAccepted: accepted,
                expoRejected: rejected,
                failedChunks: result.failedChunks,
            },

            tickets: result.tickets,
        });

    } catch (error) {
        console.error("Broadcast notification error:", error);

        return res.status(500).json({
            success: false,
            message: "Broadcast notification failed",
        });
    }
};

// Send notification to participants of a particular program
exports.sendToProgram = async (req, res) => {
    try {
        const { programId, title, body, data } = req.body;

        // Validate request
        if (!programId || !title || !body) {
            return res.status(400).json({
                success: false,
                message: "programId, title and body are required",
            });
        }

        if (
            typeof title !== "string" ||
            typeof body !== "string" ||
            !title.trim() ||
            !body.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid notification title or body",
            });
        }

        // Get selected program participants and their devices
        const [participants] = await db.execute(
            `SELECT DISTINCT
          s.id AS student_id,
          s.jamiaNo,
          s.name AS student_name,
          p.id AS program_id,
          p.name AS program_name,
          d.push_token

       FROM programlist pl

       INNER JOIN students s
          ON pl.student = s.id

       INNER JOIN programs p
          ON pl.program = p.id

       INNER JOIN device_push_tokens d
          ON d.user_id = s.id

       WHERE pl.program = ?
         AND d.is_active = TRUE`,
            [programId]
        );

        if (participants.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No registered participants with active devices found",
            });
        }

        const tokens = [
            ...new Set(
                participants.map(p => p.push_token)
            ),
        ];

        // Send notifications
        const result = await sendPushNotifications(
            tokens,
            title.trim(),
            body.trim(),
            {
                ...data,
                type: "program",
                programId: String(programId),
            }
        );

        const accepted = result.tickets.filter(
            ticket => ticket.status === "ok"
        ).length;

        const rejected = result.tickets.filter(
            ticket => ticket.status === "error"
        ).length;

        return res.json({
            success: true,
            message: "Program notification processed",

            program: {
                id: participants[0].program_id,
                name: participants[0].program_name,
            },

            statistics: {
                registeredParticipants: new Set(
                    participants.map(p => p.student_id)
                ).size,

                registeredDevices: tokens.length,
                expoAccepted: accepted,
                expoRejected: rejected,
                invalidTokens: result.invalidTokens,
                failedChunks: result.failedChunks,
            },
        });

    } catch (error) {
        console.error("Program notification error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to send program notification",
        });
    }
};



// GET /api/notifications
exports.getNotifications = async (req, res) => {
    try {
        const userId = req.user.id;

        const [rows] = await db.execute(
            `SELECT
                id,
                type,
                title,
                body,
                data,
                is_read,
                created_at
             FROM notifications
             WHERE user_id = ?
             ORDER BY created_at DESC`,
            [userId]
        );

        const [countRows] = await db.execute(
            `SELECT COUNT(*) AS unreadCount
             FROM notifications
             WHERE user_id = ? AND is_read = FALSE`,
            [userId]
        );

        res.json({
            success: true,
            data: rows.map((item) => ({
                ...item,
                data: typeof item.data === "string"
                    ? JSON.parse(item.data)
                    : item.data,
                is_read: Boolean(item.is_read),
            })),
            unreadCount: countRows[0].unreadCount,
        });
    } catch (error) {
        console.error("Get notifications:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load notifications",
        });
    }
};


// PATCH /api/notifications/:id/read
exports.markAsRead = async (req, res) => {
    try {
        const userId = req.user.id;
        const notificationId = req.params.id;

        const [result] = await db.execute(
            `UPDATE notifications
             SET is_read = TRUE
             WHERE id = ? AND user_id = ?`,
            [notificationId, userId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                success: false,
                message: "Notification not found",
            });
        }

        res.json({
            success: true,
            message: "Notification marked as read",
        });
    } catch (error) {
        console.error("Mark notification read:", error);
        res.status(500).json({
            success: false,
            message: "Failed to update notification",
        });
    }
};


// PATCH /api/notifications/read-all
exports.markAllAsRead = async (req, res) => {
    try {
        await db.execute(
            `UPDATE notifications
             SET is_read = TRUE
             WHERE user_id = ? AND is_read = FALSE`,
            [req.user.id]
        );

        res.json({
            success: true,
            message: "All notifications marked as read",
        });
    } catch (error) {
        console.error("Mark all notifications:", error);
        res.status(500).json({
            success: false,
            message: "Failed to update notifications",
        });
    }
};


// POST /api/notifications/broadcast  -with push and noraml notification
exports.broadcastNotification = async (req, res) => {
    try {
        const { title, body, type, data = {} } = req.body;

        if (!title || !body) {
            return res.status(400).json({
                success: false,
                message: "Title and body are required",
            });
        }

        // 1. Get all students
        const [students] = await db.execute(
            "SELECT id FROM students"
        );

        if (!students.length) {
            return res.status(404).json({
                success: false,
                message: "No students found",
            });
        }

        // 2. Save notification history in MySQL
        const values = students.map((student) => [
            student.id,
            type || "announcement",
            title,
            body,
            JSON.stringify(data),
        ]);

        // Insert in batches
        for (let i = 0; i < values.length; i += 500) {
            const batch = values.slice(i, i + 500);

            const placeholders = batch
                .map(() => "(?, ?, ?, ?, ?)")
                .join(", ");

            const flattenedValues = batch.flat();

            await db.execute(
                `INSERT INTO notifications
         (user_id, type, title, body, data)
         VALUES ${placeholders}`,
                flattenedValues
            );
        }

        // 3. Fetch registered device tokens
        const [devices] = await db.execute(
            `SELECT DISTINCT push_token
       FROM device_push_tokens
       WHERE is_active = TRUE`
        );

        const tokens = devices.map((device) => device.push_token);

        // 4. Send push notifications
        const pushResult = await sendPushNotifications(
            tokens,
            title,
            body,
            data
        );

        return res.status(200).json({
            success: true,
            message: "Broadcast notification created",
            savedNotifications: students.length,
            registeredDevices: tokens.length,
            pushResult,
        });

    } catch (error) {
        console.error("Broadcast notification error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create broadcast notification",
            error: error.message,
        });
    }
};
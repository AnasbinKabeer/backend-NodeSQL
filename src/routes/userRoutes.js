const express = require("express");
const fetch = require("node-fetch");
//////fdg for noti
const db = require("../config/db");

const router = express.Router();


const {
    getUsers,
    getUserById,
    createUser,
    deleteUser,
    verifyStudent,
    getStudentByJamiaNo
} = require("../controllers/userController");

// GET all users
router.get("/", getUsers);

// GET one user
router.get("/:id", getUserById);

// GET one user by jamiaNO
router.get("/jamia/:jamiaNo", getStudentByJamiaNo);


// CREATE user
router.post("/", createUser);


// VERIFY user
router.post("/verify", verifyStudent);

// DELETE user
router.delete("/:id", deleteUser);





///noti
router.post("/save-token", async (req, res) => {
    const { userId, token, deviceType } = req.body;

    if (!userId || !token) {
        return res.status(400).json({ success: false, message: "Missing userId or token" });
    }

    try {
        const query = `
            INSERT INTO device_tokens (user_id, token, device_type)
            VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE
                user_id = VALUES(user_id),
                device_type = VALUES(device_type),
                updated_at = CURRENT_TIMESTAMP
        `;
        await db.execute(query, [userId, token, deviceType]);

        return res.status(200).json({ success: true, message: "Device token saved successfully" });
    } catch (error) {
        console.error("Error saving device token:", error.message);
        return res.status(500).json({ success: false, message: "Database error while saving token" });
    }
});

// Route: Trigger Push Notification to a Specific User
router.post("/send-notification", async (req, res) => {
    const { userId, title, body, data } = req.body;

    try {
        const [rows] = await db.execute("SELECT token FROM device_tokens WHERE user_id = ?", [userId]);

        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: "No registered device token for this user" });
        }

        const messages = rows.map((row) => ({
            to: row.token,
            sound: "default",
            title: title,
            body: body,
            data: data || {},
        }));

        const response = await fetch("https://exp.host/--/api/v2/push/send", {
            method: "POST",
            headers: {
                Accept: "application/json",
                "Accept-encoding": "gzip, deflate",
                "Content-Type": "application/json",
            },
            body: JSON.stringify(messages),
        });

        const result = await response.json();
        return res.status(200).json({ success: true, result });
    } catch (error) {
        console.error("Error sending notification:", error.message);
        return res.status(500).json({ success: false, message: "Failed to send push notification" });
    }
});

module.exports = router;
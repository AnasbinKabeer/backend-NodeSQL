
const db = require("../config/db");
const { sendPushNotifications } = require("../services/notification.service");

const allowedTypes = ["announcement", "event", "points", "live"];

const allowedAudiences = [
    "everyone",
    "campus",
    "category",
    "program",
    "individual",
];

// --------------------------------------------------
// GET RECIPIENT IDS
// --------------------------------------------------

async function getRecipientIds(connection, audienceType, audienceValue) {
    let sql;
    let params = [];

    switch (audienceType) {
        case "everyone":
            sql = "SELECT id FROM students";
            break;

        case "campus":
            sql = "SELECT id FROM students WHERE campus = ?";
            params = [audienceValue];
            break;

        case "category":
            sql = "SELECT id FROM students WHERE category = ?";
            params = [audienceValue];
            break;

        case "program":
            sql = `
                SELECT DISTINCT s.id
                FROM students s
                INNER JOIN programlist pl ON pl.student = s.id
                WHERE pl.program = ?
            `;
            params = [audienceValue];
            break;

        case "individual":
            sql = "SELECT id FROM students WHERE id = ?";
            params = [audienceValue];
            break;

        default:
            throw new Error("Invalid audience type");
    }

    const [rows] = await connection.execute(sql, params);

    return rows.map(row => row.id);
}


// --------------------------------------------------
// VALIDATE IMAGE URL
// --------------------------------------------------

function validateImageUrl(image) {
    if (image === null || image === undefined || image === "") {
        return null;
    }

    if (typeof image !== "string" || image.length > 1000) {
        throw new Error("Invalid image URL");
    }

    let parsedUrl;

    try {
        parsedUrl = new URL(image.trim());
    } catch {
        throw new Error("Invalid image URL");
    }

    if (parsedUrl.protocol !== "https:") {
        throw new Error("Image URL must use HTTPS");
    }

    return parsedUrl.toString();
}


// --------------------------------------------------
// POST /api/admin/notifications/send
// SEND NOTIFICATION CAMPAIGN
// --------------------------------------------------

exports.sendNotification = async (req, res) => {
    let connection;

    let campaignId = null;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();

        const {
            title,
            body,
            type = "announcement",
            audienceType,
            audienceValue = null,
            data = {},
            image = null,
        } = req.body;

        // 1. Validate title and body

        if (
            typeof title !== "string" ||
            !title.trim() ||
            typeof body !== "string" ||
            !body.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Title and body are required",
            });
        }

        // 2. Validate notification type

        if (!allowedTypes.includes(type)) {
            return res.status(400).json({
                success: false,
                message: "Invalid notification type",
            });
        }

        // 3. Validate audience

        if (!allowedAudiences.includes(audienceType)) {
            return res.status(400).json({
                success: false,
                message: "Invalid audience type",
            });
        }

        if (
            audienceType !== "everyone" &&
            (
                audienceValue === null ||
                audienceValue === undefined ||
                String(audienceValue).trim() === ""
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Audience value is required",
            });
        }

        // 4. Validate notification data

        if (
            !data ||
            typeof data !== "object" ||
            Array.isArray(data)
        ) {
            return res.status(400).json({
                success: false,
                message: "Notification data must be an object",
            });
        }

        // 5. Validate image

        let cleanImage;

        try {
            cleanImage = validateImageUrl(image);
        } catch (error) {
            return res.status(400).json({
                success: false,
                message: error.message,
            });
        }

        const cleanTitle = title.trim();
        const cleanBody = body.trim();

        const cleanAudienceValue =
            audienceValue === null
                ? null
                : String(audienceValue).trim();

        // --------------------------------------------------
        // START DATABASE TRANSACTION
        // --------------------------------------------------

        await connection.beginTransaction();
        transactionStarted = true;

        // 6. Resolve recipients

        const studentIds = await getRecipientIds(
            connection,
            audienceType,
            cleanAudienceValue
        );

        if (!studentIds.length) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "No participants found for this audience",
            });
        }

        // 7. Create campaign

        const [campaignResult] = await connection.execute(
            `
            INSERT INTO notification_campaigns
            (
                title,
                body,
                type,
                audience_type,
                audience_value,
                image_url,
                data,
                total_recipients,
                created_by,
                status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing')
            `,
            [
                cleanTitle,
                cleanBody,
                type,
                audienceType,
                cleanAudienceValue,
                cleanImage,
                JSON.stringify(data),
                studentIds.length,
                req.admin.id,
            ]
        );

        campaignId = campaignResult.insertId;

        // 8. Save notification history for participants

        for (let i = 0; i < studentIds.length; i += 500) {
            const batch = studentIds.slice(i, i + 500);

            const placeholders = batch
                .map(() => "(?, ?, ?, ?, ?, ?)")
                .join(", ");

            const values = batch.flatMap(studentId => [
                studentId,
                campaignId,
                type,
                cleanTitle,
                cleanBody,
                JSON.stringify({
                    ...data,
                    campaignId,
                    ...(cleanImage ? { image: cleanImage } : {}),
                }),
            ]);

            await connection.execute(
                `
                INSERT INTO notifications
                (
                    user_id,
                    campaign_id,
                    type,
                    title,
                    body,
                    data
                )
                VALUES ${placeholders}
                `,
                values
            );
        }

        // 9. Commit database transaction

        await connection.commit();
        transactionStarted = false;

        // --------------------------------------------------
        // FETCH REGISTERED DEVICES
        // --------------------------------------------------

        let devices = [];

        for (let i = 0; i < studentIds.length; i += 500) {
            const batch = studentIds.slice(i, i + 500);

            const placeholders = batch
                .map(() => "?")
                .join(", ");

            const [rows] = await db.execute(
                `
                SELECT DISTINCT push_token
                FROM device_push_tokens
                WHERE is_active = TRUE
                AND user_id IN (${placeholders})
                `,
                batch
            );

            devices.push(...rows);
        }

        const tokens = [
            ...new Set(
                devices.map(device => device.push_token)
            ),
        ];

        // --------------------------------------------------
        // SEND EXPO PUSH NOTIFICATIONS
        // --------------------------------------------------

        let pushResult = {
            tickets: [],
            totalMessages: 0,
            invalidTokens: 0,
            failedChunks: 0,
        };

        let pushError = null;

        if (tokens.length > 0) {
            try {
                pushResult = await sendPushNotifications(
                    tokens,
                    cleanTitle,
                    cleanBody,
                    {
                        ...data,
                        campaignId: String(campaignId),
                        type,
                    },
                    cleanImage
                );

            } catch (error) {
                pushError = error.message;

                console.error(
                    "Expo push error:",
                    error
                );
            }
        }

        // --------------------------------------------------
        // CALCULATE EXPO TICKET STATISTICS
        // --------------------------------------------------

        const tickets = pushResult.tickets || [];

        const accepted = tickets.filter(
            ticket => ticket.status === "ok"
        ).length;

        const rejected = tickets.filter(
            ticket => ticket.status === "error"
        ).length;

        const failedChunks = pushResult.failedChunks || 0;

        // Invalid tokens are not included in the messages sent
        const invalidTokens = pushResult.invalidTokens || 0;

        // --------------------------------------------------
        // CAMPAIGN STATUS
        // --------------------------------------------------

        let status;

        if (tokens.length === 0) {
            status = "failed";
        } else if (
            pushError ||
            failedChunks > 0 ||
            rejected > 0 ||
            invalidTokens > 0 ||
            accepted < tokens.length
        ) {
            status = accepted > 0 ? "partial" : "failed";
        } else {
            status = "sent";
        }

        // --------------------------------------------------
        // UPDATE CAMPAIGN STATISTICS
        // --------------------------------------------------

        await db.execute(
            `
            UPDATE notification_campaigns
            SET
                registered_devices = ?,
                expo_accepted = ?,
                expo_rejected = ?,
                status = ?
            WHERE id = ?
            `,
            [
                tokens.length,
                accepted,
                rejected,
                status,
                campaignId,
            ]
        );

        // --------------------------------------------------
        // RESPONSE
        // --------------------------------------------------

        return res.status(200).json({
            success: true,
            message: "Notification campaign created",

            campaign: {
                id: campaignId,
                title: cleanTitle,
                body: cleanBody,
                type,

                audienceType,
                audienceValue: cleanAudienceValue,

                image: cleanImage,

                recipients: studentIds.length,
                registeredDevices: tokens.length,

                expoAccepted: accepted,
                expoRejected: rejected,

                invalidTokens,
                failedChunks,

                status,
                pushError,
            },
        });

    } catch (error) {

        if (transactionStarted && connection) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error(
                    "Transaction rollback error:",
                    rollbackError
                );
            }
        }

        console.error(
            "Admin notification error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to create notification campaign",
            error: error.message,
        });

    } finally {

        if (connection) {
            connection.release();
        }
    }
};


// --------------------------------------------------
// GET /api/admin/notifications
// GET CAMPAIGN HISTORY
// --------------------------------------------------

exports.getCampaigns = async (req, res) => {
    try {
        const [rows] = await db.execute(
            `
            SELECT *
            FROM notification_campaigns
            ORDER BY created_at DESC
            LIMIT 100
            `
        );

        return res.json({
            success: true,
            data: rows,
        });

    } catch (error) {
        console.error(
            "Get campaigns:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to load campaigns",
        });
    }
};

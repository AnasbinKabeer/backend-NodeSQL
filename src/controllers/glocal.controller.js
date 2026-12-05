const crypto = require("crypto");
const db = require("../config/db");
const { sendPushNotifications } = require("../services/notification.service");

// ==========================================
// HELPERS
// ==========================================

const token = () => crypto.randomBytes(32).toString("hex");

const hash = (value) =>
    crypto.createHash("sha256").update(value).digest("hex");

const reference = () => `GC-${crypto.randomUUID()}`;

const GLocalVenueRadiusMeters = 5;
const EARTH_RADIUS_METERS = 6371000;

const validCoordinate = (latitude, longitude) =>
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 &&
    longitude >= -180 && longitude <= 180;

// Keep the venue distance calculation on the server so every claim uses the same fence.
const distanceInMeters = (first, second) => {
    const radians = (degrees) => degrees * Math.PI / 180;
    const latitudeDelta = radians(second.latitude - first.latitude);
    const longitudeDelta = radians(second.longitude - first.longitude);
    const value = Math.sin(latitudeDelta / 2) ** 2 +
        Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude)) *
        Math.sin(longitudeDelta / 2) ** 2;

    return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(value));
};

const validToken = (value) =>
    typeof value === "string" &&
    /^[a-f0-9]{64}$/.test(value);

const validPositive = (value) =>
    Number.isSafeInteger(value) && value > 0;

const fail = (message, status = 400) =>
    Object.assign(new Error(message), { status });

const normalizeAdminRole = (role) =>
    typeof role === "string" ? role.toLowerCase().replace(/[^a-z]/g, "") : "";

const hasAdminRole = (req, allowedRoles) =>
    allowedRoles.includes(normalizeAdminRole(req.admin?.role));

// Decode a participant-card QR. Supports the Base64 JamiaNo format
// and plain JamiaNo values for backward compatibility.
const decodeParticipantQR = (value) => {
    if (typeof value !== "string" || !value.trim() || value.length > 500) {
        throw fail("Invalid participant card QR");
    }

    const raw = value.trim();
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);

    try {
        const decoded = Buffer.from(padded, "base64").toString("utf8").trim();
        const canonical = Buffer.from(decoded, "utf8").toString("base64").replace(/=+$/, "");
        const supplied = padded.replace(/=+$/, "");

        if (
            decoded &&
            canonical === supplied &&
            /^[A-Za-z0-9_-]{1,100}$/.test(decoded)
        ) {
            return decoded;
        }
    } catch (_) {
        // Fall through to plain JamiaNo validation.
    }

    if (/^[A-Za-z0-9_-]{1,100}$/.test(raw)) {
        return raw;
    }

    throw fail("Invalid participant card QR");
};

const errorResponse = (res, err, label) => {
    console.error(label, err);

    return res.status(err.status || 500).json({
        success: false,
        message: err.status
            ? err.message
            : "Unable to process request"
    });
};

// Get student's JamiaNo using student ID
const getJamiaNo = async (conn, id) => {
    const [rows] = await conn.execute(
        `SELECT jamiaNo
         FROM students
         WHERE id = ?
         LIMIT 1`,
        [id]
    );

    if (!rows.length || !rows[0].jamiaNo) {
        throw fail("Student not found", 404);
    }

    return rows[0].jamiaNo;
};

// Create wallet if it doesn't exist
const ensureWallet = async (conn, jamiaNo) => {
    await conn.execute(
        `INSERT INTO glocal_wallets (jamia_no)
         VALUES (?)
         ON DUPLICATE KEY UPDATE jamia_no = VALUES(jamia_no)`,
        [jamiaNo]
    );
};

// Pagination helper
const pagination = (
    query,
    defaultLimit = 30,
    maxLimit = 100
) => {
    const l = Number(query.limit);
    const o = Number(query.offset);

    return {
        limit:
            Number.isSafeInteger(l) && l > 0
                ? Math.min(l, maxLimit)
                : defaultLimit,

        offset:
            Number.isSafeInteger(o) && o >= 0
                ? o
                : 0
    };
};

// Transaction helper
const runTransaction = async (work) => {
    const conn = await db.getConnection();

    let active = false;

    try {
        await conn.beginTransaction();
        active = true;

        const result = await work(conn);

        await conn.commit();
        active = false;

        return result;

    } catch (err) {
        if (active) {
            try {
                await conn.rollback();
            } catch (rollbackError) {
                console.error("Glocal rollback:", rollbackError);
            }
        }

        throw err;

    } finally {
        conn.release();
    }
};

// Format wallet response
const walletOutput = (row) => ({
    balance: Number(row.balance),
    totalEarned: Number(row.totalEarned),
    totalRedeemed: Number(row.totalRedeemed),
    status: row.status,
    welcomeClaimed: Boolean(row.welcomeClaimed)
});


// ==========================================
// 1. STUDENT GET WALLET
// GET /api/glocal/wallet
// ==========================================

exports.getWallet = async (req, res) => {
    try {
        const jamiaNo = await getJamiaNo(
            db,
            req.user.id
        );

        await ensureWallet(db, jamiaNo);

        const [rows] = await db.execute(
            `SELECT
                w.balance,
                w.total_earned AS totalEarned,
                w.total_redeemed AS totalRedeemed,
                w.status,
                EXISTS (
                    SELECT 1
                    FROM glocal_transactions t
                    WHERE t.jamia_no = w.jamia_no
                      AND t.type = 'earn'
                      AND t.activity_id IS NULL
                      AND t.description = 'Welcome Reward'
                ) AS welcomeClaimed
             FROM glocal_wallets w
             WHERE w.jamia_no = ?
             LIMIT 1`,
            [jamiaNo]
        );

        if (!rows.length) {
            throw fail("Wallet not found", 404);
        }

        return res.json({
            success: true,
            data: walletOutput(rows[0])
        });

    } catch (err) {
        return errorResponse(res, err, "getWallet");
    }
};


// ==========================================
// 2. STUDENT GET ACTIVITIES
// GET /api/glocal/activities
// ==========================================

exports.getActivities = async (req, res) => {
    try {
        const jamiaNo = await getJamiaNo(
            db,
            req.user.id
        );

        const [rows] = await db.execute(
            `
            SELECT
                a.id,
                a.title,
                a.description,
                a.coins,
                a.event_id AS eventId,
                a.requires_registration AS requiresRegistration,
                a.starts_at AS startsAt,
                a.ends_at AS endsAt,
                a.status,

                CASE
                    WHEN a.requires_registration = 0 THEN 1
                    WHEN a.event_id IS NULL THEN 0
                    WHEN EXISTS (
                        SELECT 1
                        FROM event_registrations er
                        WHERE er.event_id = a.event_id
                          AND er.jamiaNo = ?
                          AND er.status = 'registered'
                    ) THEN 1
                    ELSE 0
                END AS isRegistered,

                EXISTS (
                    SELECT 1
                    FROM glocal_transactions t
                    WHERE t.jamia_no = ?
                      AND t.activity_id = a.id
                      AND t.type = 'earn'
                ) AS claimed

            FROM glocal_activities a

            WHERE a.status IN ('active', 'inactive')

            ORDER BY a.created_at DESC
            `,
            [jamiaNo, jamiaNo]
        );

        return res.json({
            success: true,
            data: rows.map((r) => ({
                ...r,
                coins: Number(r.coins),
                eventId: r.eventId == null ? null : Number(r.eventId),
                requiresRegistration: Boolean(r.requiresRegistration),
                isRegistered: Boolean(r.isRegistered),
                claimed: Boolean(r.claimed)
            }))
        });

    } catch (err) {
        return errorResponse(res, err, "getActivities");
    }
};


// ==========================================
// 3. STUDENT CLAIM COINS
// POST /api/glocal/claim
// ==========================================

exports.claimCoins = async (req, res) => {
    try {
        const { activityId, qrToken, latitude, longitude, accuracy } = req.body || {};

        const id = Number(activityId);

        if (
            !validPositive(id) ||
            !validToken(qrToken)
        ) {
            throw fail(
                "Valid activity ID and QR token required"
            );
        }

        const result = await runTransaction(async (conn) => {

            const jamiaNo = await getJamiaNo(
                conn,
                req.user.id
            );

            await ensureWallet(conn, jamiaNo);

            // Lock activity
            const [activities] = await conn.execute(
                `
                SELECT *,
                    (starts_at IS NULL OR starts_at <= NOW()) AS started,
                    (ends_at IS NULL OR ends_at >= NOW()) AS notEnded

                FROM glocal_activities

                WHERE id = ?

                FOR UPDATE
                `,
                [id]
            );

            if (!activities.length) {
                throw fail("Activity not found", 404);
            }

            const activity = activities[0];

            if (activity.status !== "active") {
                throw fail("Activity is not active");
            }

            if (!Number(activity.started)) {
                throw fail("Activity has not started");
            }

            if (!Number(activity.notEnded)) {
                throw fail("Activity has ended");
            }

            // Verify QR
            if (hash(qrToken) !== activity.qr_token_hash) {
                throw fail("Invalid activity QR");
            }

            if (activity.venue_latitude == null || activity.venue_longitude == null) {
                throw fail("The venue location has not been set yet. Please ask the organiser to add it.", 409);
            }

            if (!validCoordinate(latitude, longitude) || !Number.isFinite(accuracy) || accuracy < 0) {
                throw fail("Unable to verify your location. Please enable precise location and scan again.", 400);
            }

            if (accuracy > GLocalVenueRadiusMeters) {
                throw fail("Your location is not accurate enough yet. Turn on precise location, move to an open area, and scan again.", 403);
            }

            // A fixed QR can be shared, so only award points when the phone is inside the saved venue fence.
            const venueDistance = distanceInMeters(
                { latitude: Number(activity.venue_latitude), longitude: Number(activity.venue_longitude) },
                { latitude: Number(latitude), longitude: Number(longitude) }
            );
            if (venueDistance > GLocalVenueRadiusMeters) {
                throw fail("You are too far away from this venue. Please move closer to the QR code location and scan again.", 403);
            }

            // Registration is separate from coin claiming. A participant must
            // have an active registration for the linked event when required.
            if (Number(activity.requires_registration) === 1) {
                if (!activity.event_id) {
                    throw fail("This activity is missing its linked event. Please contact the organiser.", 409);
                }

                const [registrations] = await conn.execute(
                    `SELECT id
                     FROM event_registrations
                     WHERE event_id = ?
                       AND jamiaNo = ?
                       AND status = 'registered'
                     LIMIT 1
                     FOR UPDATE`,
                    [activity.event_id, jamiaNo]
                );

                if (!registrations.length) {
                    throw fail("Please register for this event before claiming Glocal Coins.", 403);
                }
            }

            // Activity row is already locked above, so repeat claims for this
            // activity are serialized even if the table has no unique index.
            const [previousClaims] = await conn.execute(
                `SELECT id
                 FROM glocal_transactions
                 WHERE jamia_no = ?
                   AND activity_id = ?
                   AND type = 'earn'
                 LIMIT 1
                 FOR UPDATE`,
                [jamiaNo, activity.id]
            );

            if (previousClaims.length) {
                throw fail("You have already claimed this activity", 409);
            }

            // Lock wallet
            const [wallets] = await conn.execute(
                `
                SELECT *
                FROM glocal_wallets
                WHERE jamia_no = ?
                FOR UPDATE
                `,
                [jamiaNo]
            );

            const wallet = wallets[0];

            if (!wallet || wallet.status !== "active") {
                throw fail("Wallet is blocked", 403);
            }

            const amount = Number(activity.coins);
            const before = Number(wallet.balance);
            const after = before + amount;

            if (
                !validPositive(amount) ||
                !Number.isSafeInteger(after)
            ) {
                throw fail("Invalid reward amount");
            }

            const ref = reference();

            // Insert earning transaction
            await conn.execute(
                `
                INSERT INTO glocal_transactions (
                    reference,
                    jamia_no,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    activity_id,
                    description,
                    actor_id
                )

                VALUES (?, ?, 'earn', ?, ?, ?, ?, ?, ?)
                `,
                [
                    ref,
                    jamiaNo,
                    amount,
                    before,
                    after,
                    activity.id,
                    activity.title,
                    String(req.user.id)
                ]
            );

            // Update wallet
            await conn.execute(
                `
                UPDATE glocal_wallets

                SET balance = ?,
                    total_earned = total_earned + ?

                WHERE jamia_no = ?
                `,
                [
                    after,
                    amount,
                    jamiaNo
                ]
            );

            return {
                reference: ref,
                earned: amount,
                balance: after
            };
        });

        return res.json({
            success: true,
            message: "Glocal Coins credited successfully",
            data: result
        });

    } catch (err) {

        if (err.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "You have already claimed this activity"
            });
        }

        return errorResponse(res, err, "claimCoins");
    }
};


// ==========================================
// STUDENT: CLAIM WELCOME REWARD
// POST /api/glocal/welcome-reward
// ==========================================

exports.claimWelcomeReward = async (req, res) => {
    try {
        const { qrValue } = req.body || {};
        const scannedJamiaNo = decodeParticipantQR(qrValue);

        const result = await runTransaction(async (conn) => {
            // Never trust the scanned value alone: identify the logged-in student.
            const loggedInJamiaNo = await getJamiaNo(conn, req.user.id);

            if (String(scannedJamiaNo) !== String(loggedInJamiaNo)) {
                throw fail("Please scan your own participant card", 403);
            }

            await ensureWallet(conn, loggedInJamiaNo);

            // Serialize Welcome Reward claims for this student.
            const [wallets] = await conn.execute(
                `SELECT *
                 FROM glocal_wallets
                 WHERE jamia_no = ?
                 FOR UPDATE`,
                [loggedInJamiaNo]
            );

            const wallet = wallets[0];
            if (!wallet || wallet.status !== "active") {
                throw fail("Wallet is blocked", 403);
            }

            // Locking read is important here: it sees the latest committed claim
            // after a concurrent request releases the wallet lock.
            const [previous] = await conn.execute(
                `SELECT id
                 FROM glocal_transactions
                 WHERE jamia_no = ?
                   AND type = 'earn'
                   AND activity_id IS NULL
                   AND description = 'Welcome Reward'
                 LIMIT 1
                 FOR UPDATE`,
                [loggedInJamiaNo]
            );

            if (previous.length) {
                throw fail("Welcome reward already claimed", 409);
            }

            const amount = 1
            const before = Number(wallet.balance);
            const after = before + amount;

            if (!Number.isSafeInteger(after)) {
                throw fail("Invalid wallet balance");
            }

            const ref = reference();

            await conn.execute(
                `INSERT INTO glocal_transactions (
                    reference,
                    jamia_no,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    activity_id,
                    description,
                    actor_id
                ) VALUES (?, ?, 'earn', ?, ?, ?, NULL, ?, ?)`,
                [
                    ref,
                    loggedInJamiaNo,
                    amount,
                    before,
                    after,
                    "Welcome Reward",
                    String(req.user.id)
                ]
            );

            await conn.execute(
                `UPDATE glocal_wallets
                 SET balance = ?,
                     total_earned = total_earned + ?
                 WHERE jamia_no = ?`,
                [after, amount, loggedInJamiaNo]
            );

            return {
                reference: ref,
                earned: amount,
                balance: after
            };
        });

        return res.json({
            success: true,
            message: "Welcome reward claimed successfully!",
            data: result
        });

    } catch (err) {
        if (err.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Welcome reward already claimed"
            });
        }

        return errorResponse(res, err, "claimWelcomeReward");
    }
};


// ==========================================
// 4. STUDENT TRANSACTION HISTORY
// GET /api/glocal/transactions
// ==========================================

exports.getTransactions = async (req, res) => {
    try {
        const jamiaNo = await getJamiaNo(
            db,
            req.user.id
        );

        const { limit, offset } = pagination(req.query);

        const [rows] = await db.query(
            `
            SELECT
                t.id,
                t.reference,
                t.type,
                t.amount,
                t.balance_before AS balanceBefore,
                t.balance_after AS balanceAfter,
                t.activity_id AS activityId,
                t.description,
                a.name AS merchantName,
                t.created_at AS createdAt

            FROM glocal_transactions t

            LEFT JOIN admins a
                ON a.id = t.merchant_id

            WHERE t.jamia_no = ?

            ORDER BY t.id DESC

            LIMIT ? OFFSET ?
            `,
            [
                jamiaNo,
                limit,
                offset
            ]
        );

        return res.json({
            success: true,
            data: rows.map((r) => ({
                ...r,
                amount: Number(r.amount),
                balanceBefore: Number(r.balanceBefore),
                balanceAfter: Number(r.balanceAfter)
            }))
        });

    } catch (err) {
        return errorResponse(res, err, "getTransactions");
    }
};


// ==========================================
// 5. MERCHANT PREVIEW STUDENT QR
// POST /api/glocal/merchant/preview
// ==========================================

exports.merchantPreview = async (req, res) => {
    try {
        const jamiaNo = typeof req.body?.jamiaNo === "string"
            ? req.body.jamiaNo.trim()
            : "";

        if (!jamiaNo || jamiaNo.length > 100) {
            throw fail("Invalid Jamia number");
        }

        const [rows] = await db.execute(
            `
            SELECT
                w.jamia_no AS jamiaNo,
                w.balance,
                s.name

            FROM glocal_wallets w

            INNER JOIN students s
                ON s.jamiaNo = w.jamia_no

            WHERE w.jamia_no = ?
                AND w.status = 'active'

            LIMIT 1
            `,
            [jamiaNo]
        );

        if (!rows.length) {
            throw fail("No active Glocal wallet found for this Jamia number");
        }

        return res.json({
            success: true,
            data: {
                jamiaNo: rows[0].jamiaNo,
                name: rows[0].name,
                balance: Number(rows[0].balance),
                merchantName: req.admin.name
            }
        });

    } catch (err) {
        return errorResponse(
            res,
            err,
            "merchantPreview"
        );
    }
};


// ==========================================
// 6. MERCHANT REDEEM COINS
// POST /api/glocal/merchant/redeem
// ==========================================

exports.merchantRedeem = async (req, res) => {
    try {
        const {
            jamiaNo: rawJamiaNo,
            amount,
            purpose: rawPurpose,
            idempotencyKey
        } = req.body || {};
        const jamiaNo = typeof rawJamiaNo === "string"
            ? rawJamiaNo.trim()
            : "";
        const purpose = typeof rawPurpose === "string"
            ? rawPurpose.trim()
            : "";

        if (
            !jamiaNo ||
            jamiaNo.length > 100 ||
            !validPositive(amount) ||
            !purpose ||
            purpose.length > 180 ||
            typeof idempotencyKey !== "string" ||
            idempotencyKey.length < 8 ||
            idempotencyKey.length > 100
        ) {
            throw fail("Invalid redemption details");
        }

        // Admin middleware sets req.admin, not req.user.
        const merchantId = String(req.admin.id);

        const result = await runTransaction(async (conn) => {

            // Check previous request first.
            const [existing] = await conn.execute(
                `
                SELECT
                    reference,
                    amount,
                    balance_after,
                    merchant_id,
                    redeemed_student,
                    description

                FROM glocal_transactions

                WHERE idempotency_key = ?
                    AND type = 'redeem'

                LIMIT 1
                `,
                [idempotencyKey]
            );

            if (existing.length) {
                const previous = existing[0];

                const sameRequest =
                    Number(previous.amount) === -amount &&
                    String(previous.merchant_id) === merchantId &&
                    String(previous.redeemed_student) === jamiaNo &&
                    String(previous.description) === purpose;

                if (!sameRequest) {
                    throw fail(
                        "Idempotency key already used for another redemption",
                        409
                    );
                }

                return {
                    alreadyProcessed: true,
                    reference: previous.reference,
                    student: previous.redeemed_student,
                    redeemed: amount,
                    balance: Number(previous.balance_after)
                };
            }

            // Lock wallet
            const [wallets] = await conn.execute(
                `
                SELECT *

                FROM glocal_wallets

                WHERE jamia_no = ?
                    AND status = 'active'

                FOR UPDATE
                `,
                [jamiaNo]
            );

            if (!wallets.length) {
                throw fail("No active Glocal wallet found for this Jamia number");
            }

            const wallet = wallets[0];

            const before = Number(wallet.balance);

            if (before < amount) {
                throw fail("Insufficient Glocal Coins");
            }

            const after = before - amount;

            // Deduct the balance while keeping the participant QR reusable.
            const [updated] = await conn.execute(
                `
                UPDATE glocal_wallets

                SET balance = balance - ?,
                    total_redeemed = total_redeemed + ?

                WHERE id = ?
                    AND balance >= ?
                    AND status = 'active'
                `,
                [
                    amount,
                    amount,
                    wallet.id,
                    amount
                ]
            );

            if (updated.affectedRows !== 1) {
                throw fail("Redemption could not be completed");
            }

            const ref = reference();

            // Record transaction
            await conn.execute(
                `
                INSERT INTO glocal_transactions (
                    reference,
                    idempotency_key,
                    jamia_no,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    description,
                    actor_id,
                    merchant_id,
                    redeemed_student
                )

                VALUES (?, ?, ?, 'redeem', ?, ?, ?, ?, ?, ?, ?)
                `,
                [
                    ref,
                    idempotencyKey,
                    wallet.jamia_no,
                    -amount,
                    before,
                    after,
                    purpose,
                    merchantId,
                    merchantId,
                    wallet.jamia_no
                ]
            );

            return {
                alreadyProcessed: false,
                reference: ref,
                student: wallet.jamia_no,
                redeemed: amount,
                balance: after
            };
        });

        const {
            alreadyProcessed,
            ...data
        } = result;

        return res.json({
            success: true,
            message: alreadyProcessed
                ? "Redemption already processed"
                : "Redemption successful",
            data
        });

    } catch (err) {

        if (err.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Duplicate redemption request; retry with the same idempotency key"
            });
        }

        return errorResponse(
            res,
            err,
            "merchantRedeem"
        );
    }
};


// ==========================================
// 8. ADMIN CREATE ACTIVITY + QR
// POST /api/glocal/admin/activities
// ==========================================

exports.createActivity = async (req, res) => {
    try {
        const {
            title,
            description,
            coins,
            startsAt,
            endsAt,
            venueLatitude,
            venueLongitude,
            eventId,
            requiresRegistration = false
        } = req.body || {};

        if (
            typeof title !== "string" ||
            !title.trim() ||
            !validPositive(coins)
        ) {
            throw fail(
                "Valid title and positive coin amount required"
            );
        }

        if (
            description != null &&
            typeof description !== "string"
        ) {
            throw fail("Invalid description");
        }

        if (
            startsAt != null &&
            (
                typeof startsAt !== "string" ||
                !Number.isFinite(Date.parse(startsAt))
            )
        ) {
            throw fail("Invalid start date");
        }

        if (
            endsAt != null &&
            (
                typeof endsAt !== "string" ||
                !Number.isFinite(Date.parse(endsAt))
            )
        ) {
            throw fail("Invalid end date");
        }

        if (
            startsAt &&
            endsAt &&
            Date.parse(startsAt) >= Date.parse(endsAt)
        ) {
            throw fail("End time must be after start time");
        }

        const hasVenueLatitude = venueLatitude !== undefined && venueLatitude !== null && venueLatitude !== "";
        const hasVenueLongitude = venueLongitude !== undefined && venueLongitude !== null && venueLongitude !== "";
        if (hasVenueLatitude !== hasVenueLongitude) {
            throw fail("Both venue coordinates are required");
        }
        if (hasVenueLatitude && !validCoordinate(Number(venueLatitude), Number(venueLongitude))) {
            throw fail("Invalid venue coordinates");
        }

        const normalizedEventId = eventId == null || eventId === ""
            ? null
            : Number(eventId);
        const registrationRequired =
            requiresRegistration === true ||
            requiresRegistration === 1 ||
            requiresRegistration === "1" ||
            requiresRegistration === "true";

        if (normalizedEventId !== null && !validPositive(normalizedEventId)) {
            throw fail("Invalid linked event ID");
        }

        if (registrationRequired && normalizedEventId === null) {
            throw fail("Select an event when registration is required");
        }

        if (normalizedEventId !== null) {
            const [linkedEvents] = await db.execute(
                `SELECT id FROM events WHERE id = ? LIMIT 1`,
                [normalizedEventId]
            );
            if (!linkedEvents.length) {
                throw fail("Linked event not found", 404);
            }
        }

        const qrToken = token();

        const [result] = await db.execute(
            `
    INSERT INTO glocal_activities (
        event_id,
        title,
        description,
        coins,
        qr_token_hash,
        starts_at,
        ends_at,
        venue_latitude,
        venue_longitude,
        status,
        created_by,
        requires_registration
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `,
            [
                normalizedEventId,
                title.trim(),
                description?.trim() || null,
                coins,
                hash(qrToken),
                startsAt || null,
                endsAt || null,
                hasVenueLatitude ? Number(venueLatitude) : null,
                hasVenueLongitude ? Number(venueLongitude) : null,
                String(req.admin.id),
                registrationRequired ? 1 : 0
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Activity created",

            data: {
                id: result.insertId,
                eventId: normalizedEventId,
                requiresRegistration: registrationRequired,
                title: title.trim(),
                coins,
                venueLatitude: hasVenueLatitude ? Number(venueLatitude) : null,
                venueLongitude: hasVenueLongitude ? Number(venueLongitude) : null,
                qrToken
            }
        });

    } catch (err) {
        return errorResponse(
            res,
            err,
            "createActivity"
        );
    }
};

// Admins may capture the venue point during creation or add/update it later.
exports.setActivityVenueLocation = async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { latitude, longitude } = req.body || {};
        const clearLocation = latitude === null && longitude === null;
        const hasBothCoordinates = latitude !== undefined && latitude !== null && longitude !== undefined && longitude !== null;

        if (!validPositive(id)) throw fail("Invalid activity ID");
        if (!clearLocation && !hasBothCoordinates) throw fail("Both venue coordinates are required");
        if (!clearLocation && !validCoordinate(Number(latitude), Number(longitude))) {
            throw fail("Enter valid venue coordinates");
        }

        const [result] = await db.execute(
            `UPDATE glocal_activities
             SET venue_latitude = ?, venue_longitude = ?
             WHERE id = ?`,
            [clearLocation ? null : Number(latitude), clearLocation ? null : Number(longitude), id]
        );

        if (result.affectedRows !== 1) {
            const [activities] = await db.execute(
                "SELECT id FROM glocal_activities WHERE id = ? LIMIT 1",
                [id]
            );
            if (!activities.length) throw fail("Activity not found", 404);
        }

        return res.json({
            success: true,
            message: clearLocation ? "Venue location cleared" : "Venue location saved",
            data: {
                activityId: id,
                venueLatitude: clearLocation ? null : Number(latitude),
                venueLongitude: clearLocation ? null : Number(longitude),
            },
        });
    } catch (err) {
        return errorResponse(res, err, "setActivityVenueLocation");
    }
};


// ==========================================
// 9. ADMIN REGENERATE ACTIVITY QR
// POST /api/glocal/admin/activities/:id/regenerate-qr
// ==========================================

exports.regenerateActivityQR = async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!validPositive(id)) {
            throw fail("Invalid activity ID");
        }

        const qrToken = token();

        const [result] = await db.execute(
            `
            UPDATE glocal_activities

            SET qr_token_hash = ?

            WHERE id = ?
            `,
            [
                hash(qrToken),
                id
            ]
        );

        if (result.affectedRows !== 1) {
            throw fail("Activity not found", 404);
        }

        return res.json({
            success: true,
            message: "Activity QR regenerated",

            data: {
                activityId: id,
                qrToken
            }
        });

    } catch (err) {
        return errorResponse(
            res,
            err,
            "regenerateActivityQR"
        );
    }
};


// ==========================================
// 10. ADMIN ADJUST STUDENT WALLET
// POST /api/glocal/admin/adjust
// ==========================================

exports.adjustWallet = async (req, res, allowedRoles = ["superadmin"], options = {}) => {
    try {
        if (!hasAdminRole(req, allowedRoles)) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to adjust student wallets",
            });
        }

        const {
            jamiaNo,
            amount,
            reason
        } = req.body || {};

        if (
            typeof jamiaNo !== "string" ||
            !jamiaNo.trim() ||
            !Number.isSafeInteger(amount) ||
            amount === 0 ||
            typeof reason !== "string" ||
            !reason.trim()
        ) {
            throw fail(
                "JamiaNo, non-zero integer amount and reason required"
            );
        }

        const result = await runTransaction(async (conn) => {

            // Verify student
            const [students] = await conn.execute(
                `
                SELECT id, jamiaNo
                FROM students
                WHERE jamiaNo = ?
                LIMIT 1
                `,
                [jamiaNo.trim()]
            );

            if (!students.length) {
                throw fail("Student not found", 404);
            }

            const studentJamiaNo = students[0].jamiaNo;
            const studentId = students[0].id;

            await ensureWallet(conn, studentJamiaNo);

            // Lock wallet
            const [wallets] = await conn.execute(
                `
                SELECT *
                FROM glocal_wallets
                WHERE jamia_no = ?
                FOR UPDATE
                `,
                [studentJamiaNo]
            );

            const wallet = wallets[0];

            if (!wallet || wallet.status !== "active") {
                throw fail("Wallet is blocked", 403);
            }

            if (options.rejectDuplicateReason) {
                const [existingAwards] = await conn.execute(
                    `SELECT id
                     FROM glocal_transactions
                     WHERE jamia_no = ? AND type = 'adjustment' AND description = ?
                     LIMIT 1
                     FOR UPDATE`,
                    [studentJamiaNo, options.rejectDuplicateReason]
                );
                if (existingAwards.length) {
                    throw fail("This student has already received this place award for this competition", 409);
                }
            }

            const before = Number(wallet.balance);
            const after = before + amount;

            if (
                !Number.isSafeInteger(after) ||
                after < 0
            ) {
                throw fail("Adjustment exceeds wallet balance");
            }

            // Update wallet
            await conn.execute(
                `
                UPDATE glocal_wallets

                SET balance = ?,
                    total_earned = total_earned + ?,
                    total_redeemed = total_redeemed + ?

                WHERE jamia_no = ?
                `,
                [
                    after,
                    Math.max(amount, 0),
                    Math.max(-amount, 0),
                    studentJamiaNo
                ]
            );

            const ref = reference();

            // Record adjustment
            await conn.execute(
                `
                INSERT INTO glocal_transactions (
                    reference,
                    jamia_no,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    description,
                    actor_id
                )

                VALUES (?, ?, 'adjustment', ?, ?, ?, ?, ?)
                `,
                [
                    ref,
                    studentJamiaNo,
                    amount,
                    before,
                    after,
                    reason.trim(),
                    String(req.admin.id)
                ]
            );

            if (options.notification) {
                await conn.execute(
                    `INSERT INTO notifications (user_id, type, title, body, data)
                     VALUES (?, ?, ?, ?, ?)`,
                    [
                        studentId,
                        options.notification.type,
                        options.notification.title,
                        options.notification.body,
                        JSON.stringify(options.notification.data || {}),
                    ]
                );
            }

            return {
                reference: ref,
                jamiaNo: studentJamiaNo,
                adjustment: amount,
                balance: after,
                studentId,
            };
        });

        let pushAccepted = 0;
        let pushDevices = 0;
        if (options.notification) {
            try {
                const [devices] = await db.execute(
                    `SELECT DISTINCT push_token
                     FROM device_push_tokens
                     WHERE user_id = ? AND is_active = TRUE`,
                    [result.studentId]
                );
                const tokens = [...new Set(devices.map((device) => device.push_token))];
                pushDevices = tokens.length;
                if (tokens.length) {
                    const pushResult = await sendPushNotifications(
                        tokens,
                        options.notification.title,
                        options.notification.body,
                        options.notification.data || {}
                    );
                    pushAccepted = pushResult.tickets.filter((ticket) => ticket.status === "ok").length;
                }
            } catch (notificationError) {
                console.error("Award push notification failed:", notificationError);
            }
        }

        if (options.returnResult) {
            return { ...result, pushAccepted, pushDevices };
        }

        const { studentId: _studentId, ...publicResult } = result;

        return res.json({
            success: true,
            message: "Wallet adjusted successfully",
            data: publicResult
        });

    } catch (err) {
        if (options.returnResult) throw err;
        return errorResponse(
            res,
            err,
            "adjustWallet"
        );
    }
};

// ==========================================
// COMPETITION WINNER AWARDS
// ==========================================

exports.searchAwardStudents = async (req, res) => {
    try {
        if (!hasAdminRole(req, ["glocaladmin", "superadmin"])) {
            return res.status(403).json({ success: false, message: "You do not have permission to award students" });
        }

        const search = String(req.query.search || "").trim();
        if (search.length < 2) {
            return res.status(400).json({ success: false, message: "Enter at least two characters to search" });
        }

        const like = `%${search}%`;
        const [students] = await db.execute(
            `SELECT jamiaNo, name
             FROM students
             WHERE jamiaNo LIKE ? OR name LIKE ?
             ORDER BY name ASC
             LIMIT 50`,
            [like, like]
        );

        return res.json({ success: true, data: students });
    } catch (err) {
        console.error("searchAwardStudents:", err);
        return res.status(500).json({ success: false, message: "Unable to search students" });
    }
};

exports.awardCompetitionWinner = async (req, res) => {
    try {
        if (!hasAdminRole(req, ["glocaladmin", "superadmin"])) {
            return res.status(403).json({ success: false, message: "You do not have permission to award students" });
        }

        const jamiaNo = typeof req.body?.jamiaNo === "string" ? req.body.jamiaNo.trim() : "";
        const competition = typeof req.body?.competition === "string" ? req.body.competition.trim() : "";
        const place = typeof req.body?.place === "string" ? req.body.place.toLowerCase() : "";
        const pointsByPlace = { first: 80, second: 50, third: 30 };
        const amount = pointsByPlace[place];

        if (!jamiaNo || !amount || !competition || competition.length > 120) {
            return res.status(400).json({
                success: false,
                message: "Student, competition name (up to 120 characters), and a first, second, or third place are required",
            });
        }

        const placeLabel = place.charAt(0).toUpperCase() + place.slice(1);
        const reason = `Rendezvous award: ${competition} — ${placeLabel} place`;
        req.body = { jamiaNo, amount, reason };
        const notification = {
            type: "points",
            title: "Glocal Points Awarded",
            body: `Congratulations! You earned ${amount} Glocal Points for placing ${placeLabel.toLowerCase()} in ${competition}.`,
            data: {
                type: "points",
                route: "/glocal",
                amount,
                place,
                competition,
            },
        };
        const awardResult = await exports.adjustWallet(
            req,
            res,
            ["glocaladmin", "superadmin"],
            { notification, returnResult: true, rejectDuplicateReason: reason }
        );
        const { studentId: _studentId, ...publicResult } = awardResult;
        return res.json({
            success: true,
            message: "Award points and notification created",
            data: publicResult,
        });
    } catch (err) {
        return errorResponse(res, err, "awardCompetitionWinner");
    }
};

exports.reconcileWebhookIndividualResults = async (conn, programData, previousData) => {
    const programId = Number(programData?.id);
    if (!Number.isSafeInteger(programId) || programId < 1 || !Array.isArray(programData?.result)) {
        return { awarded: 0, corrected: 0, skippedParticipants: 0, skipped: true };
    }

    const [programRows] = await conn.execute(
        `SELECT id, name, isGroup FROM programs WHERE id = ? LIMIT 1`,
        [programId]
    );

    if (!programRows.length || Number(programRows[0].isGroup) !== 0) {
        return { awarded: 0, corrected: 0, skippedParticipants: 0, skipped: true };
    }

    const pointsByRank = new Map([[1, 80], [2, 50], [3, 30]]);
    const placeByRank = new Map([[1, "1st"], [2, "2nd"], [3, "3rd"]]);
    const totalsFor = (rows) => {
        const totals = new Map();
        for (const row of Array.isArray(rows) ? rows : []) {
            const rank = Number(row?.rank);
            const jamiaNo = typeof row?.jamiaNo === "string" ? row.jamiaNo.trim() : "";
            const points = pointsByRank.get(rank);
            if (!points || !jamiaNo || jamiaNo.length > 100) continue;

            const previous = totals.get(jamiaNo);
            if (!previous || points > previous.points) {
                totals.set(jamiaNo, { points, rank });
            }
        }
        return totals;
    };

    const previousTotals = totalsFor(previousData?.result);
    const currentTotals = totalsFor(programData.result);
    const jamiaNos = new Set([...previousTotals.keys(), ...currentTotals.keys()]);

    let awarded = 0;
    let corrected = 0;
    let skippedParticipants = 0;
    const programName = String(programRows[0].name || programData.name || `Program ${programId}`);

    for (const jamiaNo of jamiaNos) {
        const previous = previousTotals.get(jamiaNo);
        const current = currentTotals.get(jamiaNo);
        const delta = (current?.points ?? 0) - (previous?.points ?? 0);
        if (delta === 0) continue;

        const [students] = await conn.execute(
            `SELECT id, jamiaNo FROM students WHERE jamiaNo = ? LIMIT 1`,
            [jamiaNo]
        );
        if (!students.length) {
            skippedParticipants += 1;
            continue;
        }

        const studentJamiaNo = students[0].jamiaNo;
        await ensureWallet(conn, studentJamiaNo);

        const [wallets] = await conn.execute(
            `SELECT * FROM glocal_wallets WHERE jamia_no = ? FOR UPDATE`,
            [studentJamiaNo]
        );
        const wallet = wallets[0];
        if (!wallet || wallet.status !== "active") {
            skippedParticipants += 1;
            continue;
        }

        const before = Number(wallet.balance);
        // Keep balances non-negative if the previous award has already been spent.
        const adjustment = delta < 0 ? -Math.min(before, Math.abs(delta)) : delta;
        if (adjustment === 0) {
            skippedParticipants += 1;
            continue;
        }

        const after = before + adjustment;
        if (!Number.isSafeInteger(after) || after < 0) {
            throw fail("Program result correction exceeds the wallet balance limit");
        }

        const [updated] = await conn.execute(
            `UPDATE glocal_wallets
             SET balance = ?,
                 total_earned = total_earned + ?,
                 total_redeemed = total_redeemed + ?
             WHERE jamia_no = ? AND status = 'active'`,
            [
                after,
                Math.max(adjustment, 0),
                Math.max(-adjustment, 0),
                studentJamiaNo
            ]
        );
        if (updated.affectedRows !== 1) {
            throw fail("Unable to apply program result points");
        }

        const detail = current
            ? `result updated to ${placeByRank.get(current.rank)} place`
            : `${placeByRank.get(previous.rank)} place award removed after result update`;
        const shortfall = adjustment !== delta ? " (limited to available balance)" : "";
        const entryType = adjustment > 0 ? "award" : "correction";
        const description = `Program result ${entryType} [${programId}] — ${detail}: ${programName}${shortfall}`.slice(0, 240);

        await conn.execute(
            `INSERT INTO glocal_transactions (
                reference, jamia_no, type, amount, balance_before,
                balance_after, description, actor_id
            ) VALUES (?, ?, 'adjustment', ?, ?, ?, ?, ?)`,
            [
                reference(),
                studentJamiaNo,
                adjustment,
                before,
                after,
                description,
                "webhook:eventpro-home"
            ]
        );

        if (adjustment > 0) awarded += 1;
        else corrected += 1;
    }

    return { awarded, corrected, skippedParticipants, skipped: false };
};


// ==========================================
// 11. ADMIN TRANSACTION HISTORY
// GET /api/glocal/admin/transactions
// ==========================================

exports.adminTransactions = async (req, res) => {
    try {
        const { limit, offset } = pagination(
            req.query,
            200,
            200
        );

        const [rows] = await db.query(
            `
            SELECT
                t.id,
                t.reference,
                t.jamia_no AS jamiaNo,
                s.name,
                t.type,
                t.amount,
                t.balance_before AS balanceBefore,
                t.balance_after AS balanceAfter,
                t.activity_id AS activityId,
                t.description,
                t.actor_id AS actorId,
                t.merchant_id AS merchantId,
                a.name AS merchantName,
                t.created_at AS createdAt

            FROM glocal_transactions t

            LEFT JOIN students s
                ON s.jamiaNo = t.jamia_no

            LEFT JOIN admins a
                ON a.id = t.merchant_id

            ORDER BY t.id DESC

            LIMIT ? OFFSET ?
            `,
            [
                limit,
                offset
            ]
        );

        return res.json({
            success: true,

            data: rows.map((r) => ({
                ...r,
                amount: Number(r.amount),
                balanceBefore: Number(r.balanceBefore),
                balanceAfter: Number(r.balanceAfter)
            }))
        });

    } catch (err) {
        return errorResponse(
            res,
            err,
            "adminTransactions"
        );
    }
};


// ==========================================
// 12. ADMIN LIST ACTIVITIES
// GET /api/glocal/admin/activities
// ==========================================

exports.adminActivities = async (req, res) => {
    try {
        const [rows] = await db.execute(
            `
            SELECT
                a.id,
                a.event_id AS eventId,
                a.requires_registration AS requiresRegistration,
                a.title,
                a.description,
                a.coins,
                a.starts_at AS startsAt,
                a.ends_at AS endsAt,
                a.venue_latitude AS venueLatitude,
                a.venue_longitude AS venueLongitude,
                a.status,
                a.created_at AS createdAt,

                COUNT(t.id) AS claims,

                COALESCE(
                    SUM(t.amount),
                    0
                ) AS coinsDistributed

            FROM glocal_activities a

            LEFT JOIN glocal_transactions t
                ON t.activity_id = a.id
                AND t.type = 'earn'

            GROUP BY a.id

            ORDER BY a.id DESC
            `
        );

        return res.json({
            success: true,

            data: rows.map((r) => ({
                ...r,
                coins: Number(r.coins),
                eventId: r.eventId == null ? null : Number(r.eventId),
                venueLatitude: r.venueLatitude == null ? null : Number(r.venueLatitude),
                venueLongitude: r.venueLongitude == null ? null : Number(r.venueLongitude),
                requiresRegistration: Boolean(r.requiresRegistration),
                claims: Number(r.claims),
                coinsDistributed: Number(r.coinsDistributed)
            }))
        });

    } catch (err) {
        return errorResponse(
            res,
            err,
            "adminActivities"
        );
    }

};



/**
 * ADMIN: SEARCH STUDENT WALLETS
 * GET /api/glocal/admin/wallets?search=...
 */
exports.adminWallets = async (req, res) => {
    try {
        const search = String(req.query.search || "").trim();

        const limitValue = Number(req.query.limit);
        const limit =
            Number.isSafeInteger(limitValue) && limitValue > 0
                ? Math.min(limitValue, 100)
                : 50;

        if (!search) {
            return res.json({
                success: true,
                data: [],
            });
        }

        const like = `%${search}%`;

        const [rows] = await db.execute(
            `
            SELECT
                w.jamia_no AS jamiaNo,
                s.name,
                w.balance,
                w.total_earned AS totalEarned,
                w.total_redeemed AS totalRedeemed,
                w.status

            FROM glocal_wallets w

            LEFT JOIN students s
                ON s.jamiaNo = w.jamia_no

            WHERE
                w.jamia_no LIKE ?
                OR s.name LIKE ?

            ORDER BY s.name ASC

            LIMIT ?
            `,
            [like, like, limit]
        );

        return res.json({
            success: true,
            data: rows.map((row) => ({
                ...row,
                balance: Number(row.balance),
                totalEarned: Number(row.totalEarned),
                totalRedeemed: Number(row.totalRedeemed),
            })),
        });

    } catch (err) {
        console.error("adminWallets:", err);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch student wallets",
        });
    }
};

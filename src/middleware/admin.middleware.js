const jwt = require("jsonwebtoken");
const db = require("../config/db");

const adminMiddleware = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Admin authentication required",
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = jwt.verify(
            token,
            process.env.ADMIN_JWT_SECRET
        );

        if (decoded.type !== "admin" || !decoded.id) {
            return res.status(403).json({
                success: false,
                message: "Admin access required",
            });
        }

        // Verify that this admin still exists and is active
        const [admins] = await db.execute(
            `SELECT id, name, email, role
             FROM admins
             WHERE id = ? AND is_active = TRUE
             LIMIT 1`,
            [decoded.id]
        );

        if (!admins.length) {
            return res.status(403).json({
                success: false,
                message: "Admin account is inactive",
            });
        }

        req.admin = admins[0];

        next();

    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired admin token",
        });
    }
};


module.exports = adminMiddleware;
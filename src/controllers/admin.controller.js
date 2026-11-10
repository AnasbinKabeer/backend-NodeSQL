const db = require("../config/db");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required",
            });
        }

        const [admins] = await db.execute(
            `SELECT id, name, email, password_hash, role, is_active
             FROM admins
             WHERE email = ?
             LIMIT 1`,
            [email.trim().toLowerCase()]
        );

        if (!admins.length || !admins[0].is_active) {
            return res.status(401).json({
                success: false,
                message: "Invalid credentials",
            });
        }

        const admin = admins[0];

        const validPassword = await bcrypt.compare(
            password,
            admin.password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                success: false,
                message: "Invalid credentials",
            });
        }

        const token = jwt.sign(
            {
                id: admin.id,
                role: admin.role,
                type: "admin",
            },
            process.env.ADMIN_JWT_SECRET,
            {
                expiresIn: process.env.ADMIN_JWT_EXPIRES_IN || "8h",
            }
        );

        return res.json({
            success: true,
            message: "Admin login successful",
            token,
            admin: {
                id: admin.id,
                name: admin.name,
                email: admin.email,
                role: admin.role,
            },
        });

    } catch (error) {
        console.error("Admin login:", error);

        return res.status(500).json({
            success: false,
            message: "Admin login failed",
        });
    }
};
const db = require("../config/db");
const jwt = require("jsonwebtoken");

// GET /api/students
exports.getUsers = async (req, res) => {
    try {
        const [students] = await db.query(
            "SELECT id, jamiaNo, name, category, campus, point FROM students ORDER BY id DESC"
        );

        res.status(200).json({
            success: true,
            status: true,
            data: students,
        });
    } catch (error) {
        console.error("Error fetching students:", error.message);
        res.status(500).json({
            success: false,
            status: false,
            message: "Failed to fetch students",
        });
    }
};

// POST /api/students/verify (For QR Code Scanner Login)
exports.verifyStudent = async (req, res) => {
    try {
        const { jamiaNo } = req.body;

        if (!jamiaNo || typeof jamiaNo !== "string" || !jamiaNo.trim()) {
            return res.status(400).json({
                success: false,
                status: false,
                message: "Jamia No is required for verification",
            });
        }

        const [students] = await db.execute(
            "SELECT s.id, s.jamiaNo, s.name, s.category, s.campus, w.balance AS point FROM students s JOIN glocal_wallets w ON s.jamiaNo = w.jamia_no WHERE s.jamiaNo = ?",
            [jamiaNo.trim()]
        );

        if (students.length === 0) {
            return res.status(404).json({
                success: false,
                status: false,
                message: "Participant Card not found or invalid",
            });
        }


        const student = students[0];

        const token = jwt.sign(
            { id: student.id },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || "30d" }
        );

        res.status(200).json({
            success: true,
            status: true,
            message: "Student verified successfully",
            student,
            programs: [],
            token,
        });
    } catch (error) {
        console.error("Error verifying student:", error.message);
        res.status(500).json({
            success: false,
            status: false,
            message: "Server error during verification",
        });
    }
};

// GET /api/students/:id
exports.getUserById = async (req, res) => {
    try {
        const [students] = await db.execute(
            "SELECT id, jamiaNo, name, category, campus, point FROM students WHERE id = ?",
            [req.params.id]
        );

        if (students.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Student not found",
            });
        }

        res.json({
            success: true,
            data: students[0],
        });
    } catch (error) {
        console.error("Error fetching student:", error.message);
        res.status(500).json({
            success: false,
            message: "Failed to fetch student",
        });
    }
};

// POST /api/students
exports.createUser = async (req, res) => {
    try {
        const { jamiaNo, name, category, campus, point } = req.body;

        if (
            typeof jamiaNo !== "string" ||
            typeof name !== "string" ||
            !jamiaNo.trim() ||
            !name.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Jamia No and Name are required",
            });
        }

        const cleanJamiaNo = jamiaNo.trim();
        const cleanName = name.trim();
        const cleanCategory = category ? category.trim() : null;
        const cleanCampus = campus ? campus.trim() : null;
        const cleanPoint = point !== undefined ? Number(point) : 0;

        const [result] = await db.execute(
            "INSERT INTO students (jamiaNo, name, category, campus, point) VALUES (?, ?, ?, ?, ?)",
            [cleanJamiaNo, cleanName, cleanCategory, cleanCampus, cleanPoint]
        );

        res.status(201).json({
            success: true,
            message: "Student created successfully",
            data: {
                id: result.insertId,
                jamiaNo: cleanJamiaNo,
                name: cleanName,
                category: cleanCategory,
                campus: cleanCampus,
                point: cleanPoint,
            },
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Jamia No already exists",
            });
        }

        console.error("Error creating student:", error.message);
        res.status(500).json({
            success: false,
            message: "Failed to create student",
        });
    }
};

// DELETE /api/students/:id
exports.deleteUser = async (req, res) => {
    try {
        const [result] = await db.execute(
            "DELETE FROM students WHERE id = ?",
            [req.params.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                success: false,
                message: "Student not found",
            });
        }

        res.json({
            success: true,
            message: "Student deleted successfully",
        });
    } catch (error) {
        console.error("Error deleting student:", error.message);
        res.status(500).json({
            success: false,
            message: "Failed to delete student",
        });
    }
};



/// GET /api/users/jamia/:jamiaNo (QR verification)

exports.getStudentByJamiaNo = async (req, res) => {
    try {
        const [students] = await db.execute(
            "SELECT id, jamiaNo, name, category, campus, point FROM students WHERE jamiaNo = ?",
            [req.params.jamiaNo]
        );

        if (students.length === 0) {
            return res.status(404).json({
                success: false,
                status: false,
                message: "Student not found with this Jamia No",
            });
        }

        const student = students[0];

        // Join programlist with master programs table
        const [programs] = await db.execute(
            `SELECT 
                pl.id AS programlist_id,
                pl.code,
                pl.mark,
                pl.mark2,
                pl.mark3,
                pl.status AS registration_status,
                pl.topic,
                p.id AS program_id,
                p.name,
                p.category,
                p.isStage,
                p.isGroup,
                p.limit,
                p.members,
                p.status AS program_status,
                p.order
             FROM programlist pl
             INNER JOIN programs p ON pl.program = p.id
             WHERE pl.student = ?
             ORDER BY p.order ASC`,
            [student.id]
        );

        res.status(200).json({
            success: true,
            status: true,
            student: student,
            programs: programs,
        });
    } catch (error) {
        console.error("Error fetching student by Jamia No:", error.message);
        res.status(500).json({
            success: false,
            status: false,
            message: "Failed to verify student",
        });
    }
};
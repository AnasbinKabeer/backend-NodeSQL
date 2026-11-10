const db = require("../config/db");

// GET /api/admin/notifications/options
exports.getAudienceOptions = async (req, res) => {
    try {
        const [
            [campuses],
            [categories],
            [programs],
        ] = await Promise.all([
            db.execute(
                `SELECT DISTINCT campus AS value
                 FROM students
                 WHERE campus IS NOT NULL AND TRIM(campus) != ''
                 ORDER BY campus`
            ),

            db.execute(
                `SELECT DISTINCT category AS value
                 FROM students
                 WHERE category IS NOT NULL AND TRIM(category) != ''
                 ORDER BY category`
            ),

            db.execute(
                `SELECT id, name
                 FROM programs
                 ORDER BY \`order\` ASC`
            ),
        ]);

        return res.json({
            success: true,
            data: {
                campuses: campuses.map(row => row.value),
                categories: categories.map(row => row.value),
                programs,
            },
        });
    } catch (error) {
        console.error("Audience options:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to load audience options",
        });
    }
};


// GET /api/admin/notifications/participants?q=search
exports.searchParticipants = async (req, res) => {
    try {
        const q = String(req.query.q || "").trim();

        if (q.length < 2) {
            return res.json({
                success: true,
                data: [],
            });
        }

        const search = `%${q}%`;

        const [students] = await db.execute(
            `SELECT id, jamiaNo, name, campus, category
             FROM students
             WHERE name LIKE ? OR jamiaNo LIKE ?
             ORDER BY name ASC
             LIMIT 20`,
            [search, search]
        );

        return res.json({
            success: true,
            data: students,
        });
    } catch (error) {
        console.error("Search participants:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to search participants",
        });
    }
};


// POST /api/admin/notifications/preview
exports.previewAudience = async (req, res) => {
    try {
        const { audienceType, audienceValue } = req.body;

        let sql;
        let params = [];

        switch (audienceType) {
            case "everyone":
                sql = "SELECT COUNT(*) AS total FROM students";
                break;

            case "campus":
                if (!audienceValue) break;
                sql = `SELECT COUNT(*) AS total
                       FROM students WHERE campus = ?`;
                params = [audienceValue];
                break;

            case "category":
                if (!audienceValue) break;
                sql = `SELECT COUNT(*) AS total
                       FROM students WHERE category = ?`;
                params = [audienceValue];
                break;

            case "program":
                if (!audienceValue) break;
                sql = `SELECT COUNT(DISTINCT student) AS total
                       FROM programlist WHERE program = ?`;
                params = [audienceValue];
                break;

            case "individual":
                if (!audienceValue) break;
                sql = `SELECT COUNT(*) AS total
                       FROM students WHERE id = ?`;
                params = [audienceValue];
                break;

            default:
                return res.status(400).json({
                    success: false,
                    message: "Invalid audience type",
                });
        }

        if (!sql) {
            return res.status(400).json({
                success: false,
                message: "Audience value is required",
            });
        }

        const [[result]] = await db.execute(sql, params);

        return res.json({
            success: true,
            data: {
                recipientCount: result.total,
            },
        });
    } catch (error) {
        console.error("Audience preview:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to preview audience",
        });
    }
};
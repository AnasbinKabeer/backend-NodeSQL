const db = require("../config/db");

// GET /api/programs/

exports.getPrograms = async (req, res) => {
    try {
        const [programs] = await db.query(
            "SELECT id,  name, category FROM programs ORDER BY id DESC"
        );

        res.status(200).json({
            success: true,
            status: true,
            data: programs,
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



// GET /api/programs/:id
exports.getProgramsById = async (req, res) => {
    try {
        const [programs] = await db.execute(
            "SELECT id, name, category FROM programs WHERE id = ?", // Fixed: use ? placeholder
            [req.params.id]                                      // Fixed: bound to req.params.id
        );

        if (programs.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Program not found",
            });
        }

        res.json({
            success: true,
            data: programs[0], // Fixed: changed students[0] to programs[0]
        });
    } catch (error) {
        console.error("Error fetching Program:", error.message);
        res.status(500).json({
            success: false,
            message: "Failed to fetch Program",
        });
    }
};


exports.getProgramlistByStudentId = async (req, res) => {
    try {
        const [programlist] = await db.execute(

            `SELECT 
             pl.id, 
             pl.student, 
             pl.campus, 
             pl.status,
             p.name AS program,
             p.category ,       
             s.start_time,       
             s.end_time  ,    
             s.event_date,
             s.stage_id
             FROM programlist pl
            JOIN programs p ON pl.program = p.id
            LEFT JOIN schedule s ON s.program_name = p.id   
            WHERE pl.student = ?`,
            [req.params.id]
        );

        if (programlist.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Programlist for student not found",
            });
        }

        res.json({
            success: true,
            data: programlist,
        });
    } catch (error) {
        console.error("Error fetching Programlist for student:", error.message);
        res.status(500).json({
            success: false,
            message: "Failed to fetch Programlist for student",
        });
    }
};
const express = require("express");
const router = express.Router();

const {
    getPrograms,
    getProgramsById,
    getProgramlistByStudentId

} = require("../controllers/programsController");


router.get("/", getPrograms);

// GET one program by id
router.get("/:id", getProgramsById);

// GET one programlist by id
router.get("/programlist/:id", getProgramlistByStudentId);


module.exports = router;

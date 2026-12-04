require("dotenv").config();

const express = require("express");
const cors = require("cors");
const userRoutes = require("./routes/userRoutes");
const programsRoutes = require("./routes/programsRoutes")
const db = require("./config/db");
const notificationRoutes = require("./routes/notification.routes");
const adminRoutes = require("./routes/admin.routes");
const liveRoutes = require("./routes/live.routes");
const adminLiveRoutes = require("./routes/adminLive.routes");
const glocaRoutes = require("./routes/glocal.routes")
const eventRoutes = require("./routes/event.routes");
const storeRoutes = require("./routes/store.routes");


const adminMiddleware = require("./middleware/admin.middleware");
const app = express();

// Middleware
app.use(cors());
app.use(
    ["/program-result.php", "/team-leaderboard.php"],
    express.raw({ type: () => true, limit: "1mb" })
);
app.use(express.json());
app.use(require("./routes/results.routes"));


// Root endpoint
app.get("/", (req, res) => {
    res.json({
        success: true,
        message: "Node.js Express API is running!",
    });
});


app.use("/api/users", userRoutes);

app.use("/api/programs", programsRoutes);

app.use("/api/notifications", notificationRoutes);

app.use("/api/admin", adminRoutes);

app.use("/api/live", liveRoutes);

app.use("/api/glocal", glocaRoutes)


app.use("/api/events", eventRoutes);
app.use("/api/store", storeRoutes);
app.use("/api/admin/events", require("./routes/adminEvents.routes"));

app.use("/api/schedule", require("./routes/schedule.routes"));

app.use(
    "/api/admin/live",
    // adminMiddleware,
    adminLiveRoutes
);

app.use((error, req, res, next) => {
    if (error?.type === "entity.too.large") {
        return res.status(400).json({ success: false, error: "Request body exceeds 1 MB" });
    }
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
        return res.status(400).json({ success: false, error: "Invalid JSON body" });
    }
    console.error("Request parsing failed:", error?.message || "Unknown error");
    return res.status(500).json({ success: false, error: "Internal server error" });
});

// Start server
const PORT = process.env.PORT || 5000;

async function startServer() {
    try {
        await db.query("SELECT 1");

        console.log("Database connected successfully!");

        app.listen(PORT, '0.0.0.0', () => {
            console.log(`Server running at http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error("Database connection failed:", error.message);
        process.exit(1);
    }
}

startServer();

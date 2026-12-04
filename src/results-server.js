require("dotenv").config();

const express = require("express");
const resultsRoutes = require("./routes/results.routes");

const app = express();
app.disable("x-powered-by");
app.use(express.raw({ type: "application/json", limit: "1mb" }));
app.use(resultsRoutes);

app.use((error, req, res, next) => {
    if (error && error.type === "entity.too.large") {
        return res.set("Cache-Control", "no-store").status(400).json({ success: false, error: "Request body exceeds 1 MB" });
    }
    if (error && error.type === "encoding.unsupported") {
        return res.set("Cache-Control", "no-store").status(400).json({ success: false, error: "Unsupported request encoding" });
    }
    console.error("Results service request failed:", error?.message || "Unknown error");
    return res.set("Cache-Control", "no-store").status(500).json({ success: false, error: "Internal server error" });
});

const port = Number(process.env.RESULTS_PORT || process.env.PORT || 5001);
const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Results service listening on port ${port}`);
});

async function shutdown() {
    server.close();
    await require("./config/resultsDb").end();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

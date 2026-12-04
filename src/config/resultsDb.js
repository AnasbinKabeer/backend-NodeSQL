const mysql = require("mysql2/promise");

const required = ["RESULTS_DB_HOST", "RESULTS_DB_USER", "RESULTS_DB_PASSWORD", "RESULTS_DB_NAME"];
const missing = required.filter((key) => !process.env[key]);

if (missing.length) {
    throw new Error(`Missing results database configuration: ${missing.join(", ")}`);
}

module.exports = mysql.createPool({
    host: process.env.RESULTS_DB_HOST,
    port: Number(process.env.RESULTS_DB_PORT || 3306),
    user: process.env.RESULTS_DB_USER,
    password: process.env.RESULTS_DB_PASSWORD,
    database: process.env.RESULTS_DB_NAME,
    waitForConnections: true,
    connectionLimit: Number(process.env.RESULTS_DB_POOL_SIZE || 10),
    queueLimit: 100,
    charset: "utf8mb4",
});

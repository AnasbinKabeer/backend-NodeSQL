require("dotenv").config();

const db = require("./src/config/db");
const bcrypt = require("bcryptjs");

async function createAdmin() {
    try {
        const name = "admin";
        const email = "admin@rendezvous.in";
        const password = "admin@531488";

        const passwordHash = await bcrypt.hash(password, 12);

        await db.execute(
            `INSERT INTO admins
                (name, email, password_hash, role)
             VALUES (?, ?, ?, 'merchant')`,
            [name, email, passwordHash]
        );

        console.log("Super admin created successfully!");

    } catch (error) {
        console.error("Admin creation failed:", error.message);
    } finally {
        await db.end();
    }
}

createAdmin();
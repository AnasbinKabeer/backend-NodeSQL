const db = require("../config/db");

const fail = (res, status, message) => res.status(status).json({ success: false, message });

function productInput(body) {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const description = typeof body?.description === "string" ? body.description.trim() : "";
    const category = typeof body?.category === "string" ? body.category.trim() : "";
    const emoji = typeof body?.emoji === "string" && body.emoji.trim() ? body.emoji.trim() : "🛍️";
    const tag = typeof body?.tag === "string" ? body.tag.trim() : "";
    const price = Number(body?.price);
    const stock = Number(body?.stock);
    const sortOrder = Number(body?.sortOrder ?? 0);

    if (!name || name.length > 120 || !category || category.length > 80) return null;
    if (description.length > 500 || emoji.length > 32 || tag.length > 40) return null;
    if (!Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(stock) || stock < 0) return null;
    if (!Number.isSafeInteger(sortOrder)) return null;

    return { name, description, category, emoji, tag: tag || null, price, stock, sortOrder, isActive: body?.isActive !== false };
}

function canManage(req, res) {
    const role = String(req.admin?.role || "").toLowerCase().replace(/[^a-z]/g, "");
    if (role === "glocaladmin" || role === "superadmin") return true;
    fail(res, 403, "You do not have permission to manage store products");
    return false;
}

// GET /api/store/details
exports.getStoreDetails = async (_req, res) => {
    try {
        const [[storeRows], [products]] = await Promise.all([
            db.execute(
                `SELECT name, description
                 FROM store_settings
                 WHERE id = 1
                 LIMIT 1`
            ),
            db.execute(
                `SELECT id, name, description, price, category, emoji, tag, stock
                 FROM store_products
                 WHERE is_active = 1 AND stock > 0
                 ORDER BY sort_order ASC, name ASC`
            ),
        ]);

        return res.json({
            success: true,
            data: {
                store: storeRows[0] || { name: "Store", description: "Show your Glocal redemption QR to a merchant to pay for your selected items." },
                products: products.map((product) => ({
                    ...product,
                    id: String(product.id),
                    price: Number(product.price),
                    stock: Number(product.stock),
                })),
            },
        });
    } catch (error) {
        console.error("getStoreDetails:", error);
        return res.status(500).json({ success: false, message: "Unable to load store details" });
    }
};

// GET /api/store/admin/products
exports.getAdminProducts = async (req, res) => {
    if (!canManage(req, res)) return;
    try {
        const [products] = await db.execute(
            `SELECT id, name, description, price, category, emoji, tag, stock,
                    is_active AS isActive, sort_order AS sortOrder
             FROM store_products
             ORDER BY sort_order ASC, name ASC`
        );
        return res.json({ success: true, data: products.map((product) => ({
            ...product,
            id: String(product.id),
            price: Number(product.price),
            stock: Number(product.stock),
            isActive: Boolean(product.isActive),
            sortOrder: Number(product.sortOrder),
        })) });
    } catch (error) {
        console.error("getAdminProducts:", error);
        return fail(res, 500, "Unable to load store products");
    }
};

// POST /api/store/admin/products
exports.createProduct = async (req, res) => {
    if (!canManage(req, res)) return;
    const product = productInput(req.body);
    if (!product) return fail(res, 400, "Enter a name, category, positive whole-number price, and valid stock");
    try {
        const [result] = await db.execute(
            `INSERT INTO store_products
                (name, description, price, category, emoji, tag, stock, is_active, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [product.name, product.description, product.price, product.category, product.emoji, product.tag, product.stock, product.isActive, product.sortOrder]
        );
        return res.status(201).json({ success: true, data: { id: String(result.insertId), ...product } });
    } catch (error) {
        console.error("createProduct:", error);
        return fail(res, 500, "Unable to create store product");
    }
};

// PUT /api/store/admin/products/:id
exports.updateProduct = async (req, res) => {
    if (!canManage(req, res)) return;
    const id = Number(req.params.id);
    const product = productInput(req.body);
    if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, "Invalid product ID");
    if (!product) return fail(res, 400, "Enter a name, category, positive whole-number price, and valid stock");
    try {
        const [result] = await db.execute(
            `UPDATE store_products
             SET name = ?, description = ?, price = ?, category = ?, emoji = ?, tag = ?,
                 stock = ?, is_active = ?, sort_order = ?
             WHERE id = ?`,
            [product.name, product.description, product.price, product.category, product.emoji, product.tag, product.stock, product.isActive, product.sortOrder, id]
        );
        if (!result.affectedRows) return fail(res, 404, "Store product not found");
        return res.json({ success: true, data: { id: String(id), ...product } });
    } catch (error) {
        console.error("updateProduct:", error);
        return fail(res, 500, "Unable to update store product");
    }
};

// DELETE /api/store/admin/products/:id
exports.deleteProduct = async (req, res) => {
    if (!canManage(req, res)) return;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, "Invalid product ID");

    try {
        const [result] = await db.execute("DELETE FROM store_products WHERE id = ?", [id]);
        if (!result.affectedRows) return fail(res, 404, "Store product not found");
        return res.json({ success: true, message: "Store product deleted", data: { id: String(id) } });
    } catch (error) {
        console.error("deleteProduct:", error);
        return fail(res, 500, "Unable to delete store product");
    }
};

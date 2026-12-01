const express = require("express");
const router = express.Router();
const controller = require("../controllers/store.controller");
const adminMiddleware = require("../middleware/admin.middleware");

router.get("/details", controller.getStoreDetails);
router.get("/admin/products", adminMiddleware, controller.getAdminProducts);
router.post("/admin/products", adminMiddleware, controller.createProduct);
router.put("/admin/products/:id", adminMiddleware, controller.updateProduct);
router.delete("/admin/products/:id", adminMiddleware, controller.deleteProduct);

module.exports = router;

CREATE TABLE IF NOT EXISTS store_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_store_settings_singleton CHECK (id = 1)
);

INSERT INTO store_settings (id, name, description)
VALUES (1, 'Festival Café', 'Show your Glocal redemption QR to a merchant to pay for your selected items.')
ON DUPLICATE KEY UPDATE id = id;

CREATE TABLE IF NOT EXISTS store_products (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    price INT UNSIGNED NOT NULL,
    category VARCHAR(80) NOT NULL,
    emoji VARCHAR(32) NOT NULL DEFAULT '🛍️',
    tag VARCHAR(40) NULL,
    stock INT UNSIGNED NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_store_products_active_order (is_active, sort_order)
);

INSERT INTO store_products (name, description, price, category, emoji, tag, stock, sort_order)
SELECT 'Sulaimani Tea', 'Freshly brewed, warm and refreshing', 15, 'Tea & Coffee', '🍵', 'FAVOURITE', 40, 10
WHERE NOT EXISTS (SELECT 1 FROM store_products WHERE name = 'Sulaimani Tea');

INSERT INTO store_products (name, description, price, category, emoji, stock, sort_order)
SELECT 'Milk Tea', 'Classic tea with creamy milk', 20, 'Tea & Coffee', '☕', 35, 20
WHERE NOT EXISTS (SELECT 1 FROM store_products WHERE name = 'Milk Tea');

INSERT INTO store_products (name, description, price, category, emoji, tag, stock, sort_order)
SELECT 'Cappuccino', 'Smooth coffee with frothy milk', 50, 'Tea & Coffee', '☕', 'POPULAR', 20, 30
WHERE NOT EXISTS (SELECT 1 FROM store_products WHERE name = 'Cappuccino');

INSERT INTO store_products (name, description, price, category, emoji, stock, sort_order)
SELECT 'Samosa', 'Crispy pastry with savoury filling', 15, 'Snacks', '🥟', 30, 40
WHERE NOT EXISTS (SELECT 1 FROM store_products WHERE name = 'Samosa');

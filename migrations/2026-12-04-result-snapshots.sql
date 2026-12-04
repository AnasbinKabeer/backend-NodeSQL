CREATE TABLE IF NOT EXISTS result_snapshots (
    source VARCHAR(100) NOT NULL,
    type VARCHAR(40) NOT NULL,
    entity VARCHAR(128) NOT NULL,
    event_id CHAR(36) NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    payload JSON NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (source, type, entity),
    KEY idx_result_snapshots_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS program_result_snapshots (
    source VARCHAR(100) NOT NULL,
    program_id VARCHAR(128) NOT NULL,
    event_id CHAR(36) NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    payload JSON NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (source, program_id),
    KEY idx_program_result_snapshots_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS team_leaderboard_snapshots (
    source VARCHAR(100) NOT NULL,
    category VARCHAR(128) NOT NULL,
    event_id CHAR(36) NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    payload JSON NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (source, category),
    KEY idx_team_leaderboard_snapshots_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

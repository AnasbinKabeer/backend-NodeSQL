-- Optional venue coordinates are captured from an admin device after activity creation.
ALTER TABLE glocal_activities
    ADD COLUMN venue_latitude DECIMAL(10, 7) NULL,
    ADD COLUMN venue_longitude DECIMAL(10, 7) NULL;

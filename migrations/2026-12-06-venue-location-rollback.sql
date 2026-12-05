-- Remove the unused venue coordinates from the prior location-based claim flow.
ALTER TABLE glocal_activities
    DROP COLUMN venue_latitude,
    DROP COLUMN venue_longitude;

-- Every field of the edge events is stored, also those no view uses yet (frameId aside: imageKey names the frame).
-- Nullable: rows stored before this migration have none of them, and the GPS quality fields are optional in the events.
ALTER TABLE detections
    ADD COLUMN corners    DOUBLE PRECISION[],
    ADD COLUMN accuracy_m DOUBLE PRECISION,
    ADD COLUMN fix_age_ms BIGINT,
    -- x, y of the four plate corners in turn, clockwise from the top left.
    ADD CONSTRAINT chk_detections_corners CHECK (cardinality(corners) = 8);

ALTER TABLE device_locations
    ADD COLUMN accuracy_m  DOUBLE PRECISION,
    ADD COLUMN speed_mps   DOUBLE PRECISION,
    ADD COLUMN heading_deg DOUBLE PRECISION;

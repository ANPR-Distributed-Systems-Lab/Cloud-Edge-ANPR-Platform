-- View 2 reads the route inside a circle, as it reads the detections: with this index a small circle reads only the
-- points nearby instead of every point of the account in the time range.
CREATE INDEX idx_device_locations_position ON device_locations USING GIST (position);

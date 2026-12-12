package com.anpr.operations.internal.locations.repository;

import java.time.Instant;
import java.util.UUID;

/**
 * One device location without its ids, as a route returns it. Read by native queries, so plain types: timestamptz
 * comes as Instant and the position as two numbers (WGS 84 degrees). The GPS quality fields are null when the device
 * did not report them or the point was stored before V7.
 */
public interface LocationPoint {
    UUID getLocationId();

    Instant getRecordedAt();

    double getLat();

    double getLon();

    Double getAccuracyM();

    Double getSpeedMps();

    Double getHeadingDeg();
}

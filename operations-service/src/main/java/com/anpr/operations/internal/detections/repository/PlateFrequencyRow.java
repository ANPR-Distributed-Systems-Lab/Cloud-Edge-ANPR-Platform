package com.anpr.operations.internal.detections.repository;

import java.time.Instant;

/**
 * One plate of View 7 as counted by DetectionRepository.findPlateFrequencies. A native query gives times
 * as Instant.
 */
public interface PlateFrequencyRow {
    String getPlate();

    long getEncounters();

    long getDays();

    long getDetections();

    Instant getFirstSeenAt();

    Instant getLastSeenAt();
}

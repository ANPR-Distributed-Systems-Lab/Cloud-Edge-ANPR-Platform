package com.anpr.operations.internal.detections.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/** How often the device met one plate in a time range (View 7, D29); alertId is null when the plate has none. */
public record PlateFrequency(String plate, UUID alertId, long encounters, long days, long detections,
                             OffsetDateTime firstSeenAt, OffsetDateTime lastSeenAt) {
}

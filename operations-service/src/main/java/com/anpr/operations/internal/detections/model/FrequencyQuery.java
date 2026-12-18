package com.anpr.operations.internal.detections.model;

import com.anpr.operations.shared.time.TimeRange;

/** What View 7 ranks (D29): the plates met at least minEncounters times in the period. */
public record FrequencyQuery(TimeRange period, int minEncounters, PlateFrequencyOrder order) {
}

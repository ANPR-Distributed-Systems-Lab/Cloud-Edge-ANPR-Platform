package com.anpr.operations.internal.detections.model;

/** Order of View 7, always the highest or the most recent first; ties are broken by plate. */
public enum PlateFrequencyOrder {
    ENCOUNTERS,
    DAYS,
    LAST_SEEN
}

package com.anpr.operations.internal.detections.model;

/** A point on the photo of a detection, normalized to 0-1: x from the left edge, y from the top edge. */
public record ImagePoint(double x, double y) {
}

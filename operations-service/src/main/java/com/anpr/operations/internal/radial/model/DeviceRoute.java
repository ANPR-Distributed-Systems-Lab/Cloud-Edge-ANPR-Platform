package com.anpr.operations.internal.radial.model;

import java.util.List;
import java.util.UUID;

/** Route of one device inside the circle in the time range, oldest segment first. */
public record DeviceRoute(UUID deviceId, List<RouteSegment> segments, boolean thinned) {
}

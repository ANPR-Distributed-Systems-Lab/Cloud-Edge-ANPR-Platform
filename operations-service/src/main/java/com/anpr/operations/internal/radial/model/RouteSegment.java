package com.anpr.operations.internal.radial.model;

import com.anpr.operations.internal.locations.repository.LocationPoint;

import java.util.List;

/** One pass of a device through the circle, oldest point first: one line on the map. */
public record RouteSegment(List<LocationPoint> points) {
}

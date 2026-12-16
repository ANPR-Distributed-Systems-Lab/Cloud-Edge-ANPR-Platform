package com.anpr.operations.internal.radial;

import com.anpr.operations.internal.detections.DetectionService;
import com.anpr.operations.internal.detections.model.DetectionWithAlert;
import com.anpr.operations.internal.locations.DeviceLocationService;
import com.anpr.operations.internal.locations.repository.DevicePoint;
import com.anpr.operations.internal.locations.repository.LocationPoint;
import com.anpr.operations.internal.radial.model.DeviceRoute;
import com.anpr.operations.internal.radial.model.RadialAnalysis;
import com.anpr.operations.internal.radial.model.RadialQuery;
import com.anpr.operations.internal.radial.model.RouteSegment;
import com.anpr.operations.shared.error.FieldCodes;
import com.anpr.operations.shared.error.FieldViolation;
import com.anpr.operations.shared.error.ValidationException;
import com.anpr.operations.shared.security.CurrentAccount;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/** View 2: who was detected inside a circle in a time range, and where the devices of the account drove meanwhile. */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class RadialAnalysisService {
    /** Contract (D10): at most 5000 detections, the most recent. */
    static final int MAX_DETECTIONS = 5000;
    /** Contract (D10): about 10000 route points per device, plus the first point of each segment. */
    static final int MAX_ROUTE_POINTS = 10_000;
    /** Contract (D10): the time range spans at most 7 days. */
    static final Duration MAX_RANGE = Duration.ofDays(7);
    /**
     * Contract: the route is read from a circle this much wider. At 5 s between points a car at 50 km/h moves
     * about 70 m, so without it a pass through a 25 m circle often has no point inside.
     */
    static final int ROUTE_MARGIN_METERS = 100;
    /**
     * Contract: a longer time between two points inside starts a new segment. Long enough for a short loss of GPS
     * (12 missed points at the default 5 s), short enough to keep two separate passes apart.
     */
    static final Duration SEGMENT_GAP = Duration.ofSeconds(60);

    private final DetectionService detectionService;
    private final DeviceLocationService locationService;
    private final CurrentAccount currentAccount;

    public RadialAnalysis analyze(RadialQuery query) {
        if (query.period().isLongerThan(MAX_RANGE)) {
            throw ValidationException.of(
                    new FieldViolation("to", FieldCodes.RANGE.name(), "The time range may span at most 7 days"));
        }
        UUID accountId = currentAccount.id();

        // One row more than the limit tells whether anything was cut off, without a separate count.
        List<DetectionWithAlert> newestFirst = detectionService.withinRadius(accountId, query.lat(), query.lon(),
                query.radiusMeters(), query.period(), MAX_DETECTIONS + 1);
        boolean truncated = newestFirst.size() > MAX_DETECTIONS;
        List<DetectionWithAlert> detections =
                newestFirst.subList(0, Math.min(newestFirst.size(), MAX_DETECTIONS)).reversed();

        return new RadialAnalysis(query.lat(), query.lon(), query.radiusMeters(), detections, truncated,
                routes(accountId, query));
    }

    /**
     * Routes of every device that recorded positions in the account in the range, not only the paired one: View 2 is
     * history, and the route of a replaced device must stay visible.
     */
    private List<DeviceRoute> routes(UUID accountId, RadialQuery query) {
        Map<UUID, List<DevicePoint>> byDevice = locationService
                .tracks(accountId, query.lat(), query.lon(), query.radiusMeters() + ROUTE_MARGIN_METERS,
                        query.period(), SEGMENT_GAP, MAX_ROUTE_POINTS).stream()
                .collect(Collectors.groupingBy(DevicePoint::getDeviceId, LinkedHashMap::new, Collectors.toList()));
        return byDevice.entrySet().stream().map(e -> route(e.getKey(), e.getValue())).toList();
    }

    /** The query numbers the segments and orders the points, so they only need to be grouped here. */
    private static DeviceRoute route(UUID deviceId, List<DevicePoint> points) {
        List<RouteSegment> segments = points.stream()
                .collect(Collectors.groupingBy(DevicePoint::getSegment, LinkedHashMap::new,
                        Collectors.mapping(LocationPoint.class::cast, Collectors.toList())))
                .values().stream().map(RouteSegment::new).toList();
        return new DeviceRoute(deviceId, segments, points.getFirst().getThinned());
    }
}

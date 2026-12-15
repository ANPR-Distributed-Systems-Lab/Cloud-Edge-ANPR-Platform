package com.anpr.operations.internal.radial;

import com.anpr.operations.internal.detections.DetectionService;
import com.anpr.operations.internal.detections.model.Detection;
import com.anpr.operations.internal.detections.model.DetectionWithAlert;
import com.anpr.operations.internal.locations.DeviceLocationService;
import com.anpr.operations.internal.locations.repository.DevicePoint;
import com.anpr.operations.internal.locations.repository.LocationPoint;
import com.anpr.operations.internal.radial.model.DeviceRoute;
import com.anpr.operations.internal.radial.model.RadialAnalysis;
import com.anpr.operations.internal.radial.model.RadialQuery;
import com.anpr.operations.shared.error.ErrorCodes;
import com.anpr.operations.shared.error.FieldViolation;
import com.anpr.operations.shared.error.ValidationException;
import com.anpr.operations.shared.geo.Wgs84;
import com.anpr.operations.shared.security.CurrentAccount;
import com.anpr.operations.shared.time.TimeRange;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class RadialAnalysisServiceTest {
    private static final UUID ACCOUNT = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID DEVICE = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID REPLACED_DEVICE = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final OffsetDateTime FROM = OffsetDateTime.of(2026, 10, 30, 0, 0, 0, 0, ZoneOffset.UTC);
    private static final int LIMIT = RadialAnalysisService.MAX_DETECTIONS;

    @Mock private DetectionService detectionService;
    @Mock private DeviceLocationService locationService;
    @Mock private CurrentAccount currentAccount;
    @InjectMocks private RadialAnalysisService service;

    @Test
    void aRangeLongerThanSevenDaysIsRejectedBeforeAnyQuery() {
        assertThatThrownBy(() -> service.analyze(query(FROM.plusDays(7).plusSeconds(1))))
                .isInstanceOfSatisfying(ValidationException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCodes.VALIDATION_FAILED);
                    assertThat(e.getViolations()).extracting(FieldViolation::field, FieldViolation::code)
                            .containsExactly(tuple("to", "RANGE"));
                });
        verifyNoInteractions(detectionService, locationService);
    }

    @Test
    void bothQueriesUseTheCallerAccountAndTheRouteIsReadFromAWiderCircle() {
        when(currentAccount.id()).thenReturn(ACCOUNT);
        RadialQuery query = query(FROM.plusDays(7));

        service.analyze(query);

        verify(detectionService).withinRadius(ACCOUNT, query.lat(), query.lon(), query.radiusMeters(),
                query.period(), LIMIT + 1);
        verify(locationService).tracks(ACCOUNT, query.lat(), query.lon(),
                query.radiusMeters() + RadialAnalysisService.ROUTE_MARGIN_METERS, query.period(),
                RadialAnalysisService.SEGMENT_GAP, RadialAnalysisService.MAX_ROUTE_POINTS);
    }

    @Test
    void detectionsAreReturnedOldestFirst() {
        givenDetectionsNewestFirst(3);

        RadialAnalysis analysis = analyze();

        assertThat(analysis.detections()).extracting(d -> d.detection().getDetectedAt())
                .containsExactly(FROM.plusSeconds(1), FROM.plusSeconds(2), FROM.plusSeconds(3));
        assertThat(analysis.truncated()).isFalse();
    }

    @Test
    void exactlyTheLimitOfDetectionsIsNotTruncated() {
        givenDetectionsNewestFirst(LIMIT);

        RadialAnalysis analysis = analyze();

        assertThat(analysis.detections()).hasSize(LIMIT);
        assertThat(analysis.truncated()).isFalse();
    }

    @Test
    void aboveTheLimitTheNewestDetectionsAreKept() {
        givenDetectionsNewestFirst(LIMIT + 1);

        RadialAnalysis analysis = analyze();

        assertThat(analysis.detections()).hasSize(LIMIT);
        assertThat(analysis.detections().getFirst().detection().getDetectedAt()).isEqualTo(FROM.plusSeconds(2));
        assertThat(analysis.detections().getLast().detection().getDetectedAt()).isEqualTo(FROM.plusSeconds(LIMIT + 1));
        assertThat(analysis.truncated()).isTrue();
    }

    @Test
    void everyDeviceGetsItsOwnRouteInTheOrderOfTheQuery() {
        givenRoutePoints(point(REPLACED_DEVICE, 1, 1, false), point(REPLACED_DEVICE, 2, 1, false),
                point(DEVICE, 3, 1, false));

        RadialAnalysis analysis = analyze();

        assertThat(analysis.routes()).extracting(DeviceRoute::deviceId).containsExactly(REPLACED_DEVICE, DEVICE);
        assertThat(analysis.routes().getFirst().segments().getFirst().points()).hasSize(2);
    }

    @Test
    void pointsAreGroupedIntoTheSegmentsNumberedByTheQueryInTheirOrder() {
        givenRoutePoints(point(DEVICE, 1, 1, false), point(DEVICE, 2, 1, false), point(DEVICE, 100, 2, false),
                point(DEVICE, 200, 3, false), point(DEVICE, 201, 3, false));

        RadialAnalysis analysis = analyze();

        assertThat(analysis.routes().getFirst().segments())
                .extracting(segment -> segment.points().stream().map(LocationPoint::getRecordedAt).toList())
                .containsExactly(List.of(at(1), at(2)), List.of(at(100)), List.of(at(200), at(201)));
    }

    @Test
    void eachRouteIsMarkedThinnedOnlyWhenItsOwnPointsWere() {
        givenRoutePoints(point(REPLACED_DEVICE, 1, 1, false), point(DEVICE, 2, 1, true));

        RadialAnalysis analysis = analyze();

        assertThat(analysis.routes()).extracting(DeviceRoute::deviceId, DeviceRoute::thinned)
                .containsExactly(tuple(REPLACED_DEVICE, false), tuple(DEVICE, true));
    }

    private RadialAnalysis analyze() {
        when(currentAccount.id()).thenReturn(ACCOUNT);
        return service.analyze(query(FROM.plusDays(1)));
    }

    private static RadialQuery query(OffsetDateTime to) {
        return new RadialQuery(52.2297, 21.0122, 500, new TimeRange(FROM, to));
    }

    /** As the repository returns them: newest first, detected at FROM + count seconds down to FROM + 1 second. */
    private void givenDetectionsNewestFirst(int count) {
        List<DetectionWithAlert> newestFirst = IntStream.iterate(count, i -> i >= 1, i -> i - 1)
                .mapToObj(i -> new DetectionWithAlert(Detection.create(UUID.randomUUID(), ACCOUNT, DEVICE, "WA12345",
                        FROM.plusSeconds(i), Wgs84.point(52.2297, 21.0122), 0.9, 0.8, "images/x.jpg", List.of(), null,
                        null), null))
                .toList();
        when(detectionService.withinRadius(eq(ACCOUNT), anyDouble(), anyDouble(), anyInt(), any(), anyInt()))
                .thenReturn(newestFirst);
    }

    private void givenRoutePoints(DevicePoint... points) {
        when(locationService.tracks(any(), anyDouble(), anyDouble(), anyInt(), any(), any(), anyInt()))
                .thenReturn(List.of(points));
    }

    private static DevicePoint point(UUID deviceId, int second, long segment, boolean thinned) {
        return new Point(deviceId, at(second), segment, thinned);
    }

    private static Instant at(int second) {
        return FROM.plusSeconds(second).toInstant();
    }

    private record Point(UUID getDeviceId, Instant getRecordedAt, long getSegment, boolean getThinned)
            implements DevicePoint {
        @Override
        public UUID getLocationId() {
            return UUID.nameUUIDFromBytes(getRecordedAt.toString().getBytes());
        }

        @Override
        public double getLat() {
            return 52.2297;
        }

        @Override
        public double getLon() {
            return 21.0122;
        }

        @Override
        public Double getAccuracyM() {
            return null;
        }

        @Override
        public Double getSpeedMps() {
            return null;
        }

        @Override
        public Double getHeadingDeg() {
            return null;
        }
    }
}

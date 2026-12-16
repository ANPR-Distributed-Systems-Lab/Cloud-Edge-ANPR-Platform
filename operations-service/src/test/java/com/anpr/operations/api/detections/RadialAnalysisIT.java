package com.anpr.operations.api.detections;

import com.anpr.operations.TestcontainersConfiguration;
import com.anpr.operations.internal.detections.DetectionService;
import com.anpr.operations.internal.detections.model.ImagePoint;
import com.anpr.operations.internal.detections.DetectionService.NewDetection;
import com.anpr.operations.internal.devices.DevicePairingService;
import com.anpr.operations.internal.locations.DeviceLocationService;
import com.anpr.operations.internal.locations.DeviceLocationService.NewDeviceLocation;
import com.anpr.operations.shared.storage.ImageUrlSigner;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(TestcontainersConfiguration.class)
class RadialAnalysisIT {
    private static final String ACCOUNT_HEADER = "X-Account-Id";
    private static final String RADIAL_ANALYSIS = "/api/v1/detections/radial-analysis";
    private static final OffsetDateTime FROM = OffsetDateTime.of(2026, 10, 30, 9, 0, 0, 0, ZoneOffset.UTC);
    private static final OffsetDateTime TO = FROM.plusHours(1);
    private static final double LAT = 52.2297;
    private static final double LON = 21.0122;
    /** About 100 m north of the centre (one degree of latitude is about 111 km). */
    private static final double LAT_100_M_NORTH = LAT + 0.0009;
    /** About 550 m north of the centre: outside the default 500 m radius, inside its 100 m route margin. */
    private static final double LAT_550_M_NORTH = LAT + 0.00495;
    /** About 700 m north of the centre: outside the margin as well. */
    private static final double LAT_700_M_NORTH = LAT + 0.0063;
    /** About 1 km north of the centre. */
    private static final double LAT_1_KM_NORTH = LAT + 0.009;
    private static final int DETECTION_LIMIT = 5000;
    private static final int ROUTE_LIMIT = 10_000;

    @Autowired private MockMvc mockMvc;
    @Autowired private DevicePairingService pairingService;
    @Autowired private DetectionService detectionService;
    @Autowired private DeviceLocationService locationService;
    // View 2 must sign no photo URL at all: the contract test checks that none is called.
    @MockitoBean private ImageUrlSigner imageUrlSigner;

    @Test
    void returnsOnlyDetectionsInsideTheRadius() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        detectionService.store(device, List.of(
                detection("WA80001", FROM.plusMinutes(1), LAT_100_M_NORTH),
                detection("WA80002", FROM.plusMinutes(2), LAT_1_KM_NORTH),
                // The route margin does not apply to detections.
                detection("WA80003", FROM.plusMinutes(3), LAT_550_M_NORTH)));

        mockMvc.perform(radialAnalysis(account, "radiusMeters", "500"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections[*].plate", contains("WA80001")));
    }

    @Test
    void returnsOnlyDataOfTheCallerAccount() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        UUID otherDevice = pairedDevice(UUID.randomUUID());
        detectionService.store(device, List.of(detection("WA80011", FROM.plusMinutes(1), LAT)));
        detectionService.store(otherDevice, List.of(detection("WA80012", FROM.plusMinutes(1), LAT)));
        locate(device, FROM.plusMinutes(1));
        locate(otherDevice, FROM.plusMinutes(1));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections[*].plate", contains("WA80011")))
                .andExpect(jsonPath("$.tracks[*].deviceId", contains(device.toString())));
    }

    @Test
    void fromIsInclusiveAndToIsExclusive() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        detectionService.store(device, List.of(
                detection("WA80021", FROM.minusSeconds(1), LAT),
                detection("WA80022", FROM, LAT),
                detection("WA80023", TO, LAT)));
        locate(device, FROM.minusSeconds(1), FROM, TO);

        mockMvc.perform(radialAnalysis(account))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections[*].plate", contains("WA80022")))
                .andExpect(jsonPath("$.tracks[0].segments[*].points[*].recordedAt", contains("2026-10-30T09:00:00Z")));
    }

    @Test
    void detectionsComeOldestFirst() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        detectionService.store(device, List.of(
                detection("WA80032", FROM.plusMinutes(2), LAT),
                detection("WA80031", FROM.plusMinutes(1), LAT),
                detection("WA80033", FROM.plusMinutes(3), LAT)));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(jsonPath("$.detections[*].plate", contains("WA80031", "WA80032", "WA80033")));
    }

    @Test
    void theRouteIsClippedToTheRadiusWidenedByTheMargin() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        locationService.store(device, List.of(
                location(FROM.plusSeconds(10), LAT),
                location(FROM.plusSeconds(20), LAT_550_M_NORTH),
                location(FROM.plusSeconds(30), LAT_700_M_NORTH),
                location(FROM.plusSeconds(40), LAT_1_KM_NORTH)));

        mockMvc.perform(radialAnalysis(account, "radiusMeters", "500"))
                .andExpect(jsonPath("$.tracks[0].segments[*].points[*].position.lat", contains(LAT, LAT_550_M_NORTH)));
    }

    @Test
    void anAccountThatWasNotInTheCircleGetsNoRoute() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        locationService.store(device, List.of(location(FROM.plusSeconds(10), LAT_1_KM_NORTH)));

        mockMvc.perform(radialAnalysis(account, "radiusMeters", "500"))
                .andExpect(jsonPath("$.tracks", empty()));
    }

    @Test
    void belowTheLimitTheRouteHasEveryPoint() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        locate(device, FROM.plusSeconds(1), FROM.plusSeconds(2), FROM.plusSeconds(3));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(jsonPath("$.tracks[0].segments.length()").value(1))
                .andExpect(jsonPath("$.tracks[0].segments[0].points[*].recordedAt",
                        contains("2026-10-30T09:00:01Z", "2026-10-30T09:00:02Z", "2026-10-30T09:00:03Z")))
                .andExpect(jsonPath("$.tracks[0].thinned").value(false));
    }

    /** Exactly 60 s keeps the line, one second more starts a new one. */
    @Test
    void aGapLongerThanAMinuteStartsANewSegment() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        locate(device, FROM, FROM.plusSeconds(60), FROM.plusSeconds(121));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(jsonPath("$.tracks[0].segments[0].points[*].recordedAt",
                        contains("2026-10-30T09:00:00Z", "2026-10-30T09:01:00Z")))
                .andExpect(jsonPath("$.tracks[0].segments[1].points[*].recordedAt",
                        contains("2026-10-30T09:02:01Z")));
    }

    /** The device drives away and comes back after 90 s; outside it kept recording every 30 s. */
    @Test
    void leavingTheCircleStartsANewSegment() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        locationService.store(device, List.of(
                location(FROM, LAT),
                location(FROM.plusSeconds(30), LAT_1_KM_NORTH),
                location(FROM.plusSeconds(60), LAT_1_KM_NORTH),
                location(FROM.plusSeconds(90), LAT)));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(jsonPath("$.tracks[0].segments.length()").value(2));
    }

    @Test
    void aReplacedDeviceKeepsItsOwnRoute() throws Exception {
        UUID account = UUID.randomUUID();
        UUID replaced = pairedDevice(account);
        locate(replaced, FROM.plusMinutes(1));
        UUID current = replace(replaced, account);
        locate(current, FROM.plusMinutes(2));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(jsonPath("$.tracks.length()").value(2))
                .andExpect(jsonPath("$.tracks[*].segments[0].points[0].recordedAt",
                        containsInAnyOrder("2026-10-30T09:01:00Z", "2026-10-30T09:02:00Z")));
    }

    @Test
    void anAccountWithNoDataGetsEmptyLists() throws Exception {
        mockMvc.perform(radialAnalysis(UUID.randomUUID()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.detections", empty()))
                .andExpect(jsonPath("$.tracks", empty()))
                .andExpect(jsonPath("$.truncated").value(false));
    }

    /** The database counts the limit: one row more than it would return every row. */
    @Test
    void aboveTheDetectionLimitTheMostRecentAreKeptAndMarkedTruncated() throws Exception {
        UUID account = UUID.randomUUID();
        UUID device = pairedDevice(account);
        // Two above the limit: the service asks for one more than the limit, so with only one extra the database
        // would return every row and the choice of the most recent ones would not be tested.
        detectionService.store(device, IntStream.range(0, DETECTION_LIMIT + 2)
                .mapToObj(i -> detection("WA80041", FROM.plusSeconds(i), LAT)).toList());

        // 5002 seconds are longer than the default hour.
        mockMvc.perform(radialAnalysis(account, "to", FROM.plusHours(2).toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.truncated").value(true))
                .andExpect(jsonPath("$.detections.length()").value(DETECTION_LIMIT))
                .andExpect(jsonPath("$.detections[0].detectedAt").value("2026-10-30T09:00:02Z"));
    }

    /**
     * Two passes of 6000 points, 50 s apart, an hour between them: 12000 points. Thinning leaves gaps of 100 s,
     * which counted after it would split the passes, so the segments must stay two. The formula keeps exactly the
     * limit; the first points of both passes fall between its shares and are kept on top of it.
     */
    @Test
    void aboveTheRouteLimitThePointsAreThinnedOverTheWholeRangeAndThePassesStay() throws Exception {
        UUID account = UUID.randomUUID();
        UUID otherDevice = pairedDevice(account);
        locate(otherDevice, FROM.plusMinutes(1));
        UUID device = replace(otherDevice, account);
        int perPass = 6000;
        OffsetDateTime secondPass = FROM.plusSeconds(50L * perPass).plusHours(1);
        locate(device, IntStream.range(0, 2 * perPass)
                .mapToObj(i -> (i < perPass ? FROM : secondPass).plusSeconds(50L * (i % perPass)))
                .toArray(OffsetDateTime[]::new));
        String route = "$.tracks[?(@.deviceId == '%s')]".formatted(device);

        String body = mockMvc.perform(radialAnalysis(account, "to", FROM.plusDays(7).toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath(route + ".thinned").value(true))
                .andExpect(jsonPath(route + ".segments.length()").value(2))
                .andExpect(jsonPath(route + ".segments[0].points[0].recordedAt").value("2026-10-30T09:00:00Z"))
                .andExpect(jsonPath(route + ".segments[1].points[0].recordedAt")
                        .value(secondPass.toInstant().toString()))
                .andExpect(jsonPath(route + ".segments[1].points[-1:].recordedAt")
                        .value(secondPass.plusSeconds(50L * (perPass - 1)).toInstant().toString()))
                .andExpect(jsonPath("$.tracks[?(@.deviceId == '%s')].thinned".formatted(otherDevice)).value(false))
                .andReturn().getResponse().getContentAsString();

        List<String> points = JsonPath.read(body, route + ".segments[*].points[*].locationId");
        assertThat(points).hasSize(ROUTE_LIMIT + 2);
    }

    @Test
    void aRadiusOfFiftyKilometresIsAccepted() throws Exception {
        mockMvc.perform(radialAnalysis(UUID.randomUUID(), "radiusMeters", "50000"))
                .andExpect(status().isOk());
    }

    @Test
    void exactlySevenDaysIsAccepted() throws Exception {
        mockMvc.perform(radialAnalysis(UUID.randomUUID(), "to", FROM.plusDays(7).toString()))
                .andExpect(status().isOk());
    }

    @Test
    void aRangeLongerThanSevenDaysReturns400() throws Exception {
        mockMvc.perform(radialAnalysis(UUID.randomUUID(), "to", FROM.plusDays(7).plusSeconds(1).toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.fields.length()").value(1))
                .andExpect(jsonPath("$.fields[0].field").value("to"))
                .andExpect(jsonPath("$.fields[0].code").value("RANGE"))
                .andExpect(jsonPath("$.requestId").exists())
                .andExpect(content().string(not(containsString("com.anpr"))));
    }

    @Test
    void toNotAfterFromReturns400() throws Exception {
        mockMvc.perform(radialAnalysis(UUID.randomUUID(), "to", FROM.toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
    }

    @ParameterizedTest
    @CsvSource({
            "radiusMeters, 24",
            "radiusMeters, 50001",
            "lat, 90.1",
            "lon, -180.1",
            "from, yesterday"})
    void aParameterOutsideTheContractReturns400(String name, String value) throws Exception {
        mockMvc.perform(radialAnalysis(UUID.randomUUID(), name, value))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    @Test
    void aMissingRequiredParameterReturns400() throws Exception {
        mockMvc.perform(get(RADIAL_ANALYSIS).param("lat", String.valueOf(LAT)).param("lon", String.valueOf(LON))
                        .param("from", FROM.toString()).param("to", TO.toString())
                        .header(ACCOUNT_HEADER, UUID.randomUUID().toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    @Test
    void responseHasTheShapeOfTheContract() throws Exception {
        UUID account = UUID.fromString("5e1c0000-0000-4000-8000-000000000021");
        UUID device = UUID.fromString("5e1c0000-0000-4000-8000-000000000022");
        pairingService.pair(device, account, 1);
        detectionService.store(device, List.of(new NewDetection(
                UUID.fromString("5e1c0000-0000-4000-8000-000000000023"), "WA12345",
                OffsetDateTime.parse("2026-10-30T09:14:22.381Z"), 52.229676, 21.012229, 0.94, 0.88,
                "images/5e1c0000-0000-4000-8000-000000000022/2026/10/30/frame.jpg",
                List.of(new ImagePoint(0.412, 0.531), new ImagePoint(0.447, 0.529),
                        new ImagePoint(0.448, 0.548), new ImagePoint(0.413, 0.551)), 4.5, 300L)));
        locationService.store(device, List.of(new NewDeviceLocation(
                UUID.fromString("5e1c0000-0000-4000-8000-000000000024"), OffsetDateTime.parse("2026-10-30T09:15:00Z"),
                52.23, 21.01, 4.5, 13.9, 87.0)));

        mockMvc.perform(radialAnalysis(account))
                .andExpect(status().isOk())
                .andExpect(content().json(resource("detections/radial-analysis-response.json"), JsonCompareMode.STRICT));
        verifyNoInteractions(imageUrlSigner);
    }

    /**
     * A valid request: centre, 500 m, one hour from FROM. Overrides come as name, value pairs and replace the default,
     * because param() would add a second value and the first one would be used.
     */
    private MockHttpServletRequestBuilder radialAnalysis(UUID account, String... overrides) {
        Map<String, String> params = new LinkedHashMap<>();
        params.put("lat", String.valueOf(LAT));
        params.put("lon", String.valueOf(LON));
        params.put("radiusMeters", "500");
        params.put("from", FROM.toString());
        params.put("to", TO.toString());
        for (int i = 0; i < overrides.length; i += 2) {
            params.put(overrides[i], overrides[i + 1]);
        }
        MockHttpServletRequestBuilder request = get(RADIAL_ANALYSIS).header(ACCOUNT_HEADER, account.toString());
        params.forEach(request::param);
        return request;
    }

    private UUID pairedDevice(UUID account) {
        UUID device = UUID.randomUUID();
        pairingService.pair(device, account, 1);
        return device;
    }

    /** An account has one paired device at a time: the old one is unpaired before the new one is paired. */
    private UUID replace(UUID oldDevice, UUID account) {
        pairingService.unpair(oldDevice, 2);
        return pairedDevice(account);
    }

    private void locate(UUID device, OffsetDateTime... times) {
        locationService.store(device, Arrays.stream(times).map(time -> location(time, LAT)).toList());
    }

    private static NewDeviceLocation location(OffsetDateTime time, double lat) {
        return new NewDeviceLocation(UUID.randomUUID(), time, lat, LON, null, null, null);
    }

    private static NewDetection detection(String plate, OffsetDateTime detectedAt, double lat) {
        return new NewDetection(UUID.randomUUID(), plate, detectedAt, lat, LON, 0.9, 0.8, "images/x.jpg",
                List.of(), null, null);
    }

    private static String resource(String path) throws Exception {
        return new ClassPathResource(path).getContentAsString(StandardCharsets.UTF_8);
    }
}

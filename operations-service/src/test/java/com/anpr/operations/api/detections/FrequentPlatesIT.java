package com.anpr.operations.api.detections;

import com.anpr.operations.TestcontainersConfiguration;
import com.anpr.operations.internal.detections.DetectionService;
import com.anpr.operations.internal.detections.DetectionService.NewDetection;
import com.anpr.operations.internal.devices.DevicePairingService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** View 7 (D29): GET /api/v1/detections/frequent-plates with the settings of application.yaml. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(TestcontainersConfiguration.class)
class FrequentPlatesIT {
    private static final String ACCOUNT_HEADER = "X-Account-Id";
    private static final String PATH = "/api/v1/detections/frequent-plates";
    /** In November Poland is one hour ahead of UTC. */
    private static final OffsetDateTime T0 = OffsetDateTime.of(2026, 11, 2, 8, 0, 0, 0, ZoneOffset.UTC);
    private static final OffsetDateTime FROM = T0.minusDays(1);
    private static final OffsetDateTime TO = T0.plusDays(7);

    @Autowired private MockMvc mockMvc;
    @Autowired private DevicePairingService pairingService;
    @Autowired private DetectionService detectionService;

    @Test
    void aGapOfAnHourKeepsOneEncounterAndALongerGapStartsAnother() throws Exception {
        UUID account = UUID.randomUUID();
        store(account, detection("WA10001", T0), detection("WA10001", T0.plusHours(1)),
                detection("WA10001", T0.plusHours(2)),
                detection("WA10002", T0), detection("WA10002", T0.plusHours(1).plusSeconds(1)));

        mockMvc.perform(frequentPlates(account))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].plate", contains("WA10002", "WA10001")))
                .andExpect(jsonPath("$.items[*].encounters", contains(2, 1)))
                .andExpect(jsonPath("$.items[*].detections", contains(2, 3)));
    }

    @Test
    void daysAreCountedInPolishTime() throws Exception {
        UUID account = UUID.randomUUID();
        // 23:30 and 00:30 in Poland: two days, although one in UTC.
        OffsetDateTime evening = T0.withHour(22).withMinute(30);
        store(account, detection("WA20001", evening), detection("WA20001", evening.plusHours(1)),
                // 22:00 and 23:00 in Poland: one day.
                detection("WA20002", T0.withHour(21)), detection("WA20002", T0.withHour(22)));

        mockMvc.perform(frequentPlates(account).param("sort", "DAYS"))
                .andExpect(jsonPath("$.items[*].plate", contains("WA20001", "WA20002")))
                .andExpect(jsonPath("$.items[*].days", contains(2, 1)));
    }

    @Test
    void detectionsReadWithLowConfidenceCountLikeTheOthers() throws Exception {
        UUID account = UUID.randomUUID();
        // The device decides which reads it sends; the 0.5 read also keeps WA30001 in one encounter.
        store(account, detection("WA30001", T0), detection("WA30001", T0.plusMinutes(40), 0.5),
                detection("WA30001", T0.plusMinutes(80)), detection("WA30002", T0, 0.5));

        mockMvc.perform(frequentPlates(account))
                .andExpect(jsonPath("$.items[*].plate", contains("WA30001", "WA30002")))
                .andExpect(jsonPath("$.items[*].encounters", contains(1, 1)))
                .andExpect(jsonPath("$.items[*].detections", contains(3, 1)))
                .andExpect(jsonPath("$.page.totalElements").value(2));
    }

    @Test
    void returnsOnlyPlatesOfTheCallerAccount() throws Exception {
        UUID account = UUID.randomUUID();
        store(account, detection("WA40001", T0));
        store(UUID.randomUUID(), detection("WA40002", T0), detection("WA40002", T0.plusHours(1)));

        mockMvc.perform(frequentPlates(account))
                .andExpect(jsonPath("$.items[*].plate", contains("WA40001")))
                .andExpect(jsonPath("$.page.totalElements").value(1));
    }

    @Test
    void onlyTheTimeRangeIsCountedFromInclusiveToExclusive() throws Exception {
        UUID account = UUID.randomUUID();
        store(account, detection("WA45001", T0.minusSeconds(1)), detection("WA45001", T0),
                detection("WA45001", T0.plusHours(1)), detection("WA45001", T0.plusHours(2)));

        mockMvc.perform(frequentPlates(account, T0, T0.plusHours(2)))
                .andExpect(jsonPath("$.items[0].detections").value(2))
                .andExpect(jsonPath("$.items[0].firstSeenAt").value("2026-11-02T08:00:00Z"))
                .andExpect(jsonPath("$.items[0].lastSeenAt").value("2026-11-02T09:00:00Z"));
    }

    @Test
    void sortsByEncountersDaysOrTheLastDetectionAndBreaksTiesByPlate() throws Exception {
        UUID account = UUID.randomUUID();
        store(account,
                // 3 encounters on 1 day, last seen first of all.
                detection("KR50001", T0), detection("KR50001", T0.plusHours(2)), detection("KR50001", T0.plusHours(4)),
                // 2 encounters on 2 days.
                detection("WA50002", T0), detection("WA50002", T0.plusDays(1)),
                // 1 encounter on 1 day, last seen last of all.
                detection("GD50003", T0.plusDays(2)));

        mockMvc.perform(frequentPlates(account))
                .andExpect(jsonPath("$.items[*].plate", contains("KR50001", "WA50002", "GD50003")));
        mockMvc.perform(frequentPlates(account).param("sort", "DAYS"))
                .andExpect(jsonPath("$.items[*].plate", contains("WA50002", "GD50003", "KR50001")));
        mockMvc.perform(frequentPlates(account).param("sort", "LAST_SEEN"))
                .andExpect(jsonPath("$.items[*].plate", contains("GD50003", "WA50002", "KR50001")));
    }

    @Test
    void pagesFollowEachOtherWithoutOverlapping() throws Exception {
        UUID account = UUID.randomUUID();
        store(account, detection("WA60005", T0), detection("WA60003", T0), detection("WA60001", T0),
                detection("WA60004", T0), detection("WA60002", T0));

        mockMvc.perform(frequentPlates(account).param("page", "1").param("size", "2"))
                .andExpect(jsonPath("$.items[*].plate", contains("WA60003", "WA60004")))
                .andExpect(jsonPath("$.page.totalElements").value(5))
                .andExpect(jsonPath("$.page.totalPages").value(3));
    }

    @Test
    void leavesOutPlatesMetFewerTimesThanAskedAndCountsOnlyTheRest() throws Exception {
        UUID account = UUID.randomUUID();
        store(account,
                // 3, 2 and 1 encounters.
                detection("WA80003", T0), detection("WA80003", T0.plusHours(2)), detection("WA80003", T0.plusHours(4)),
                detection("WA80002", T0), detection("WA80002", T0.plusHours(2)),
                detection("WA80001", T0), detection("WA80001", T0.plusMinutes(5)));

        mockMvc.perform(frequentPlates(account).param("minEncounters", "2"))
                .andExpect(jsonPath("$.items[*].plate", contains("WA80003", "WA80002")))
                .andExpect(jsonPath("$.page.totalElements").value(2));
        mockMvc.perform(frequentPlates(account).param("minEncounters", "3").param("size", "1"))
                .andExpect(jsonPath("$.items[*].plate", contains("WA80003")))
                .andExpect(jsonPath("$.page.totalElements").value(1));
        mockMvc.perform(frequentPlates(account))
                .andExpect(jsonPath("$.page.totalElements").value(3));
    }

    @Test
    void aMinimumOutsideOneToOneThousandReturns400() throws Exception {
        mockMvc.perform(frequentPlates(UUID.randomUUID()).param("minEncounters", "0"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(frequentPlates(UUID.randomUUID()).param("minEncounters", "1001"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(frequentPlates(UUID.randomUUID()).param("minEncounters", "1000"))
                .andExpect(status().isOk());
    }

    @Test
    void aPlateWithAnAlertCarriesItsId() throws Exception {
        UUID account = UUID.randomUUID();
        store(account, detection("WA70001", T0), detection("WA70001", T0.plusHours(1)), detection("WA70002", T0));
        String alertId = createAlert(account, "WA70001");

        mockMvc.perform(frequentPlates(account))
                .andExpect(jsonPath("$.items[0].alertId").value(alertId))
                .andExpect(jsonPath("$.items[1].alertId").value(nullValue()));
    }

    @Test
    void aRangeOfNinetyDaysIsAcceptedAndALongerOneReturns400() throws Exception {
        UUID account = UUID.randomUUID();
        mockMvc.perform(frequentPlates(account, T0, T0.plusDays(90)))
                .andExpect(status().isOk());

        mockMvc.perform(frequentPlates(account, T0, T0.plusDays(90).plusSeconds(1)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.fields.length()").value(1))
                .andExpect(jsonPath("$.fields[0].field").value("to"))
                .andExpect(jsonPath("$.fields[0].code").value("RANGE"));
    }

    @Test
    void toNotAfterFromReturns400() throws Exception {
        mockMvc.perform(frequentPlates(UUID.randomUUID(), T0, T0))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
    }

    @Test
    void aMissingTimeRangeOrAPageAboveTheLimitReturns400() throws Exception {
        mockMvc.perform(get(PATH).param("to", TO.toString()).header(ACCOUNT_HEADER, UUID.randomUUID().toString()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(frequentPlates(UUID.randomUUID()).param("size", "101"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void responseHasTheShapeOfTheContract() throws Exception {
        UUID account = UUID.randomUUID();
        store(account, detection("WA12345", T0), detection("WA12345", T0.plusMinutes(5)),
                detection("WA12345", T0.plusDays(1)));

        mockMvc.perform(frequentPlates(account))
                .andExpect(status().isOk())
                .andExpect(content().json(resource("detections/frequent-plates-response.json"), JsonCompareMode.STRICT));
    }

    private MockHttpServletRequestBuilder frequentPlates(UUID account) {
        return frequentPlates(account, FROM, TO);
    }

    private MockHttpServletRequestBuilder frequentPlates(UUID account, OffsetDateTime from, OffsetDateTime to) {
        return get(PATH).param("from", from.toString()).param("to", to.toString())
                .header(ACCOUNT_HEADER, account.toString());
    }

    private void store(UUID account, NewDetection... detections) {
        UUID device = UUID.randomUUID();
        pairingService.pair(device, account, 1);
        detectionService.store(device, List.of(detections));
    }

    private static NewDetection detection(String plate, OffsetDateTime detectedAt) {
        return detection(plate, detectedAt, 0.9);
    }

    private static NewDetection detection(String plate, OffsetDateTime detectedAt, double ocrConfidence) {
        return new NewDetection(UUID.randomUUID(), plate, detectedAt, 52.2, 21.0, ocrConfidence, 0.8, "images/x.jpg",
                List.of(), null, null);
    }

    private String createAlert(UUID account, String plate) throws Exception {
        String body = mockMvc.perform(post("/api/v1/alerts")
                        .header(ACCOUNT_HEADER, account.toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{ \"plate\": \"" + plate + "\" }"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return com.jayway.jsonpath.JsonPath.read(body, "$.alertId");
    }

    private static String resource(String path) throws Exception {
        return new ClassPathResource(path).getContentAsString(StandardCharsets.UTF_8);
    }
}

package com.anpr.operations.internal.detections;

import com.anpr.operations.config.FrequentPlatesProperties;
import com.anpr.operations.internal.alerts.AlertService;
import com.anpr.operations.internal.detections.model.FrequencyQuery;
import com.anpr.operations.internal.detections.model.PlateFrequency;
import com.anpr.operations.internal.detections.model.PlateFrequencyOrder;
import com.anpr.operations.internal.detections.repository.DetectionRepository;
import com.anpr.operations.internal.detections.repository.PlateFrequencyRow;
import com.anpr.operations.internal.devices.DevicePairingService;
import com.anpr.operations.shared.error.ErrorCodes;
import com.anpr.operations.shared.error.FieldViolation;
import com.anpr.operations.shared.error.ValidationException;
import com.anpr.operations.shared.security.CurrentAccount;
import com.anpr.operations.shared.time.TimeRange;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** View 7 (D29): DetectionService.plateFrequencies without a database. */
@ExtendWith(MockitoExtension.class)
class DetectionServiceFrequencyTest {
    private static final UUID ACCOUNT = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID ALERT = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final OffsetDateTime FROM = OffsetDateTime.of(2026, 11, 1, 0, 0, 0, 0, ZoneOffset.UTC);
    private static final FrequentPlatesProperties SETTINGS =
            new FrequentPlatesProperties(Duration.ofHours(1), ZoneId.of("Europe/Warsaw"), 0.8);

    @Mock private DetectionRepository repository;
    @Mock private DevicePairingService pairingService;
    @Mock private AlertService alertService;
    @Mock private CurrentAccount currentAccount;
    private DetectionService service;

    @BeforeEach
    void setUp() {
        service = new DetectionService(repository, pairingService, alertService, currentAccount, SETTINGS);
    }

    @Test
    void aRangeLongerThanNinetyDaysIsRejectedBeforeAnyQuery() {
        TimeRange tooLong = new TimeRange(FROM, FROM.plusDays(90).plusSeconds(1));

        assertThatThrownBy(() -> service.plateFrequencies(query(tooLong, 1, PlateFrequencyOrder.ENCOUNTERS), PageRequest.of(0, 20)))
                .isInstanceOfSatisfying(ValidationException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCodes.VALIDATION_FAILED);
                    assertThat(e.getViolations()).extracting(FieldViolation::field, FieldViolation::code)
                            .containsExactly(tuple("to", "RANGE"));
                });
        verifyNoInteractions(repository);
    }

    @Test
    void passesTheSettingsTheFilterTheOrderAndThePageToBothQueries() {
        when(currentAccount.id()).thenReturn(ACCOUNT);
        TimeRange ninetyDays = new TimeRange(FROM, FROM.plusDays(90));

        service.plateFrequencies(query(ninetyDays, 3, PlateFrequencyOrder.LAST_SEEN), PageRequest.of(2, 25));

        verify(repository).findPlateFrequencies(ACCOUNT, FROM, FROM.plusDays(90), 0.8, 3600, "Europe/Warsaw", 3,
                "LAST_SEEN", 25, 50);
        verify(repository).countFrequentPlates(ACCOUNT, FROM, FROM.plusDays(90), 0.8, 3600, "Europe/Warsaw", 3);
    }

    @Test
    void onlyAPlateWithAnAlertGetsItsIdAndTheTotalComesFromTheCount() {
        when(currentAccount.id()).thenReturn(ACCOUNT);
        when(repository.findPlateFrequencies(any(), any(), any(), anyDouble(), anyLong(), anyString(), anyLong(),
                anyString(), anyInt(), anyLong())).thenReturn(List.of(row("WA10001", 3), row("WA10002", 1)));
        when(repository.countFrequentPlates(any(), any(), any(), anyDouble(), anyLong(), anyString(), anyLong()))
                .thenReturn(42L);
        when(alertService.alertIdsByPlate(ACCOUNT, Set.of("WA10001", "WA10002"))).thenReturn(Map.of("WA10001", ALERT));

        Page<PlateFrequency> page = service.plateFrequencies(
                query(new TimeRange(FROM, FROM.plusDays(1)), 1, PlateFrequencyOrder.ENCOUNTERS), PageRequest.of(0, 2));

        assertThat(page.getContent()).extracting(PlateFrequency::plate, PlateFrequency::alertId,
                        PlateFrequency::encounters)
                .containsExactly(tuple("WA10001", ALERT, 3L), tuple("WA10002", null, 1L));
        assertThat(page.getTotalElements()).isEqualTo(42);
    }

    private static FrequencyQuery query(TimeRange period, int minEncounters, PlateFrequencyOrder order) {
        return new FrequencyQuery(period, minEncounters, order);
    }

    private static PlateFrequencyRow row(String plate, long encounters) {
        return new PlateFrequencyRow() {
            @Override public String getPlate() { return plate; }
            @Override public long getEncounters() { return encounters; }
            @Override public long getDays() { return 1; }
            @Override public long getDetections() { return encounters; }
            @Override public Instant getFirstSeenAt() { return FROM.toInstant(); }
            @Override public Instant getLastSeenAt() { return FROM.toInstant(); }
        };
    }
}

package com.anpr.operations.internal.alerts;

import com.anpr.operations.internal.accounts.AccountService;
import com.anpr.operations.internal.alerts.model.Alert;
import com.anpr.operations.internal.alerts.model.AlertFilter;
import com.anpr.operations.internal.alerts.repository.AlertRepository;
import com.anpr.operations.internal.devices.DevicePairingService;
import com.anpr.operations.shared.error.ConflictException;
import com.anpr.operations.shared.error.ErrorCodes;
import com.anpr.operations.shared.error.ForbiddenException;
import com.anpr.operations.shared.error.NotFoundException;
import com.anpr.operations.shared.security.CurrentAccount;
import com.anpr.operations.shared.time.TimeRange;
import jakarta.persistence.EntityManager;
import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentMatchers;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.test.util.ReflectionTestUtils;

import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AlertServiceTest {

    private static final UUID ACCOUNT_ID = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final Instant NOW = Instant.parse("2026-10-27T10:00:00Z");

    @Mock
    private AlertRepository alertRepository;

    @Mock
    private CurrentAccount currentAccount;

    @Mock
    private DevicePairingService pairingService;

    @Mock
    private AccountService accountService;

    @Mock
    private EntityManager entityManager;

    private AlertService alertService;

    @BeforeEach
    void setUp() {
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        alertService = new AlertService(alertRepository, currentAccount, clock, pairingService, accountService,
                entityManager);
        lenient().when(currentAccount.id()).thenReturn(ACCOUNT_ID);
    }

    @Test
    void createSavesAlertForCurrentAccount() {
        when(alertRepository.existsByAccountIdAndPlate(ACCOUNT_ID, "WA12345")).thenReturn(false);
        when(alertRepository.saveAndFlush(any(Alert.class))).thenAnswer(invocation -> invocation.getArgument(0));

        Alert created = alertService.create("WA12345", "Stolen");

        assertThat(created.getAccountId()).isEqualTo(ACCOUNT_ID);
        assertThat(created.getPlate()).isEqualTo("WA12345");
        assertThat(created.getCreatedAt()).isEqualTo(OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC));
    }

    @Test
    void createStoresTheAccountBeforeTheAlertThatReferencesIt() {
        when(alertRepository.existsByAccountIdAndPlate(ACCOUNT_ID, "WA12345")).thenReturn(false);
        when(alertRepository.saveAndFlush(any(Alert.class))).thenAnswer(invocation -> invocation.getArgument(0));

        alertService.create("WA12345", null);

        InOrder order = inOrder(accountService, alertRepository);
        order.verify(accountService).ensureExists(ACCOUNT_ID);
        order.verify(alertRepository).saveAndFlush(any(Alert.class));
    }

    @Test
    void createWithDuplicatePlateThrowsConflict() {
        when(alertRepository.existsByAccountIdAndPlate(ACCOUNT_ID, "WA12345")).thenReturn(true);

        assertThatThrownBy(() -> alertService.create("WA12345", null))
                .isInstanceOfSatisfying(ConflictException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCodes.ALERT_ALREADY_EXISTS));
        verify(alertRepository, never()).saveAndFlush(any());
    }

    @Test
    void createRacingAnotherCreateOfThePlateThrowsConflict() {
        when(alertRepository.existsByAccountIdAndPlate(ACCOUNT_ID, "WA12345")).thenReturn(false);
        when(alertRepository.saveAndFlush(any(Alert.class))).thenThrow(violationOf("uq_alerts_account_plate"));

        assertThatThrownBy(() -> alertService.create("WA12345", null))
                .isInstanceOfSatisfying(ConflictException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCodes.ALERT_ALREADY_EXISTS);
                    assertThat(e.getCause()).isInstanceOf(DataIntegrityViolationException.class);
                });
    }

    @Test
    void createFailingOnAnotherConstraintIsNotAConflict() {
        when(alertRepository.existsByAccountIdAndPlate(ACCOUNT_ID, "WA12345")).thenReturn(false);
        when(alertRepository.saveAndFlush(any(Alert.class))).thenThrow(violationOf("some_other_constraint"));

        assertThatThrownBy(() -> alertService.create("WA12345", null))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void getMissingAlertThrowsNotFound() {
        UUID alertId = UUID.randomUUID();
        when(alertRepository.findByAlertIdAndAccountId(alertId, ACCOUNT_ID)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> alertService.get(alertId))
                .isInstanceOfSatisfying(NotFoundException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCodes.ALERT_NOT_FOUND));
    }

    @Test
    void listReturnsPageFromRepository() {
        Pageable pageable = PageRequest.of(0, 20);
        Page<Alert> page = new PageImpl<>(List.of(existingAlert("WA12345", 0L)));
        when(alertRepository.findAll(ArgumentMatchers.<Specification<Alert>>any(), eq(pageable))).thenReturn(page);

        assertThat(alertService.list(new AlertFilter("WA1", new TimeRange(null, null)), pageable)).isSameAs(page);
    }

    @Test
    void updateWithStaleVersionThrowsConflict() {
        Alert alert = existingAlert("WA12345", 1L);
        when(alertRepository.findByAlertIdAndAccountId(alert.getAlertId(), ACCOUNT_ID)).thenReturn(Optional.of(alert));

        assertThatThrownBy(() -> alertService.update(alert.getAlertId(), null, 0L))
                .isInstanceOfSatisfying(ConflictException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCodes.CONCURRENT_MODIFICATION));
        verify(alertRepository, never()).saveAndFlush(any());
    }

    @Test
    void updateChangesTheTextAndKeepsThePlate() {
        Alert alert = existingAlert("WA12345", 0L);
        when(alertRepository.findByAlertIdAndAccountId(alert.getAlertId(), ACCOUNT_ID)).thenReturn(Optional.of(alert));
        when(alertRepository.saveAndFlush(alert)).thenReturn(alert);

        Alert updated = alertService.update(alert.getAlertId(), "New text", 0L);

        assertThat(updated.getAlertText()).isEqualTo("New text");
        assertThat(updated.getPlate()).isEqualTo("WA12345");
        verify(alertRepository, never()).existsByAccountIdAndPlate(any(), anyString());
    }

    @Test
    void deleteRemovesOwnedAlert() {
        Alert alert = existingAlert("WA12345", 0L);
        when(alertRepository.findByAlertIdAndAccountId(alert.getAlertId(), ACCOUNT_ID)).thenReturn(Optional.of(alert));

        alertService.delete(alert.getAlertId());

        verify(alertRepository).delete(alert);
    }

    @Test
    void deleteMissingAlertThrowsNotFound() {
        UUID alertId = UUID.randomUUID();
        when(alertRepository.findByAlertIdAndAccountId(alertId, ACCOUNT_ID)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> alertService.delete(alertId))
                .isInstanceOf(NotFoundException.class);
        verify(alertRepository, never()).delete(any(Alert.class));
    }

    @Test
    void listForDeviceReturnsAllAlertsOfTheOwner() {
        UUID owner = UUID.fromString("22222222-2222-2222-2222-222222222222");
        List<Alert> alerts = List.of(Alert.create(owner, "WA12345", null, OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC)));
        when(pairingService.findOwner(ACCOUNT_ID)).thenReturn(Optional.of(owner));
        when(alertRepository.findAllByAccountIdOrderByCreatedAtAsc(owner)).thenReturn(alerts);

        assertThat(alertService.listForDevice()).isEqualTo(alerts);
    }

    @Test
    void versionsForDeviceAreReadForTheOwnerOnly() {
        UUID owner = UUID.fromString("22222222-2222-2222-2222-222222222222");
        when(pairingService.findOwner(ACCOUNT_ID)).thenReturn(Optional.of(owner));
        when(alertRepository.findVersionsByAccountId(owner)).thenReturn(List.of());

        assertThat(alertService.versionsForDevice()).isEmpty();
        verify(alertRepository, never()).findAllByAccountIdOrderByCreatedAtAsc(any());
    }

    @Test
    void versionsForDeviceWithNoOwnerAreForbidden() {
        when(pairingService.findOwner(ACCOUNT_ID)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> alertService.versionsForDevice())
                .isInstanceOf(ForbiddenException.class)
                .extracting("code").isEqualTo(ErrorCodes.DEVICE_NOT_PAIRED);
    }

    @Test
    void listForDeviceWithNoOwnerIsForbidden() {
        when(pairingService.findOwner(ACCOUNT_ID)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> alertService.listForDevice())
                .isInstanceOf(ForbiddenException.class)
                .extracting("code").isEqualTo(ErrorCodes.DEVICE_NOT_PAIRED);
        verify(alertRepository, never()).findAllByAccountIdOrderByCreatedAtAsc(any());
    }

    private static Alert existingAlert(String plate, long version) {
        Alert alert = Alert.create(ACCOUNT_ID, plate, null, OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC));
        ReflectionTestUtils.setField(alert, "version", version);
        return alert;
    }

    /** The shape in which Spring Data reports a unique violation from Hibernate. */
    private static DataIntegrityViolationException violationOf(String constraint) {
        return new DataIntegrityViolationException("could not execute statement",
                new ConstraintViolationException("duplicate key", new SQLException("duplicate key"), constraint));
    }
}
package com.anpr.operations.internal.alerts;

import com.anpr.operations.TestcontainersConfiguration;
import com.anpr.operations.internal.alerts.model.Alert;
import com.anpr.operations.internal.alerts.repository.AlertRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.time.OffsetDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** alerts.account_id references accounts (V9), and V9 keeps the alerts stored before it. */
@SpringBootTest
@ActiveProfiles("test")
@Import(TestcontainersConfiguration.class)
class AlertAccountForeignKeyIT {
    private static final String FOREIGN_KEY = "alerts_account_id_fkey";
    private static final String VERSION_BEFORE_THE_KEY = "8";
    private static final int POSTGRES_PORT = 5432;

    @Autowired
    private AlertRepository alertRepository;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PostgreSQLContainer postgres;

    @Test
    void alertOfAnUnknownAccountIsRejected() {
        Alert alert = Alert.create(UUID.randomUUID(), "WA12345", null, OffsetDateTime.now());

        assertThatThrownBy(() -> alertRepository.saveAndFlush(alert))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasStackTraceContaining(FOREIGN_KEY);
    }

    @Test
    void migrationKeepsEveryAlertAndAddsTheMissingAccounts() {
        // A database of its own: the shared one is already migrated to the latest version.
        String database = "v9_" + UUID.randomUUID().toString().replace("-", "");
        jdbc.execute("CREATE DATABASE " + database);
        try {
            DriverManagerDataSource dataSource = new DriverManagerDataSource(
                    "jdbc:postgresql://" + postgres.getHost() + ":" + postgres.getMappedPort(POSTGRES_PORT) + "/"
                            + database, postgres.getUsername(), postgres.getPassword());
            JdbcTemplate old = new JdbcTemplate(dataSource);
            migrate(dataSource, VERSION_BEFORE_THE_KEY);
            UUID withoutAccount = UUID.randomUUID();
            UUID withAccount = UUID.randomUUID();
            old.update("INSERT INTO accounts (account_id) VALUES (?)", withAccount);
            insertAlert(old, withoutAccount, "WA11111");
            insertAlert(old, withoutAccount, "WA22222");
            insertAlert(old, withAccount, "WA33333");

            migrate(dataSource, null);

            assertThat(old.queryForObject("SELECT count(*) FROM alerts", Integer.class)).isEqualTo(3);
            assertThat(old.queryForList("SELECT account_id FROM accounts", UUID.class))
                    .containsExactlyInAnyOrder(withoutAccount, withAccount);
            assertThatThrownBy(() -> insertAlert(old, UUID.randomUUID(), "WA44444"))
                    .isInstanceOf(DataIntegrityViolationException.class)
                    .hasStackTraceContaining(FOREIGN_KEY);
        } finally {
            jdbc.execute("DROP DATABASE " + database + " WITH (FORCE)");
        }
    }

    /** Up to the given version, or to the latest one when it is null. */
    private static void migrate(DriverManagerDataSource dataSource, String target) {
        var config = Flyway.configure().dataSource(dataSource);
        if (target != null) {
            config.target(target);
        }
        config.load().migrate();
    }

    private static void insertAlert(JdbcTemplate db, UUID account, String plate) {
        db.update("INSERT INTO alerts (alert_id, account_id, plate, created_at) VALUES (?, ?, ?, now())",
                UUID.randomUUID(), account, plate);
    }
}

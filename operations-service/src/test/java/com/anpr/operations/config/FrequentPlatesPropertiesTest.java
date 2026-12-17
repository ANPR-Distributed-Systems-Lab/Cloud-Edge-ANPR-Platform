package com.anpr.operations.config;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Duration;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

/** View 7 settings: the time zone goes to PostgreSQL, which reads offsets the other way round. */
class FrequentPlatesPropertiesTest {

    @ParameterizedTest
    @ValueSource(strings = {"Europe/Warsaw", "UTC", "Etc/GMT+1"})
    void acceptsAZoneThatPostgresReadsTheSameWay(String zone) {
        FrequentPlatesProperties settings = settings(zone);

        assertThat(settings.timeZone()).isEqualTo(ZoneId.of(zone));
    }

    @ParameterizedTest
    @ValueSource(strings = {"+01:00", "Z", "UTC+01:00", "GMT-02:00", "UT+1"})
    void rejectsAnOffset(String zone) {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> settings(zone))
                .withMessageContaining("must be a region such as Europe/Warsaw");
    }

    private static FrequentPlatesProperties settings(String zone) {
        return new FrequentPlatesProperties(Duration.ofMinutes(10), ZoneId.of(zone), 0.8);
    }
}

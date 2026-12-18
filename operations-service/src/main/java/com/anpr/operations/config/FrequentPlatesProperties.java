package com.anpr.operations.config;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import java.time.Duration;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.regex.Pattern;

/**
 * How View 7 (D29) counts the detections of a plate, bound from {@code app.frequent-plates.*} (see application.yaml).
 * A missing value, or a time zone given as an offset, fails the startup.
 *
 * @param encounterGap     a longer time between two detections of one plate starts a new encounter
 * @param timeZone         zone of the calendar days counted for each plate
 * @param minOcrConfidence detections read with less confidence are left out, so a misread is not another car
 */
@Validated
@ConfigurationProperties(prefix = "app.frequent-plates")
public record FrequentPlatesProperties(@NotNull Duration encounterGap, @NotNull ZoneId timeZone,
                                       @NotNull @DecimalMin("0") @DecimalMax("1") Double minOcrConfidence) {
    /** UTC+01:00 and the like; a bare UTC has no offset and is safe. */
    private static final Pattern PREFIXED_OFFSET = Pattern.compile("(UTC|GMT|UT)[+-].*");

    public FrequentPlatesProperties {
        // PostgreSQL reads +01:00 in AT TIME ZONE as POSIX, one hour west of UTC: days would shift.
        boolean offset = timeZone instanceof ZoneOffset
                || timeZone != null && PREFIXED_OFFSET.matcher(timeZone.getId()).matches();
        if (offset) {
            throw new IllegalArgumentException("app.frequent-plates.time-zone must be a region such as "
                    + "Europe/Warsaw, not " + timeZone.getId());
        }
    }
}

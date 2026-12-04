package com.anpr.devicemanagement.api.configuration;

import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class ConfigurationETagTest {
    private static final UUID DEVICE = UUID.fromString("7d3f2c1e-0000-4000-8000-000000000000");
    private static final String TAG = "\"7d3f2c1e-0000-4000-8000-000000000000-3\"";

    private final String etag = ConfigurationETag.of(DEVICE, 3);

    @Test
    void isTheQuotedDeviceAndVersion() {
        assertThat(etag).isEqualTo(TAG);
    }

    @Test
    void matchesTheSameTagAlsoWhenWeakOrInAList() {
        assertThat(ConfigurationETag.matches(TAG, etag)).isTrue();
        assertThat(ConfigurationETag.matches("W/" + TAG, etag)).isTrue();
        assertThat(ConfigurationETag.matches("\"1\", " + TAG, etag)).isTrue();
        assertThat(ConfigurationETag.matches("*", etag)).isTrue();
    }

    @Test
    void doesNotMatchAnotherVersionOrNothing() {
        assertThat(ConfigurationETag.matches(ConfigurationETag.of(DEVICE, 2), etag)).isFalse();
        assertThat(ConfigurationETag.matches("\"3\"", etag)).isFalse();
        assertThat(ConfigurationETag.matches(TAG.replace("\"", ""), etag)).isFalse();
        assertThat(ConfigurationETag.matches(null, etag)).isFalse();
    }

    @Test
    void doesNotMatchAnotherDeviceAtTheSameVersion() {
        assertThat(ConfigurationETag.matches(ConfigurationETag.of(UUID.randomUUID(), 3), etag)).isFalse();
    }
}

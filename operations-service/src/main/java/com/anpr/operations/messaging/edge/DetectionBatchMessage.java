package com.anpr.operations.messaging.edge;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Body of a "detection" edge event: the request of the device, validated by the ingest Lambda
 * (docs/api/ingest-detections.md). Everything is read but frameId: imageKey already names the frame.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
record DetectionBatchMessage(UUID batchId, List<Item> detections) {

    /** corners: four [x, y] pairs, read as they come and turned into ImagePoint by the handler. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    record Item(UUID detectionId, OffsetDateTime detectedAt, String plate, Double ocrConfidence,
                Double detectorConfidence, String imageKey, List<double[]> corners, Location location) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Location(Double lat, Double lon, Double accuracyM, Long fixAgeMs) {
    }
}

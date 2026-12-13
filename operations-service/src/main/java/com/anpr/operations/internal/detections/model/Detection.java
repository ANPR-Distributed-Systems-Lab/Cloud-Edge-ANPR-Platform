package com.anpr.operations.internal.detections.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.locationtech.jts.geom.Point;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import java.util.stream.DoubleStream;
import java.util.stream.IntStream;

/**
 * One ANPR detection. Written once from an edge event and never changed. accountId is the owner of the device at the
 * time of writing, so the history stays with that owner when the device changes hands.
 */
@Entity
@Table(name = "detections")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Detection {
    @Id
    private UUID detectionId;
    private UUID accountId;
    private UUID deviceId;
    private String plate;
    private OffsetDateTime detectedAt;
    @Column(columnDefinition = "geography(Point,4326)")
    private Point position;
    private double ocrConfidence;
    private double detectorConfidence;
    private String imageKey;
    /** x, y of the four plate corners in turn (see cornerPoints); null for rows stored before V7. */
    private double[] corners;
    // The default naming would look for accuracym: it puts no underscore before a capital letter at the end.
    @Column(name = "accuracy_m")
    private Double accuracyM;
    private Long fixAgeMs;
    /** Set by the database when the row is stored (V4); the order of the live feed. */
    @Column(insertable = false, updatable = false)
    private OffsetDateTime ingestedAt;

    public static Detection create(UUID detectionId, UUID accountId, UUID deviceId, String plate,
                                   OffsetDateTime detectedAt, Point position, double ocrConfidence,
                                   double detectorConfidence, String imageKey, List<ImagePoint> corners,
                                   Double accuracyM, Long fixAgeMs) {
        Detection detection = new Detection();
        detection.detectionId = detectionId;
        detection.accountId = accountId;
        detection.deviceId = deviceId;
        detection.plate = plate;
        detection.detectedAt = detectedAt;
        detection.position = position;
        detection.ocrConfidence = ocrConfidence;
        detection.detectorConfidence = detectorConfidence;
        detection.imageKey = imageKey;
        // No corners are stored as null: an empty array would fail the 8-element check of the column.
        detection.corners = corners == null || corners.isEmpty() ? null
                : corners.stream().flatMapToDouble(c -> DoubleStream.of(c.x(), c.y())).toArray();
        detection.accuracyM = accuracyM;
        detection.fixAgeMs = fixAgeMs;
        return detection;
    }

    /** The plate corners, clockwise from the top left; empty for a detection stored before they were kept. */
    public List<ImagePoint> cornerPoints() {
        if (corners == null) {
            return List.of();
        }
        return IntStream.range(0, corners.length / 2).mapToObj(i -> new ImagePoint(corners[2 * i], corners[2 * i + 1]))
                .toList();
    }
}

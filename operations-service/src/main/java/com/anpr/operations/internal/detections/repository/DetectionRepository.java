package com.anpr.operations.internal.detections.repository;

import com.anpr.operations.internal.detections.model.Detection;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface DetectionRepository extends JpaRepository<Detection, UUID>, JpaSpecificationExecutor<Detection> {

    Optional<Detection> findByDetectionIdAndAccountId(UUID detectionId, UUID accountId);

    /** Returns 0 when the detection is already stored (a redelivered message), 1 when it was inserted. */
    @Modifying
    @Query(value = """
            INSERT INTO detections (detection_id, account_id, device_id, plate, detected_at, position,
                                    ocr_confidence, detector_confidence, image_key, corners, accuracy_m,
                                    fix_age_ms)
            VALUES (:#{#detection.detectionId}, :#{#detection.accountId}, :#{#detection.deviceId},
                    :#{#detection.plate}, :#{#detection.detectedAt}, :#{#detection.position},
                    :#{#detection.ocrConfidence}, :#{#detection.detectorConfidence}, :#{#detection.imageKey},
                    :#{#detection.corners}, :#{#detection.accuracyM}, :#{#detection.fixAgeMs})
            ON CONFLICT (detection_id) DO NOTHING
            """, nativeQuery = true)
    int insertIfAbsent(Detection detection);

    /**
     * Distinct plates of the account matching the pattern, most recently detected first. The pattern comes ready-made
     * ("WA1%"): a pattern concatenated in SQL is not known at planning time, so the plate index would not be used.
     */
    @Query("""
            SELECT d.plate AS plate, MAX(d.detectedAt) AS lastDetectedAt
            FROM Detection d
            WHERE d.accountId = :accountId AND d.plate LIKE :pattern
            GROUP BY d.plate
            ORDER BY MAX(d.detectedAt) DESC
            """)
    List<PlateSuggestionRow> findPlateSuggestions(UUID accountId, String pattern, Limit limit);

    /** Live feed, first poll: the most recently stored detections, newest first. */
    @Query("""
            SELECT d FROM Detection d
            WHERE d.accountId = :accountId AND d.ingestedAt <= :storedUntil
            ORDER BY d.ingestedAt DESC, d.detectionId DESC
            """)
    List<Detection> findLatestStored(UUID accountId, OffsetDateTime storedUntil, Limit limit);

    /** Live feed, next polls: detections stored after the cursor, in the order they were stored. */
    @Query("""
            SELECT d FROM Detection d
            WHERE d.accountId = :accountId AND d.ingestedAt <= :storedUntil
              AND (d.ingestedAt > :afterStoredAt OR (d.ingestedAt = :afterStoredAt AND d.detectionId > :afterId))
            ORDER BY d.ingestedAt, d.detectionId
            """)
    List<Detection> findStoredAfter(UUID accountId, OffsetDateTime afterStoredAt, UUID afterId,
                                    OffsetDateTime storedUntil, Limit limit);

    /**
     * View 2: detections within the radius in metres (geography), newest first. Native, because ST_DWithin is
     * PostGIS. The limit is a plain parameter, like the rest of this native query.
     */
    @Query(value = """
            SELECT * FROM detections
            WHERE account_id = :accountId AND detected_at >= :from AND detected_at < :to
              AND ST_DWithin(position, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :radiusMeters)
            ORDER BY detected_at DESC, detection_id DESC
            LIMIT :limit
            """, nativeQuery = true)
    List<Detection> findWithinRadius(UUID accountId, double lat, double lon, int radiusMeters,
                                     OffsetDateTime from, OffsetDateTime to, int limit);

    /**
     * View 7 (D29): plates of the account in the range, counted in encounters (runs of detections of a plate with no
     * gap longer than gapSeconds), calendar days in timeZone and detections. Shared by the list and its count, so
     * both always see the same plates.
     */
    String PLATE_FREQUENCIES = """
            WITH counted AS (
                SELECT plate, detected_at,
                       coalesce(detected_at - lag(detected_at) OVER (PARTITION BY plate ORDER BY detected_at)
                                > make_interval(secs => :gapSeconds), true) AS starts_encounter
                FROM detections
                WHERE account_id = :accountId AND detected_at >= :from AND detected_at < :to
                  AND ocr_confidence >= :minOcrConfidence
            ), plates AS (
                SELECT plate,
                       count(*) FILTER (WHERE starts_encounter) AS encounters,
                       count(DISTINCT (detected_at AT TIME ZONE :timeZone)::date) AS days,
                       count(*) AS detections,
                       min(detected_at) AS first_seen_at,
                       max(detected_at) AS last_seen_at
                FROM counted
                GROUP BY plate
            )
            """;

    /**
     * View 7: the plates met at least minEncounters times. sort is a PlateFrequencyOrder name; a column cannot be a
     * parameter, so it picks the order in CASE. Ties go by plate, so pages do not overlap.
     */
    @Query(value = PLATE_FREQUENCIES + """
            SELECT plate AS "plate", encounters AS "encounters", days AS "days", detections AS "detections",
                   first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"
            FROM plates
            WHERE encounters >= :minEncounters
            ORDER BY CASE :sort WHEN 'ENCOUNTERS' THEN encounters WHEN 'DAYS' THEN days END DESC,
                     CASE WHEN :sort = 'LAST_SEEN' THEN last_seen_at END DESC,
                     plate
            LIMIT :limit OFFSET :offset
            """, nativeQuery = true)
    List<PlateFrequencyRow> findPlateFrequencies(UUID accountId, OffsetDateTime from, OffsetDateTime to,
                                                 double minOcrConfidence, long gapSeconds, String timeZone,
                                                 long minEncounters, String sort, int limit, long offset);

    /** How many plates findPlateFrequencies finds in all, for the pages of View 7. */
    @Query(value = PLATE_FREQUENCIES + """
            SELECT count(*) FROM plates WHERE encounters >= :minEncounters
            """, nativeQuery = true)
    long countFrequentPlates(UUID accountId, OffsetDateTime from, OffsetDateTime to, double minOcrConfidence,
                             long gapSeconds, String timeZone, long minEncounters);
}

package com.anpr.operations.internal.locations.repository;

import com.anpr.operations.internal.locations.model.DeviceLocation;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import java.util.UUID;

public interface DeviceLocationRepository extends JpaRepository<DeviceLocation, UUID> {

    /** Returns 0 when the point is already stored, 1 when it was inserted. */
    @Modifying
    @Query(value = """
            INSERT INTO device_locations (location_id, account_id, device_id, recorded_at, position, accuracy_m,
                                          speed_mps, heading_deg)
            VALUES (:#{#location.locationId}, :#{#location.accountId}, :#{#location.deviceId},
                    :#{#location.recordedAt}, :#{#location.position}, :#{#location.accuracyM},
                    :#{#location.speedMps}, :#{#location.headingDeg})
            ON CONFLICT (location_id) DO NOTHING
            """, nativeQuery = true)
    int insertIfAbsent(DeviceLocation location);

    /** The latest position, also when it is older than any time window. Native like findTrack, same columns. */
    @Query(value = """
            SELECT location_id AS "locationId", recorded_at AS "recordedAt",
                   ST_Y(position::geometry) AS "lat", ST_X(position::geometry) AS "lon",
                   accuracy_m AS "accuracyM", speed_mps AS "speedMps", heading_deg AS "headingDeg"
            FROM device_locations
            WHERE account_id = :accountId AND device_id = :deviceId
            ORDER BY recorded_at DESC
            LIMIT 1
            """, nativeQuery = true)
    Optional<LocationPoint> findLatest(UUID accountId, UUID deviceId);

    /**
     * Route since the given time, oldest point first, with at most one point per 10 seconds (the last fix of each):
     * a 60-minute live feed window stays within 360 points however often the device sends GPS fixes.
     */
    @Query(value = """
            SELECT DISTINCT ON (date_bin('10 seconds', recorded_at, TIMESTAMPTZ 'epoch'))
                   location_id AS "locationId", recorded_at AS "recordedAt",
                   ST_Y(position::geometry) AS "lat", ST_X(position::geometry) AS "lon",
                   accuracy_m AS "accuracyM", speed_mps AS "speedMps", heading_deg AS "headingDeg"
            FROM device_locations
            WHERE account_id = :accountId AND device_id = :deviceId AND recorded_at >= :since
            ORDER BY date_bin('10 seconds', recorded_at, TIMESTAMPTZ 'epoch'), recorded_at DESC
            """, nativeQuery = true)
    List<LocationPoint> findTrack(UUID accountId, UUID deviceId, OffsetDateTime since);

    /**
     * View 2: routes of every device of the account inside the circle in the range, oldest point first per device.
     * <ul>
     *   <li>inside: a point starts a segment when the previous one inside is more than gapSeconds older.
     *   Leaving the circle needs no rule of its own: the points outside are filtered out, which leaves a gap.</li>
     *   <li>numbered: segments and positions are counted on all points, before thinning; counted after it,
     *   the gaps left by thinning would split every pass into single points.</li>
     *   <li>Thinning: of 'total' points, the one that starts a new share of total / limit is kept, which leaves
     *   exactly 'limit' points evenly over the range, and every point when total &lt;= limit. The first point of
     *   each segment is kept as well, so that no pass disappears.</li>
     * </ul>
     * location_id orders points recorded at the same time, so the result never changes between calls.
     */
    @Query(value = """
            WITH inside AS (
                SELECT device_id, location_id, recorded_at, position, accuracy_m, speed_mps, heading_deg,
                       coalesce(recorded_at - lag(recorded_at) OVER route > make_interval(secs => :gapSeconds), true)
                           AS starts_segment
                FROM device_locations
                WHERE account_id = :accountId AND recorded_at >= :from AND recorded_at < :to
                  AND ST_DWithin(position, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :radiusMeters)
                WINDOW route AS (PARTITION BY device_id ORDER BY recorded_at, location_id)
            ), numbered AS (
                SELECT inside.*,
                       count(*) FILTER (WHERE starts_segment) OVER route AS segment,
                       row_number() OVER route AS rn,
                       count(*) OVER (PARTITION BY device_id) AS total
                FROM inside
                WINDOW route AS (PARTITION BY device_id ORDER BY recorded_at, location_id)
            )
            SELECT device_id AS "deviceId", location_id AS "locationId", recorded_at AS "recordedAt",
                   ST_Y(position::geometry) AS "lat", ST_X(position::geometry) AS "lon",
                   accuracy_m AS "accuracyM", speed_mps AS "speedMps", heading_deg AS "headingDeg",
                   segment AS "segment", total > :limit AS "thinned"
            FROM numbered
            WHERE starts_segment OR rn * :limit / total <> (rn - 1) * :limit / total
            ORDER BY device_id, recorded_at, location_id
            """, nativeQuery = true)
    List<DevicePoint> findTracks(UUID accountId, double lat, double lon, int radiusMeters, OffsetDateTime from,
                                 OffsetDateTime to, int gapSeconds, int limit);
}

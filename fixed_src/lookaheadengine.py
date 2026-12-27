"""Missing module recovered & implemented: 45° / 500m Look-Ahead Dead-Zone Engine."""
import math
import sqlite3
from config import DB_PATH, LOOKAHEAD_M, CONE_HALF_DEGREES, haversine_m, bearing_deg, angle_diff_deg


class LookAheadPredictor:
    """Projects a user's heading forward and checks mapped Poor / Dead Zone cells."""

    def __init__(self, db_path=DB_PATH, lookahead_m=LOOKAHEAD_M, cone_degrees=CONE_HALF_DEGREES):
        self.db_path = db_path
        self.lookahead_m = float(lookahead_m)
        self.cone_degrees = float(cone_degrees)

    def _query_candidates(self, lat, lon, provider=None):
        """Uses composite index idx_zone_coords for a fast bounding-box pre-filter."""
        lat_pad = (self.lookahead_m + 150.0) / 111000.0
        cos_lat = max(0.1, math.cos(math.radians(lat)))
        lon_pad = lat_pad / cos_lat

        conn = sqlite3.connect(self.db_path)
        try:
            cur = conn.cursor()
            if provider:
                cur.execute(
                    """
                    SELECT zone_id, zone_lat, zone_lon, Networkprovider,
                           reliable_score, zone_status, confidence, visit_count
                    FROM master_zone
                    WHERE zone_status IN ('Dead Zone', 'Poor')
                      AND zone_lat BETWEEN ? AND ?
                      AND zone_lon BETWEEN ? AND ?
                      AND LOWER(Networkprovider) = LOWER(?)
                    """,
                    (lat - lat_pad, lat + lat_pad, lon - lon_pad, lon + lon_pad, provider),
                )
            else:
                cur.execute(
                    """
                    SELECT zone_id, zone_lat, zone_lon, Networkprovider,
                           reliable_score, zone_status, confidence, visit_count
                    FROM master_zone
                    WHERE zone_status IN ('Dead Zone', 'Poor')
                      AND zone_lat BETWEEN ? AND ?
                      AND zone_lon BETWEEN ? AND ?
                    """,
                    (lat - lat_pad, lat + lat_pad, lon - lon_pad, lon + lon_pad),
                )
            return cur.fetchall()
        finally:
            conn.close()

    def check_ahead(self, prev_lat, prev_lon, curr_lat, curr_lon, provider=None):
        """
        Returns the nearest Poor / Dead Zone inside the forward trajectory cone,
        or None if the path ahead is clear.
        """
        heading = bearing_deg(prev_lat, prev_lon, curr_lat, curr_lon)
        candidates = self._query_candidates(curr_lat, curr_lon, provider=provider)
        hits = []

        for row in candidates:
            z_id, z_lat, z_lon, prov, score, status, confidence, visits = row
            center_lat = z_lat + 0.0005
            center_lon = z_lon + 0.0005
            dist_m = haversine_m(curr_lat, curr_lon, center_lat, center_lon)
            if dist_m > self.lookahead_m:
                continue
            target_bearing = bearing_deg(curr_lat, curr_lon, center_lat, center_lon)
            if angle_diff_deg(heading, target_bearing) <= self.cone_degrees:
                hits.append({
                    "zone_id": z_id,
                    "provider": prov,
                    "status": status,
                    "score": round(float(score), 1),
                    "distance_m": round(dist_m),
                    "confidence": confidence,
                    "visit_count": int(visits),
                    "bearing_deg": round(target_bearing, 1),
                    "heading_deg": round(heading, 1),
                    "center_lat": center_lat,
                    "center_lon": center_lon,
                })

        if not hits:
            return None
        hits.sort(key=lambda h: h["distance_m"])
        return hits[0]

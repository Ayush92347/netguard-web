"""Fixed NetGuard DB init, RAM-guarded 5-tier scoring, and safe cloud sync."""
import json
import sqlite3
import numpy as np
import pandas as pd
import requests
from config import (
    DB_PATH,
    CLOUD_API_URL,
    CLOUD_API_TOKEN,
    CLOUD_MIN_VISITS,
    OBFUSCATE_CLOUD_COORDS,
    check_ram_safe,
    ensure_data_dir,
)


def init_db(db_path=DB_PATH):
    ensure_data_dir()
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute("""
        CREATE TABLE IF NOT EXISTS raw_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT,
            Latitude REAL,
            Longitude REAL,
            Active_RSRP_dBm REAL,
            Active_RSRQ_dBm REAL,
            Active_rssi REAL,
            Active_Level_Bars REAL,
            Ping_latency TEXT,
            Packet_Loss_Pct REAL,
            NetworkType TEXT,
            Networkprovider TEXT,
            processed INTEGER DEFAULT 0
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS master_zone (
            zone_id TEXT,
            Networkprovider TEXT,
            zone_lat REAL,
            zone_lon REAL,
            visit_count INTEGER,
            reliable_score REAL,
            zone_status TEXT,
            confidence TEXT,
            last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            synced_to_aws INTEGER DEFAULT 0,
            PRIMARY KEY (zone_id, Networkprovider)
        )
    """)
    cur.execute("CREATE INDEX IF NOT EXISTS idx_zone_coords ON master_zone (zone_lat, zone_lon);")
    conn.commit()
    conn.close()
    print(f"Database initialized at {db_path}")


def score_and_sync_to_master(db_path=DB_PATH):
    safe, free_ratio = check_ram_safe()
    if not safe:
        print(f"RAM Guard paused aggregation (free={free_ratio * 100:.1f}% <= 25%).")
        return False

    conn = sqlite3.connect(db_path)
    raw_df = pd.read_sql_query("SELECT * FROM raw_logs WHERE processed = 0", conn)
    if raw_df.empty:
        conn.close()
        return True

    raw_ids = raw_df["id"].tolist()

    df = raw_df[
        raw_df["Latitude"].notna() & raw_df["Latitude"].between(-90, 90)
        & raw_df["Longitude"].notna() & raw_df["Longitude"].between(-180, 180)
        & raw_df["Active_RSRP_dBm"].notna() & raw_df["Active_RSRP_dBm"].between(-155, -30)
        & raw_df["Active_RSRQ_dBm"].notna() & raw_df["Active_RSRQ_dBm"].between(-34, -3)
        & raw_df["Active_rssi"].notna() & raw_df["Active_rssi"].between(-120, -30)
        & raw_df["Active_Level_Bars"].notna() & raw_df["Active_Level_Bars"].between(0, 5)
        & (
            (raw_df["Ping_latency"] == "TIMEOUT")
            | pd.to_numeric(raw_df["Ping_latency"], errors="coerce").between(1.0, 5000.0)
        )
        & raw_df["Packet_Loss_Pct"].notna() & raw_df["Packet_Loss_Pct"].between(0, 100)
    ].copy()

    if not df.empty:
        df["Networkprovider"] = df["Networkprovider"].fillna("Unknown")
        df["Ping_latency"] = pd.to_numeric(df["Ping_latency"].replace("TIMEOUT", 5000.0), errors="coerce")

        df["zone_lat"] = np.floor(df["Latitude"] * 1000) / 1000
        df["zone_lon"] = np.floor(df["Longitude"] * 1000) / 1000
        df["zone_id"] = df["zone_lat"].map(lambda v: f"{v:.3f}") + "_" + df["zone_lon"].map(lambda v: f"{v:.3f}")

        scale = [100, 80, 60, 40]
        df["rsrp_score"] = np.select(
            [df["Active_RSRP_dBm"] >= -85, df["Active_RSRP_dBm"] >= -95,
             df["Active_RSRP_dBm"] >= -105, df["Active_RSRP_dBm"] >= -115],
            scale, default=20,
        )
        df["rsrq_score"] = np.select(
            [df["Active_RSRQ_dBm"] >= -10, df["Active_RSRQ_dBm"] >= -14,
             df["Active_RSRQ_dBm"] >= -17, df["Active_RSRQ_dBm"] >= -20],
            scale, default=20,
        )
        df["ping_score"] = np.select(
            [df["Ping_latency"] < 40, df["Ping_latency"] < 80,
             df["Ping_latency"] < 150, df["Ping_latency"] < 300],
            scale, default=20,
        )
        df["loss_score"] = np.select(
            [df["Packet_Loss_Pct"] == 0, df["Packet_Loss_Pct"] <= 2,
             df["Packet_Loss_Pct"] <= 5, df["Packet_Loss_Pct"] <= 15],
            scale, default=20,
        )

        df["row_score"] = 0.25 * (df["rsrp_score"] + df["rsrq_score"] + df["ping_score"] + df["loss_score"])
        dead_mask = (df["Packet_Loss_Pct"] > 20) | (df["Ping_latency"] > 500)
        df.loc[dead_mask, "row_score"] = np.minimum(df.loc[dead_mask, "row_score"], 20.0)

        batch_zones = df.groupby(["zone_id", "Networkprovider", "zone_lat", "zone_lon"], as_index=False).agg(
            new_visits=("row_score", "count"),
            batch_score=("row_score", "median"),
        )

        cur = conn.cursor()
        for _, row in batch_zones.iterrows():
            cur.execute(
                "SELECT visit_count, reliable_score FROM master_zone WHERE zone_id = ? AND Networkprovider = ?",
                (row["zone_id"], row["Networkprovider"]),
            )
            existing = cur.fetchone()
            if existing:
                old_visits, old_score = existing
                total_visits = old_visits + int(row["new_visits"])
                final_score = round(((old_score * old_visits) + (row["batch_score"] * row["new_visits"])) / total_visits, 1)
            else:
                total_visits = int(row["new_visits"])
                final_score = round(float(row["batch_score"]), 1)

            status = (
                "Excellent" if final_score >= 85 else
                "Good" if final_score >= 70 else
                "Fair" if final_score >= 50 else
                "Poor" if final_score >= 35 else
                "Dead Zone"
            )
            confidence = "High (3+ visits)" if total_visits >= 3 else ("Medium (2 visits)" if total_visits == 2 else "Low (1 visit)")

            cur.execute(
                """
                INSERT INTO master_zone
                    (zone_id, Networkprovider, zone_lat, zone_lon, visit_count, reliable_score, zone_status, confidence, synced_to_aws)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
                ON CONFLICT(zone_id, Networkprovider) DO UPDATE SET
                    visit_count = excluded.visit_count,
                    reliable_score = excluded.reliable_score,
                    zone_status = excluded.zone_status,
                    confidence = excluded.confidence,
                    last_updated = CURRENT_TIMESTAMP,
                    synced_to_aws = 0
                """,
                (row["zone_id"], row["Networkprovider"], row["zone_lat"], row["zone_lon"],
                 total_visits, final_score, status, confidence),
            )

    # Batch processed update to stay below SQLite parameter limits
    cur = conn.cursor()
    for i in range(0, len(raw_ids), 500):
        chunk = raw_ids[i:i + 500]
        placeholders = ",".join("?" for _ in chunk)
        cur.execute(f"UPDATE raw_logs SET processed = 1 WHERE id IN ({placeholders})", chunk)
    conn.commit()
    conn.close()
    print(f"Synced {len(raw_ids)} raw rows into master_zone.")
    return True


def push_high_confidence_zones_to_cloud(local_db_path=DB_PATH):
    """FIX: Uses actual schema columns and marks synced_to_aws=1 instead of DELETE."""
    if not CLOUD_API_URL:
        print("Cloud sync skipped (set NETGUARD_CLOUD_URL env var to enable).")
        return 0

    conn = sqlite3.connect(local_db_path)
    cur = conn.cursor()
    cur.execute(
        """
        SELECT zone_id, zone_lat, zone_lon, Networkprovider, zone_status, reliable_score, visit_count
        FROM master_zone
        WHERE visit_count >= ? AND synced_to_aws = 0
        """,
        (CLOUD_MIN_VISITS,),
    )
    rows = cur.fetchall()
    if not rows:
        conn.close()
        print("No unsynced high-confidence zones ready for cloud upload.")
        return 0

    headers = {"Content-Type": "application/json"}
    if CLOUD_API_TOKEN:
        headers["Authorization"] = f"Bearer {CLOUD_API_TOKEN}"

    synced_keys = []
    for zone_id, lat, lon, provider, status, score, visits in rows:
        # Spatial minification: rounded 3-decimal grid cell (no user ID / exact timestamp)
        out_lat = round(float(lat), 3) if OBFUSCATE_CLOUD_COORDS else float(lat)
        out_lon = round(float(lon), 3) if OBFUSCATE_CLOUD_COORDS else float(lon)
        payload = {
            "zone_id": zone_id,
            "zone_lat": out_lat,
            "zone_lon": out_lon,
            "Networkprovider": provider,
            "zone_status": status,
            "reliable_score": score,
            "visit_count": visits,
        }
        try:
            resp = requests.post(CLOUD_API_URL, data=json.dumps(payload), headers=headers, timeout=10)
            if resp.status_code == 200:
                synced_keys.append((zone_id, provider))
            else:
                print(f"Cloud upload returned HTTP {resp.status_code}; pausing.")
                break
        except requests.RequestException as exc:
            print(f"Cloud upload deferred (offline or unreachable): {exc}")
            break

    for zone_id, provider in synced_keys:
        cur.execute(
            "UPDATE master_zone SET synced_to_aws = 1 WHERE zone_id = ? AND Networkprovider = ?",
            (zone_id, provider),
        )
    conn.commit()
    conn.close()
    print(f"Marked {len(synced_keys)} zones as synced_to_aws=1 (retained locally).")
    return len(synced_keys)


if __name__ == "__main__":
    init_db()
    score_and_sync_to_master()
    push_high_confidence_zones_to_cloud()

"""Fixed NetGuard background telemetry collector (Termux + SQLite WAL)."""
import json
import sqlite3
import subprocess
import time
from datetime import datetime
from config import (
    DB_PATH,
    POLLING_INTERVAL_S,
    MAX_STATIONARY_S,
    DISTANCE_THRESHOLD_M,
    AUTO_SYNC_BATCH,
    MIN_BATTERY_PCT,
    BATTERY_RETRY_WAIT_S,
    haversine_m,
)
from network_data_prediction import init_db, score_and_sync_to_master


def to_float_or_none(val):
    if val is None or val == "N/A":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def run_cmd(cmd_list, timeout=30):
    try:
        res = subprocess.run(cmd_list, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout)
        return res.stdout.strip()
    except Exception:
        return ""


def get_battery_level():
    raw = run_cmd(["termux-battery-status"], timeout=10)
    if raw:
        try:
            return int(json.loads(raw).get("percentage", 100))
        except (ValueError, TypeError, json.JSONDecodeError):
            pass
    return 100


def log_new_reading(row_dict, db_path=DB_PATH):
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute(
        """
        INSERT INTO raw_logs (
            timestamp, Latitude, Longitude, Active_RSRP_dBm, Active_RSRQ_dBm,
            Active_rssi, Active_Level_Bars, Ping_latency, Packet_Loss_Pct,
            NetworkType, Networkprovider, processed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        """,
        (
            row_dict["timestamp"],
            to_float_or_none(row_dict["Latitude"]),
            to_float_or_none(row_dict["Longitude"]),
            to_float_or_none(row_dict["Active_RSRP_dBm"]),
            to_float_or_none(row_dict["Active_RSRQ_dBm"]),
            to_float_or_none(row_dict["Active_rssi"]),
            to_float_or_none(row_dict["Active_Level_Bars"]),
            str(row_dict["Ping_latency"]),
            to_float_or_none(row_dict["Packet_Loss_Pct"]),
            str(row_dict["NetworkType"]),
            str(row_dict["Networkprovider"]),
        ),
    )
    cur.execute("DELETE FROM raw_logs WHERE processed = 1")
    cur.execute("DELETE FROM raw_logs WHERE Latitude IS NULL OR Longitude IS NULL")
    conn.commit()
    conn.close()


def collect_and_save_data(lat, lon):
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cell_raw = run_cmd(["termux-telephony-cellinfo"])
    dev_raw = run_cmd(["termux-telephony-deviceinfo"])
    rsrp = rsrq = level = rssi = net_type = provider = "N/A"

    try:
        cells = json.loads(cell_raw) if cell_raw else []
        dev = json.loads(dev_raw) if dev_raw else {}
        for tower in cells:
            if tower.get("registered") is True:
                rsrp = tower.get("rsrp", tower.get("ssRsrp", tower.get("dbm", "N/A")))
                rsrq = tower.get("rsrq", tower.get("ssRsrq", "N/A"))
                level = tower.get("level", "N/A")
                rssi = tower.get("rssi", "N/A")
                net_type = dev.get("network_type", tower.get("type", "N/A"))
                provider = dev.get("network_operator_name", "N/A")
                break
    except (ValueError, TypeError, json.JSONDecodeError):
        pass

    ping_raw = run_cmd(["ping", "-c", "4", "8.8.8.8"])
    ping_ms, packet_loss = "TIMEOUT", "100"
    for line in ping_raw.splitlines():
        if "packet loss" in line:
            try:
                packet_loss = line.split("%")[0].split()[-1]
            except IndexError:
                pass
        if "min/avg/max" in line and "=" in line:
            try:
                ping_ms = line.split("=")[1].split("/")[1].strip()
            except IndexError:
                pass

    log_new_reading({
        "timestamp": ts,
        "Latitude": lat,
        "Longitude": lon,
        "Active_RSRP_dBm": rsrp,
        "Active_RSRQ_dBm": rsrq,
        "Active_rssi": rssi,
        "Active_Level_Bars": level,
        "Ping_latency": ping_ms,
        "Packet_Loss_Pct": packet_loss,
        "NetworkType": net_type,
        "Networkprovider": provider,
    })

    conn = sqlite3.connect(DB_PATH)
    unprocessed = conn.execute("SELECT COUNT(*) FROM raw_logs WHERE processed = 0").fetchone()[0]
    conn.close()
    if unprocessed >= AUTO_SYNC_BATCH:
        score_and_sync_to_master(DB_PATH)
    print(f"[{ts}] Saved reading (RSRP={rsrp}, Ping={ping_ms}, Loss={packet_loss}%)")


if __name__ == "__main__":
    init_db(DB_PATH)
    run_cmd(["termux-wake-lock"], timeout=5)
    last_lat = last_lon = None
    last_saved_t = 0.0
    try:
        while True:
            batt = get_battery_level()
            if batt < MIN_BATTERY_PCT:
                print(f"Battery {batt}% < {MIN_BATTERY_PCT}%. Pausing for {BATTERY_RETRY_WAIT_S // 60} min...")
                run_cmd(["termux-wake-unlock"], timeout=5)
                time.sleep(BATTERY_RETRY_WAIT_S)
                run_cmd(["termux-wake-lock"], timeout=5)
                continue

            loc_raw = run_cmd(["termux-location", "-p", "gps", "-r", "once"])
            if not loc_raw or '"latitude"' not in loc_raw:
                loc_raw = run_cmd(["termux-location", "-p", "network", "-r", "once"])

            curr_lat = curr_lon = None
            if loc_raw:
                try:
                    data = json.loads(loc_raw)
                    curr_lat = data.get("latitude")
                    curr_lon = data.get("longitude")
                except json.JSONDecodeError:
                    pass

            if curr_lat is None or curr_lon is None:
                print("Waiting for location fix...")
                time.sleep(POLLING_INTERVAL_S)
                continue

            now = time.time()
            moved = float("inf") if last_lat is None else haversine_m(last_lat, last_lon, curr_lat, curr_lon)
            if moved > DISTANCE_THRESHOLD_M or (now - last_saved_t) > MAX_STATIONARY_S:
                collect_and_save_data(curr_lat, curr_lon)
                last_lat, last_lon, last_saved_t = curr_lat, curr_lon, now
            time.sleep(POLLING_INTERVAL_S)
    except KeyboardInterrupt:
        print("Collector stopped.")
    finally:
        run_cmd(["termux-wake-unlock"], timeout=5)

"""Fixed NetGuard live dead-zone predictor daemon (uses recovered lookaheadengine.py)."""
import json
import subprocess
import time
from config import DB_PATH, CHECK_INTERVAL_S, LOOKAHEAD_M, CONE_HALF_DEGREES, haversine_m
from lookaheadengine import LookAheadPredictor
from network_data_prediction import init_db


def get_live_gps():
    try:
        res = subprocess.run(
            ["termux-location", "-p", "gps", "-r", "once"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=15,
        )
        if res.stdout and '"latitude"' in res.stdout:
            data = json.loads(res.stdout)
            return data.get("latitude"), data.get("longitude")
    except Exception:
        pass
    return None, None


def get_current_provider():
    try:
        res = subprocess.run(
            ["termux-telephony-deviceinfo"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=10,
        )
        if res.stdout:
            return json.loads(res.stdout).get("network_operator_name")
    except Exception:
        pass
    return None


def send_android_alert(title, message):
    try:
        subprocess.run(
            [
                "termux-notification",
                "--id", "net_guard_alert",
                "--title", title,
                "--content", message,
                "--priority", "high",
                "--vibrate", "300,200,300",
            ],
            timeout=10,
        )
    except Exception as exc:
        print(f"Notification failed: {exc}")


if __name__ == "__main__":
    init_db(DB_PATH)
    predictor = LookAheadPredictor(db_path=DB_PATH, lookahead_m=LOOKAHEAD_M, cone_degrees=CONE_HALF_DEGREES)
    provider = get_current_provider()
    print(f"NetGuard Live Predictor started (provider={provider}, lookahead={LOOKAHEAD_M}m, cone=±{CONE_HALF_DEGREES}°)")

    prev_lat, prev_lon = get_live_gps()
    while prev_lat is None:
        print("Waiting for initial GPS lock...")
        time.sleep(5)
        prev_lat, prev_lon = get_live_gps()

    last_alert_zone = None
    try:
        while True:
            time.sleep(CHECK_INTERVAL_S)
            curr_lat, curr_lon = get_live_gps()
            if curr_lat is None:
                continue
            moved = haversine_m(prev_lat, prev_lon, curr_lat, curr_lon)
            if moved < 10:
                continue

            alert = predictor.check_ahead(prev_lat, prev_lon, curr_lat, curr_lon, provider=provider)
            if alert and alert["zone_id"] != last_alert_zone:
                title = f"WARNING: {alert['status']} Ahead ({alert['distance_m']}m)"
                msg = f"Signal drops to {alert['score']}% in {alert['distance_m']}m ({alert['confidence']})."
                print(f"ALERT: {title} -> {msg}")
                send_android_alert(title, msg)
                last_alert_zone = alert["zone_id"]
            elif not alert:
                last_alert_zone = None
            prev_lat, prev_lon = curr_lat, curr_lon
    except KeyboardInterrupt:
        print("Live predictor stopped.")

"""Fixed NetGuard performance logger (no shell=True, correct °C, logs monitor_ram_mb)."""
import json
import os
import subprocess
import time
from datetime import datetime
from config import PERF_CSV, ensure_data_dir


def get_process_ram_mb(script_name):
    """Safely scans /proc/<pid>/cmdline without shell=True or grep."""
    total_kb = 0
    try:
        for pid in os.listdir("/proc"):
            if not pid.isdigit():
                continue
            try:
                with open(f"/proc/{pid}/cmdline", "rb") as f:
                    cmdline = f.read().decode("utf-8", errors="ignore")
                if script_name not in cmdline:
                    continue
                with open(f"/proc/{pid}/status", "r", encoding="utf-8") as f:
                    for line in f:
                        if line.startswith("VmRSS:"):
                            total_kb += int(line.split()[1])
                            break
            except OSError:
                continue
    except OSError:
        return 0.0
    return round(total_kb / 1024.0, 2)


def get_perf_stats():
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    batt_pct = ""
    batt_temp_c = ""
    try:
        raw = subprocess.run(["termux-battery-status"], stdout=subprocess.PIPE, text=True, timeout=5).stdout
        data = json.loads(raw)
        if "percentage" in data:
            batt_pct = data["percentage"]
        if "temperature" in data:
            # FIX: Termux already reports temperature in °C (do NOT divide by 10.0)
            batt_temp_c = round(float(data["temperature"]), 1)
    except Exception:
        # Leave blank instead of injecting fake 100% / 0.0°C glitch rows
        pass

    collector_ram = get_process_ram_mb("network_data_collector.py")
    guard_ram = get_process_ram_mb("live_deadzone_predictor.py")  # FIX: actual filename
    monitor_ram = get_process_ram_mb("monitorAgent.py")
    total_ram = round(collector_ram + guard_ram + monitor_ram, 2)

    return [ts, batt_pct, batt_temp_c, collector_ram, guard_ram, monitor_ram, total_ram]


if __name__ == "__main__":
    ensure_data_dir()
    if not os.path.exists(PERF_CSV):
        with open(PERF_CSV, "w", encoding="utf-8") as f:
            f.write("timestamp,battery_pct,battery_temp_c,collector_ram_mb,guard_ram_mb,monitor_ram_mb,netguard_total_ram_mb\n")

    print(f"Monitoring NetGuard processes -> {PERF_CSV}")
    while True:
        row = get_perf_stats()
        with open(PERF_CSV, "a", encoding="utf-8") as f:
            f.write(",".join(map(str, row)) + "\n")
        print(f"[{row[0]}] Total={row[-1]}MB (collector={row[3]}, guard={row[4]}, monitor={row[5]})")
        time.sleep(600)

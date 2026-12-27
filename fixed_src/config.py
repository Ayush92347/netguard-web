"""Shared configuration, math utilities, and RAM Guard for NetGuard."""
import math
import os

DATA_DIR = os.path.expanduser(os.environ.get("NETGUARD_DATA_DIR", "~/networkpredict"))
DB_PATH = os.environ.get("NETGUARD_DB_PATH", os.path.join(DATA_DIR, "network_intel.db"))
PERF_CSV = os.path.join(DATA_DIR, "netguard_perf_log.csv")
OUTPUT_MAP_HTML = os.path.join(DATA_DIR, "netguard_coverage_map.html")

# Cloud sync (externalized; no hardcoded private IP)
CLOUD_API_URL = os.environ.get("NETGUARD_CLOUD_URL", "")
CLOUD_API_TOKEN = os.environ.get("NETGUARD_CLOUD_TOKEN", "")
CLOUD_MIN_VISITS = int(os.environ.get("NETGUARD_CLOUD_MIN_VISITS", "10"))
OBFUSCATE_CLOUD_COORDS = os.environ.get("NETGUARD_OBFUSCATE", "1") == "1"

# Collector & predictor defaults
POLLING_INTERVAL_S = 60
MAX_STATIONARY_S = 300
DISTANCE_THRESHOLD_M = 50
AUTO_SYNC_BATCH = 50
MIN_BATTERY_PCT = 15
BATTERY_RETRY_WAIT_S = 900  # 15 minutes (matches Architecture_Diagram.png)
RAM_MIN_FREE_RATIO = 0.25   # >25% free (matches Technical_Design.pdf §2.3)

LOOKAHEAD_M = 500
CONE_HALF_DEGREES = 45
CHECK_INTERVAL_S = 10

STATUS_COLORS = {
    "Excellent": "#10b981",
    "Good": "#3b82f6",
    "Fair": "#f59e0b",
    "Poor": "#f97316",
    "Dead Zone": "#ef4444",
}

def ensure_data_dir():
    os.makedirs(DATA_DIR, exist_ok=True)

def haversine_m(lat1, lon1, lat2, lon2):
    """Great-circle distance in metres between two WGS84 coordinates."""
    r = 6371000.0
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    dp = math.radians(float(lat2) - float(lat1))
    dl = math.radians(float(lon2) - float(lon1))
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(a))

def bearing_deg(lat1, lon1, lat2, lon2):
    """Initial compass bearing (0-360°) from point 1 to point 2."""
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    dl = math.radians(float(lon2) - float(lon1))
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0

def angle_diff_deg(a, b):
    """Smallest absolute angular difference (0-180°) between two bearings."""
    return abs(((b - a + 540.0) % 360.0) - 180.0)

def check_ram_safe(min_free_ratio=RAM_MIN_FREE_RATIO):
    """
    RAM Guard (Technical_Design.pdf §2.3): reads /proc/meminfo on Linux/Termux.
    Returns (is_safe: bool, free_ratio: float).
    """
    try:
        meminfo = {}
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                parts = line.split()
                if len(parts) >= 2:
                    meminfo[parts[0].rstrip(":")] = int(parts[1])
        total = meminfo.get("MemTotal", 0)
        avail = meminfo.get("MemAvailable", meminfo.get("MemFree", 0))
        if total > 0:
            ratio = avail / total
            return (ratio > min_free_ratio, round(ratio, 3))
    except OSError:
        pass
    return (True, 1.0)

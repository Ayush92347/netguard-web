"""Fixed NetGuard interactive Folium coverage map generator."""
import html
import os
import sqlite3
import folium
from config import DB_PATH, OUTPUT_MAP_HTML, STATUS_COLORS


def build_interactive_map(db_path=DB_PATH, output_html=OUTPUT_MAP_HTML):
    if not os.path.exists(db_path):
        raise FileNotFoundError(f"Database not found at {db_path}")

    conn = sqlite3.connect(db_path)
    try:
        zones = conn.execute(
            "SELECT zone_lat, zone_lon, visit_count, Networkprovider, zone_status, reliable_score FROM master_zone"
        ).fetchall()
    finally:
        conn.close()

    if not zones:
        print("No master_zone records to plot yet.")
        return

    # FIX: Center map on average coordinates & offset each circle by +0.0005° to grid center
    avg_lat = sum(z[0] + 0.0005 for z in zones) / len(zones)
    avg_lon = sum(z[1] + 0.0005 for z in zones) / len(zones)
    net_map = folium.Map(location=[avg_lat, avg_lon], zoom_start=12, control_scale=True)

    for lat, lon, visits, provider, status, score in zones:
        status_clean = str(status or "").strip()
        color = STATUS_COLORS.get(status_clean, "#94a3b8")
        safe_prov = html.escape(str(provider or "Unknown"))
        safe_status = html.escape(status_clean or "Unknown")

        popup_html = (
            f'<div style="font-family:Inter,sans-serif;width:200px;font-size:12px;line-height:1.45;">'
            f'<b style="color:{color};font-size:13px;">{safe_status.upper()}</b><br>'
            f'<b>Grid Box:</b> {lat:.3f}, {lon:.3f}<br>'
            f'<b>Score:</b> {score}<br>'
            f'<b>Visits:</b> {int(visits)}<br>'
            f'<b>Provider:</b> {safe_prov}</div>'
        )
        folium.Circle(
            location=[lat + 0.0005, lon + 0.0005],
            radius=60,
            color=color,
            fill=True,
            fill_color=color,
            fill_opacity=0.4,
            popup=folium.Popup(popup_html, max_width=240),
        ).add_to(net_map)

    net_map.save(output_html)
    print(f"Saved fixed coverage map ({len(zones)} zones) to {output_html}")


if __name__ == "__main__":
    build_interactive_map()

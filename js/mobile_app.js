/* NetGuard Installable Mobile PWA — Live GPS, Radar, Alerts & Offline DB */
(function () {
  const STORE_CUSTOM_ZONES = 'netguard_custom_zones_v1';
  const STORE_LOGS = 'netguard_recorded_logs_v1';
  const STORE_ALERTS = 'netguard_alerts_v1';

  // Persistent local database
  let customZones = loadJson(STORE_CUSTOM_ZONES, []);
  let recordedLogs = loadJson(STORE_LOGS, []);
  let alertLog = loadJson(STORE_ALERTS, []);
  const baseZones = window.NETGUARD_ZONES || [];

  // Runtime state
  let mode = 'demo'; // 'demo' | 'gps'
  let running = false;
  let demoTimer = null;
  let gpsWatchId = null;
  let pingTimer = null;
  let demoIdx = 0;

  let currLat = 13.0237;
  let currLon = 77.7136;
  let prevLat = null;
  let prevLon = null;
  let currHeading = 45;
  let currSpeedKmh = 0;
  let lastAlertKey = null;
  let lastAlertTs = 0;

  // Map handles
  let appMap = null;
  let appZoneLayer = null;
  let appSimLayer = null;
  let appMapReady = false;
  let deferredPrompt = null;

  function loadJson(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  function allZones() {
    return baseZones.concat(customZones);
  }

  function toast(msg) {
    const el = document.getElementById('appToast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2500);
  }

  // Math utilities (matches fixed_src/config.py)
  function haversineM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const rad = d => (d * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function bearingDeg(lat1, lon1, lat2, lon2) {
    const rad = d => (d * Math.PI) / 180;
    const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
    const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }
  function angleDiff(a, b) {
    return Math.abs(((b - a + 540) % 360) - 180);
  }
  function destPoint(lat, lon, brngDeg, distM) {
    const R = 6371000;
    const rad = d => (d * Math.PI) / 180;
    const deg = r => (r * 180) / Math.PI;
    const b = rad(brngDeg), la1 = rad(lat), lo1 = rad(lon), dr = distM / R;
    const la2 = Math.asin(Math.sin(la1) * Math.cos(dr) + Math.cos(la1) * Math.sin(dr) * Math.cos(b));
    const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(la1), Math.cos(dr) - Math.sin(la1) * Math.sin(la2));
    return [deg(la2), deg(lo2)];
  }
  function zoneKey(lat, lon) {
    const zLat = Math.floor(lat * 1000) / 1000;
    const zLon = Math.floor(lon * 1000) / 1000;
    return { zLat, zLon, id: `${zLat.toFixed(3)}_${zLon.toFixed(3)}` };
  }
  function statusColor(status) {
    return {
      'Excellent': '#10b981',
      'Good': '#3b82f6',
      'Fair': '#f59e0b',
      'Poor': '#f97316',
      'Dead Zone': '#ef4444'
    }[status] || '#94a3b8';
  }
  function getSettings() {
    return {
      lookaheadM: parseInt(document.getElementById('setLookahead').value, 10),
      coneHalf: parseInt(document.getElementById('setCone').value, 10),
      provider: document.getElementById('setProvider').value,
      sound: document.getElementById('setSound').checked,
      vibrate: document.getElementById('setVibrate').checked,
      livePing: document.getElementById('setLivePing').checked
    };
  }

  // Synthesized Web Audio chime (zero external MP3 needed)
  function playAlertTone(isDead) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isDead ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(isDead ? 880 : 620, ctx.currentTime);
      osc.frequency.setValueAtTime(isDead ? 660 : 520, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.38);
    } catch {}
  }

  function triggerAlert(hit, manual = false) {
    const cfg = getSettings();
    const isDead = hit.status === 'Dead Zone';
    const title = `⚠ ${hit.status} Ahead (${hit.distance_m}m)`;
    const body = `Signal drops to ~${hit.score}% in ${hit.distance_m}m (${hit.confidence}) • ${hit.provider.toUpperCase()}`;

    const banner = document.getElementById('alertBanner');
    banner.className = isDead ? 'alert-banner show' : 'alert-banner show poor';
    document.getElementById('alertTitle').textContent = title;
    document.getElementById('alertBody').textContent = body;

    const pill = document.getElementById('guardStatusPill');
    pill.className = 'status-pill alert';
    pill.textContent = isDead ? 'DEAD AHEAD' : 'POOR AHEAD';

    if (cfg.vibrate && navigator.vibrate) {
      navigator.vibrate([300, 150, 300]);
    }
    if (cfg.sound) playAlertTone(isDead);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification(title, { body, icon: 'assets/icon.svg' }); } catch {}
    }

    if (!manual) {
      alertLog.unshift({
        time: new Date().toLocaleTimeString(),
        title,
        body,
        status: hit.status,
        zoneId: hit.zone_id
      });
      if (alertLog.length > 60) alertLog.pop();
      saveJson(STORE_ALERTS, alertLog);
      renderAlerts();
      renderLogbook();
    }
  }

  function clearBanner() {
    document.getElementById('alertBanner').classList.remove('show');
    const pill = document.getElementById('guardStatusPill');
    if (running) {
      pill.className = 'status-pill armed';
      pill.textContent = mode === 'gps' ? 'GPS ARMED' : 'DEMO LIVE';
    } else {
      pill.className = 'status-pill';
      pill.textContent = 'IDLE';
    }
  }

  // Look-Ahead Engine check (JS port of fixed_src/lookaheadengine.py)
  function checkAhead(lat, lon, heading) {
    const cfg = getSettings();
    const hits = [];
    for (const z of allZones()) {
      if (z.status !== 'Dead Zone' && z.status !== 'Poor') continue;
      if (cfg.provider !== 'ALL' && String(z.provider).toLowerCase() !== cfg.provider.toLowerCase()) continue;
      const cLat = z.lat + 0.0005;
      const cLon = z.lon + 0.0005;
      const d = haversineM(lat, lon, cLat, cLon);
      if (d > cfg.lookaheadM) continue;
      const b = bearingDeg(lat, lon, cLat, cLon);
      if (angleDiff(heading, b) <= cfg.coneHalf) {
        hits.push({
          zone_id: `${z.lat.toFixed(3)}_${z.lon.toFixed(3)}`,
          status: z.status,
          provider: z.provider,
          score: z.status === 'Dead Zone' ? 20 : 40,
          distance_m: Math.round(d),
          confidence: z.visits >= 3 ? 'High (3+ visits)' : (z.visits === 2 ? 'Medium (2 visits)' : 'Low (1 visit)'),
          bearing: b,
          cLat,
          cLon
        });
      }
    }
    hits.sort((a, b) => a.distance_m - b.distance_m);
    return hits;
  }

  // Update Polar Radar SVG
  function renderRadar(hits) {
    const cfg = getSettings();
    const cx = 140, cy = 140, maxR = 120;
    const coneRad = (cfg.coneHalf * Math.PI) / 180;
    const x1 = cx + Math.sin(-coneRad) * maxR;
    const y1 = cy - Math.cos(-coneRad) * maxR;
    const x2 = cx + Math.sin(coneRad) * maxR;
    const y2 = cy - Math.cos(coneRad) * maxR;
    const largeArc = cfg.coneHalf * 2 > 180 ? 1 : 0;
    document.getElementById('radarCone').setAttribute(
      'd',
      `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${maxR} ${maxR} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`
    );
    document.getElementById('radarCone').setAttribute('stroke', hits.length ? '#ef4444' : '#38bdf8');
    document.getElementById('radarCone').setAttribute('fill', hits.length ? 'rgba(239,68,68,0.22)' : 'rgba(56,189,248,0.2)');
    document.getElementById('radarRangeLbl').textContent = `${cfg.lookaheadM}m`;
    document.getElementById('radConeInfo').textContent = `±${cfg.coneHalf}° • ${cfg.lookaheadM}m`;
    document.getElementById('radCoords').textContent = `${currLat.toFixed(4)}, ${currLon.toFixed(4)}`;

    // Plot nearby zones within lookaheadM * 1.1
    const blipsEl = document.getElementById('radarBlips');
    const maxDist = cfg.lookaheadM * 1.15;
    let svg = '';
    for (const z of allZones()) {
      const cLat = z.lat + 0.0005;
      const cLon = z.lon + 0.0005;
      const d = haversineM(currLat, currLon, cLat, cLon);
      if (d > maxDist) continue;
      const relDeg = ((bearingDeg(currLat, currLon, cLat, cLon) - currHeading) + 360) % 360;
      const relRad = (relDeg * Math.PI) / 180;
      const r = (d / maxDist) * maxR;
      const bx = cx + Math.sin(relRad) * r;
      const by = cy - Math.cos(relRad) * r;
      const isBad = z.status === 'Dead Zone' || z.status === 'Poor';
      const col = statusColor(z.status);
      svg += `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${isBad ? 5.5 : 3.2}" fill="${col}" fill-opacity="${isBad ? 0.95 : 0.65}" ${z.custom ? 'stroke="#fff" stroke-width="1.5"' : ''}/>`;
    }
    blipsEl.innerHTML = svg;
  }

  function updateTelemetryUI(t) {
    const z = zoneKey(currLat, currLon);
    document.getElementById('tilePing').textContent = t.ping != null ? `${Math.round(t.ping)} ms` : '-- ms';
    document.getElementById('tileLoss').textContent = `Loss: ${t.loss ?? 0}%`;
    document.getElementById('tileSignal').textContent = t.signalText || '--';
    document.getElementById('tileCarrier').textContent = t.carrier || 'Carrier: --';
    document.getElementById('tileHeading').textContent = `${Math.round(currHeading)}°`;
    document.getElementById('tileSpeed').textContent = `${Math.round(currSpeedKmh)} km/h`;
    document.getElementById('tileZone').textContent = z.id;
    document.getElementById('tileAcc').textContent = t.acc != null ? `Acc: ±${Math.round(t.acc)}m` : 'Acc: demo';

    const col = statusColor(t.status);
    document.getElementById('currScoreText').textContent = `${t.score != null ? t.score + ' / 100' : t.status}`;
    const badge = document.getElementById('currHealthBadge');
    badge.textContent = t.status.toUpperCase();
    badge.style.color = col;
    badge.style.borderColor = col;
    badge.style.background = `${col}22`;
  }

  function recordReading(t) {
    const z = zoneKey(currLat, currLon);
    recordedLogs.unshift({
      ts: new Date().toISOString().replace('T', ' ').slice(0, 19),
      lat: +currLat.toFixed(6),
      lon: +currLon.toFixed(6),
      zoneId: z.id,
      carrier: t.carrierRaw || 'web',
      signal: t.signalText || 'N/A',
      ping: t.ping != null ? Math.round(t.ping) : 0,
      loss: t.loss ?? 0,
      score: t.score ?? 0,
      status: t.status
    });
    if (recordedLogs.length > 500) recordedLogs.pop();
    saveJson(STORE_LOGS, recordedLogs);
    renderLogbook();
  }

  function stepPosition(lat, lon, telemetry) {
    if (prevLat != null) {
      const moved = haversineM(prevLat, prevLon, lat, lon);
      if (moved >= 5) {
        currHeading = bearingDeg(prevLat, prevLon, lat, lon);
      }
    }
    currLat = lat;
    currLon = lon;
    prevLat = lat;
    prevLon = lon;

    updateTelemetryUI(telemetry);
    const hits = checkAhead(currLat, currLon, currHeading);
    renderRadar(hits);
    updateMapOverlay(hits);

    const now = Date.now();
    if (hits.length > 0) {
      const nearest = hits[0];
      if (nearest.zone_id !== lastAlertKey || now - lastAlertTs > 25000) {
        triggerAlert(nearest);
        lastAlertKey = nearest.zone_id;
        lastAlertTs = now;
      }
    } else {
      lastAlertKey = null;
      clearBanner();
    }
  }

  // Real HTTP RTT probe for Live GPS Mode (works on local server AND GitHub Pages)
  async function measureLivePing() {
    const t0 = performance.now();
    try {
      const resp = await fetch(`./assets/icon.svg?t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
      if (!resp.ok) return { ping: 5000, loss: 100 };
      return { ping: Math.max(1, performance.now() - t0), loss: 0 };
    } catch {
      return { ping: 5000, loss: 100 };
    }
  }

  function scoreFromPingConn(ping, loss) {
    const pg = ping < 40 ? 100 : ping < 80 ? 80 : ping < 150 ? 60 : ping < 300 ? 40 : 20;
    const ls = loss === 0 ? 100 : loss <= 2 ? 80 : loss <= 5 ? 60 : loss <= 15 ? 40 : 20;
    let score = Math.round((pg + ls) / 2);
    if (loss > 20 || ping > 500) score = Math.min(score, 20);
    const status = score >= 85 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Fair' : score >= 35 ? 'Poor' : 'Dead Zone';
    return { score, status };
  }

  function startDemoDrive() {
    const sess = document.getElementById('demoRouteSelect').value;
    const pts = (window.NETGUARD_TELEMETRY || []).filter(r => r.session === sess);
    if (!pts.length) { toast('Route has no points.'); return; }
    demoIdx = 0;
    prevLat = null;
    const tick = () => {
      if (demoIdx >= pts.length) {
        demoIdx = 0;
        toast('Route finished — looping demo drive.');
      }
      const p = pts[demoIdx];
      currSpeedKmh = demoIdx > 0 ? 48 + Math.round(Math.random() * 14) : 0;
      const t = {
        ping: p.ping,
        loss: p.loss,
        signalText: `${p.rsrp} dBm`,
        carrier: `${p.provider} (${p.netType})`,
        carrierRaw: p.provider,
        acc: p.acc,
        score: p.score,
        status: p.label
      };
      stepPosition(p.lat, p.lon, t);
      if (demoIdx % 2 === 0) recordReading(t);
      if (appMap && appMapReady) appMap.panTo([p.lat, p.lon], { animate: true, duration: 0.4 });
      demoIdx++;
    };
    tick();
    demoTimer = setInterval(tick, 1100);
  }

  function startLiveGps() {
    if (!navigator.geolocation) {
      toast('Geolocation is not supported in this browser.');
      stopGuard();
      return;
    }
    const handlePos = async (pos) => {
      const { latitude, longitude, accuracy, heading, speed } = pos.coords;
      if (heading != null && !Number.isNaN(heading)) currHeading = heading;
      currSpeedKmh = speed != null && !Number.isNaN(speed) ? speed * 3.6 : 0;

      const conn = navigator.connection || {};
      const pingInfo = getSettings().livePing ? await measureLivePing() : { ping: conn.rtt || 50, loss: 0 };
      const { score, status } = scoreFromPingConn(pingInfo.ping, pingInfo.loss);
      const t = {
        ping: pingInfo.ping,
        loss: pingInfo.loss,
        signalText: conn.downlink ? `${conn.downlink} Mbps` : (conn.effectiveType || 'Online'),
        carrier: conn.effectiveType ? `Net: ${conn.effectiveType.toUpperCase()}` : 'Device Network',
        carrierRaw: conn.effectiveType || 'device',
        acc: accuracy,
        score,
        status
      };
      stepPosition(latitude, longitude, t);
      recordReading(t);
    };

    gpsWatchId = navigator.geolocation.watchPosition(
      handlePos,
      (err) => toast(`GPS error: ${err.message}. Try Demo Drive mode.`),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    pingTimer = setInterval(async () => {
      if (!running || mode !== 'gps') return;
      const p = await measureLivePing();
      document.getElementById('tilePing').textContent = `${Math.round(p.ping)} ms`;
    }, 10000);
  }

  function startGuard() {
    running = true;
    const btn = document.getElementById('btnToggleGuard');
    btn.classList.add('running');
    btn.textContent = '■ STOP NETGUARD';
    clearBanner();
    if (mode === 'demo') startDemoDrive();
    else startLiveGps();
    toast(`NetGuard armed (${mode === 'demo' ? 'Demo Drive' : 'Live GPS'})`);
  }

  function stopGuard() {
    running = false;
    if (demoTimer) { clearInterval(demoTimer); demoTimer = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (gpsWatchId != null) { navigator.geolocation.clearWatch(gpsWatchId); gpsWatchId = null; }
    const btn = document.getElementById('btnToggleGuard');
    btn.classList.remove('running');
    btn.textContent = '▶ START NETGUARD';
    clearBanner();
  }

  // Drop Manual Dead-Zone Pin (offline persistent!)
  document.getElementById('btnReportDeadZone').addEventListener('click', () => {
    const z = zoneKey(currLat, currLon);
    const prov = document.getElementById('setProvider').value === 'ALL' ? 'custom' : document.getElementById('setProvider').value;
    const existing = customZones.find(c => c.lat === z.zLat && c.lon === z.zLon);
    if (existing) {
      existing.visits += 1;
    } else {
      customZones.push({
        lat: z.zLat,
        lon: z.zLon,
        visits: 1,
        provider: prov,
        status: 'Dead Zone',
        origColor: 'red',
        custom: true
      });
    }
    saveJson(STORE_CUSTOM_ZONES, customZones);
    renderAppZones();
    renderRadar(checkAhead(currLat, currLon, currHeading));
    renderLogbook();
    toast(`Dead Zone pinned at ${z.id} (saved offline!)`);
  });

  // Map View
  function initAppMap() {
    if (appMapReady) {
      setTimeout(() => appMap.invalidateSize(), 120);
      return;
    }
    appMapReady = true;
    appMap = L.map('appMap', { center: [currLat, currLon], zoom: 12, preferCanvas: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19
    }).addTo(appMap);
    appZoneLayer = L.layerGroup().addTo(appMap);
    appSimLayer = L.layerGroup().addTo(appMap);
    renderAppZones();
    updateMapOverlay(checkAhead(currLat, currLon, currHeading));
    setTimeout(() => appMap.invalidateSize(), 160);
  }

  function renderAppZones() {
    if (!appZoneLayer) return;
    appZoneLayer.clearLayers();
    const zs = allZones();
    document.getElementById('appMapZoneBadge').textContent = `${zs.length} zones`;
    zs.forEach(z => {
      const col = statusColor(z.status);
      L.circle([z.lat + 0.0005, z.lon + 0.0005], {
        radius: z.status === 'Dead Zone' ? 75 : 58,
        color: z.custom ? '#ffffff' : col,
        weight: z.custom ? 2.6 : 1.2,
        fillColor: col,
        fillOpacity: z.status === 'Dead Zone' ? 0.52 : 0.35
      }).bindPopup(`<b>${z.status}</b>${z.custom ? ' (User Pin)' : ''}<br>Zone: ${z.lat.toFixed(3)}, ${z.lon.toFixed(3)}<br>Visits: ${z.visits} • ${z.provider}`).addTo(appZoneLayer);
    });
  }

  function updateMapOverlay(hits) {
    if (!appSimLayer) return;
    appSimLayer.clearLayers();
    const cfg = getSettings();
    const conePts = [[currLat, currLon]];
    for (let i = 0; i <= 16; i++) {
      const a = currHeading - cfg.coneHalf + (2 * cfg.coneHalf * i) / 16;
      conePts.push(destPoint(currLat, currLon, a, cfg.lookaheadM));
    }
    conePts.push([currLat, currLon]);
    const col = hits.length ? '#ef4444' : '#38bdf8';
    L.polygon(conePts, { color: col, weight: 1.8, dashArray: '4 3', fillColor: col, fillOpacity: 0.18, interactive: false }).addTo(appSimLayer);
    L.circleMarker([currLat, currLon], { radius: 8, color: '#fff', weight: 2.5, fillColor: '#0ea5e9', fillOpacity: 1 }).addTo(appSimLayer);
  }

  // Logbook + Export
  function renderAlerts() {
    document.getElementById('driveAlertCount').textContent = `${alertLog.length} alert${alertLog.length === 1 ? '' : 's'}`;
    if (!alertLog.length) {
      document.getElementById('driveAlertList').innerHTML = `<div class="muted">No alerts triggered yet. Tap <strong>START NETGUARD</strong> above to begin live prediction.</div>`;
      return;
    }
    document.getElementById('driveAlertList').innerHTML = alertLog.slice(0, 20).map(a => `
      <div class="alert-item ${a.status === 'Poor' ? 'poor' : ''}">
        <strong>${a.title}</strong> <span class="muted mono">${a.time}</span>
        <div class="muted" style="color:#cbd5e1;">${a.body}</div>
      </div>
    `).join('');
  }

  function renderLogbook() {
    document.getElementById('logTotalZones').textContent = allZones().length;
    document.getElementById('logCustomZones').textContent = customZones.length;
    document.getElementById('logReadings').textContent = recordedLogs.length;
    document.getElementById('logAlerts').textContent = alertLog.length;
    document.getElementById('logTableMeta').textContent = `${recordedLogs.length} rows`;

    if (!recordedLogs.length) {
      document.getElementById('logTableBody').innerHTML = `<tr><td colspan="7" class="muted">Start NetGuard to record live readings.</td></tr>`;
      return;
    }
    document.getElementById('logTableBody').innerHTML = recordedLogs.slice(0, 80).map(r => `
      <tr>
        <td class="mono">${r.ts.slice(11)}</td>
        <td class="mono">${r.zoneId}</td>
        <td>${r.carrier}</td>
        <td class="mono">${r.signal}</td>
        <td class="mono">${r.ping}ms</td>
        <td class="mono"><strong>${r.score}</strong></td>
        <td style="color:${statusColor(r.status)};font-weight:700;">${r.status}</td>
      </tr>
    `).join('');
  }

  function downloadFile(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  document.getElementById('btnExportCsv').addEventListener('click', () => {
    const header = 'timestamp,Latitude,Longitude,zone_id,Networkprovider,Signal,Ping_latency,Packet_Loss_Pct,connectivity_score,connectivity_label\n';
    const body = recordedLogs.map(r => `${r.ts},${r.lat},${r.lon},${r.zoneId},${r.carrier},${r.signal},${r.ping},${r.loss},${r.score},${r.status}`).join('\n');
    downloadFile('netguard_app_logs.csv', header + body, 'text/csv');
    toast(`Exported ${recordedLogs.length} readings to CSV.`);
  });

  document.getElementById('btnExportGeoJson').addEventListener('click', () => {
    const fc = {
      type: 'FeatureCollection',
      features: allZones().map(z => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [z.lon + 0.0005, z.lat + 0.0005] },
        properties: { status: z.status, provider: z.provider, visits: z.visits, custom: !!z.custom }
      }))
    };
    downloadFile('netguard_zones.geojson', JSON.stringify(fc, null, 2), 'application/geo+json');
    toast(`Exported ${fc.features.length} zones to GeoJSON.`);
  });

  document.getElementById('btnClearLocal').addEventListener('click', () => {
    customZones = [];
    recordedLogs = [];
    alertLog = [];
    saveJson(STORE_CUSTOM_ZONES, []);
    saveJson(STORE_LOGS, []);
    saveJson(STORE_ALERTS, []);
    renderAppZones();
    renderAlerts();
    renderLogbook();
    renderRadar(checkAhead(currLat, currLon, currHeading));
    toast('Cleared local logs, alerts & custom pins.');
  });

  // View Switching
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.view').forEach(sec => sec.classList.toggle('active', sec.id === 'view-' + v));
      if (v === 'map') initAppMap();
      if (v === 'logbook') renderLogbook();
    });
  });

  // Mode buttons
  document.getElementById('modeDemoBtn').addEventListener('click', () => {
    mode = 'demo';
    document.getElementById('modeDemoBtn').classList.add('active');
    document.getElementById('modeGpsBtn').classList.remove('active');
    document.getElementById('demoRouteBox').style.display = 'block';
    if (running) { stopGuard(); startGuard(); }
  });
  document.getElementById('modeGpsBtn').addEventListener('click', () => {
    mode = 'gps';
    document.getElementById('modeGpsBtn').classList.add('active');
    document.getElementById('modeDemoBtn').classList.remove('active');
    document.getElementById('demoRouteBox').style.display = 'none';
    if (running) { stopGuard(); startGuard(); }
  });

  document.getElementById('btnToggleGuard').addEventListener('click', () => {
    if (running) stopGuard(); else startGuard();
  });
  document.getElementById('btnDismissAlert').addEventListener('click', clearBanner);
  document.getElementById('demoRouteSelect').addEventListener('change', () => {
    if (running && mode === 'demo') { stopGuard(); startGuard(); }
  });

  // Map buttons
  document.getElementById('appMapCenter').addEventListener('click', () => {
    if (appMap) appMap.setView([currLat, currLon], 14);
  });
  document.getElementById('appMapDeadCluster').addEventListener('click', () => {
    if (appMap) appMap.setView([13.5745, 78.331], 14);
  });
  document.getElementById('appMapFit').addEventListener('click', () => {
    if (appMap) appMap.fitBounds([[12.79, 77.37], [13.61, 78.37]], { padding: [20, 20] });
  });

  // Settings
  ['setLookahead', 'setCone'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => {
      document.getElementById('setLookLbl').textContent = `${document.getElementById('setLookahead').value} m`;
      document.getElementById('setConeLbl').textContent = `±${document.getElementById('setCone').value}°`;
      const hits = checkAhead(currLat, currLon, currHeading);
      renderRadar(hits);
      updateMapOverlay(hits);
    });
  });

  document.getElementById('btnReqNotif').addEventListener('click', async () => {
    if (!('Notification' in window)) { toast('Notifications not supported here.'); return; }
    const p = await Notification.requestPermission();
    toast(`Notifications: ${p}`);
    document.getElementById('btnReqNotif').textContent = p === 'granted' ? 'Enabled ✓' : 'Enable';
  });

  document.getElementById('btnTestAlert').addEventListener('click', () => {
    triggerAlert({
      zone_id: '13.573_78.335',
      status: 'Dead Zone',
      score: 20,
      distance_m: 340,
      confidence: 'High (3+ visits)',
      provider: 'airtel'
    }, true);
    toast('Test Dead-Zone Alert fired!');
  });

  // Hardware Battery & RAM Guards
  if (navigator.getBattery) {
    navigator.getBattery().then(batt => {
      const upd = () => {
        const pct = Math.round(batt.level * 100);
        document.getElementById('battPill').textContent = `🔋 ${pct}%`;
        document.getElementById('hwBatt').textContent = `${pct}%`;
        document.getElementById('hwBattNote').textContent = pct < 15 ? '⚠ Low battery — auto-pause recommended' : (batt.charging ? 'Charging • OK' : 'Healthy (>15%)');
      };
      upd();
      batt.addEventListener('levelchange', upd);
      batt.addEventListener('chargingchange', upd);
    }).catch(() => {});
  }
  if (navigator.deviceMemory) {
    document.getElementById('hwRam').textContent = `${navigator.deviceMemory} GB`;
    document.getElementById('hwRamNote').textContent = 'Device RAM reported (Guard OK)';
  } else if (performance && performance.memory) {
    const mb = Math.round(performance.memory.usedJSHeapSize / 1048576);
    document.getElementById('hwRam').textContent = `${mb} MB`;
    document.getElementById('hwRamNote').textContent = 'JS Heap Used';
  }

  // PWA Service Worker & Install Prompt
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js')
      .then(() => { document.getElementById('swStatus').textContent = 'Offline Service Worker: Active ✓'; })
      .catch(() => { document.getElementById('swStatus').textContent = 'Offline Service Worker: Unavailable'; });
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const btn = document.getElementById('btnInstallPwa');
    btn.style.display = 'inline-flex';
    btn.onclick = async () => {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      btn.style.display = 'none';
    };
  });

  // Initial render
  renderRadar(checkAhead(currLat, currLon, currHeading));
  renderAlerts();
  renderLogbook();
  if ('Notification' in window && Notification.permission === 'granted') {
    document.getElementById('btnReqNotif').textContent = 'Enabled ✓';
  }
})();

/* NetGuard Interactive Coverage Map & ±45° / 500m Look-Ahead Dead-Zone Simulator */
(function () {
  let map = null;
  let tileLayer = null;
  let zoneLayer = null;
  let routeLayer = null;
  let csvLayer = null;
  let gridLayer = null;
  let simLayer = null;

  let initialized = false;
  let activeStatus = 'ALL';
  let probeLat = 13.5745;
  let probeLon = 78.329;
  let playTimer = null;
  let playIdx = 0;

  const ROUTE_COLORS = {
    'route:tcplaya-hoskote-hcross-chintamani-kothapalli': '#38bdf8',
    'route:kothapalli-chintamani-vijyapura-devanahalli-hebbala-bidadi': '#a78bfa',
    'route:rayalapadu-balathamari-kothapalli': '#2dd4bf',
    'route:bidadi-infosyselectroniccity': '#f472b6',
    'route:infosyselectroniccity-bidadi': '#fb923c'
  };

  function tileUrl() {
    return 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  }

  function initMap() {
    if (initialized) {
      setTimeout(() => map.invalidateSize(), 120);
      return;
    }
    initialized = true;

    map = L.map('netguardMap', {
      center: [13.28, 77.88],
      zoom: 10,
      zoomControl: true,
      preferCanvas: true
    });

    tileLayer = L.tileLayer(tileUrl(), {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19
    }).addTo(map);

    routeLayer = L.layerGroup().addTo(map);
    gridLayer = L.layerGroup().addTo(map);
    zoneLayer = L.layerGroup().addTo(map);
    csvLayer = L.layerGroup();
    simLayer = L.layerGroup().addTo(map);

    drawRoutes();
    renderZones();
    renderCsvPoints();
    updateSimulator();

    map.on('click', (e) => {
      stopPlayback();
      probeLat = e.latlng.lat;
      probeLon = e.latlng.lng;
      updateSimulator();
    });

    map.on('zoomend moveend', () => {
      if (document.getElementById('chkGridRects').checked) {
        renderGridBoxes();
      }
    });

    window.NG.onThemeChange.push(() => {
      if (tileLayer) tileLayer.setUrl(tileUrl());
    });

    setTimeout(() => map.invalidateSize(), 150);
  }

  function drawRoutes() {
    routeLayer.clearLayers();
    const tel = window.NETGUARD_TELEMETRY || [];
    const byRoute = {};
    tel.forEach(r => {
      if (!byRoute[r.session]) byRoute[r.session] = [];
      byRoute[r.session].push(r);
    });
    Object.entries(byRoute).forEach(([sess, pts]) => {
      const coords = pts.map(p => [p.lat, p.lon]);
      const poly = L.polyline(coords, {
        color: ROUTE_COLORS[sess] || '#38bdf8',
        weight: 2.5,
        opacity: 0.65,
        dashArray: sess.includes('infosys') ? '4 4' : null
      });
      poly.bindTooltip(
        `${window.NG.routeShortName(sess)} (${pts.length} pts)`,
        { sticky: true }
      );
      poly.addTo(routeLayer);
    });
  }

  function getFilteredZones() {
    const prov = document.getElementById('mapProviderSelect').value;
    const minVisits = parseInt(document.getElementById('mapMinVisits').value, 10) || 1;
    return (window.NETGUARD_ZONES || []).filter(z => {
      if (activeStatus !== 'ALL' && z.status !== activeStatus) return false;
      if (prov !== 'ALL' && z.provider !== prov) return false;
      if (z.visits < minVisits) return false;
      return true;
    });
  }

  function renderZones() {
    zoneLayer.clearLayers();
    const filtered = getFilteredZones();
    const useOrigBug = document.getElementById('chkOrigBugColors').checked;
    const useCenter = document.getElementById('chkCenterOffset').checked;
    const show = document.getElementById('chkShowZones').checked;

    document.getElementById('mapVisibleCount').textContent = `${filtered.length} zones`;
    document.getElementById('bugColorNotice').style.display = useOrigBug ? 'block' : 'none';

    if (!show) {
      renderGridBoxes();
      return;
    }

    const offset = useCenter ? 0.0005 : 0;

    filtered.forEach(z => {
      const color = useOrigBug ? window.NG.origBugColor(z.status) : window.NG.statusColor(z.status);
      const lat = z.lat + offset;
      const lon = z.lon + offset;
      const conf = z.visits >= 3 ? 'High (3+ visits)' : (z.visits === 2 ? 'Medium (2 visits)' : 'Low (1 visit)');
      const radius = z.status === 'Dead Zone' ? 75 : 58;

      const circle = L.circle([lat, lon], {
        radius,
        color,
        weight: z.status === 'Dead Zone' ? 2.2 : 1.4,
        fillColor: color,
        fillOpacity: z.status === 'Dead Zone' ? 0.5 : 0.36
      });

      const bugMismatch = (z.status === 'Poor' && z.origColor === 'green') || (z.status === 'Good' && z.origColor === 'orange');
      circle.bindPopup(`
        <div style="font-family:Inter,sans-serif; width:215px; line-height:1.45; font-size:12px;">
          <div style="font-weight:800; color:${color}; margin-bottom:4px; font-size:13px;">
            ${z.status.toUpperCase()}
          </div>
          <div><b>Grid Box:</b> ${z.lat}, ${z.lon}</div>
          <div><b>Visits:</b> ${z.visits} (${conf})</div>
          <div><b>Provider:</b> ${window.NG.escapeHtml(z.provider)}</div>
          <div><b>Original Map Color:</b> <span style="text-transform:uppercase;">${z.origColor}</span>
            ${bugMismatch ? '<span style="color:#f59e0b;font-weight:700;"> (Bug!)</span>' : ''}
          </div>
        </div>
      `);

      circle.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        inspectZone(z, conf, bugMismatch);
      });

      circle.addTo(zoneLayer);
    });

    renderGridBoxes();
  }

  function renderGridBoxes() {
    gridLayer.clearLayers();
    if (!document.getElementById('chkGridRects').checked) return;
    if (map.getZoom() < 12) return;
    const bounds = map.getBounds();
    const filtered = getFilteredZones().filter(z => bounds.contains([z.lat + 0.0005, z.lon + 0.0005]));
    const useOrigBug = document.getElementById('chkOrigBugColors').checked;
    filtered.slice(0, 350).forEach(z => {
      const color = useOrigBug ? window.NG.origBugColor(z.status) : window.NG.statusColor(z.status);
      L.rectangle([[z.lat, z.lon], [z.lat + 0.001, z.lon + 0.001]], {
        color,
        weight: 1,
        fillOpacity: 0.08,
        interactive: false
      }).addTo(gridLayer);
    });
  }

  function renderCsvPoints() {
    csvLayer.clearLayers();
    const tel = window.NETGUARD_TELEMETRY || [];
    tel.forEach(r => {
      const color = window.NG.statusColor(r.label);
      const m = L.circleMarker([r.lat, r.lon], {
        radius: r.label === 'Dead Zone' ? 5.5 : 3.2,
        color: '#0f172a',
        weight: 0.8,
        fillColor: color,
        fillOpacity: 0.9
      });
      m.bindPopup(`
        <div style="font-family:Inter,sans-serif; width:220px; font-size:12px; line-height:1.45;">
          <div style="font-weight:800; color:${color};">${r.label} • Score ${r.score}</div>
          <div><b>Time:</b> ${r.ts}</div>
          <div><b>RSRP / RSRQ:</b> ${r.rsrp} dBm / ${r.rsrq} dB</div>
          <div><b>Ping / Loss:</b> ${r.ping} ms / ${r.loss}%</div>
          <div><b>Carrier:</b> ${r.provider} (${r.netType})</div>
          <div><b>Zone ID:</b> <code>${r.zId}</code></div>
        </div>
      `);
      m.addTo(csvLayer);
    });
  }

  function inspectZone(z, conf, bugMismatch) {
    const badge = document.getElementById('inspStatus');
    badge.className = `badge ${window.NG.badgeClass(z.status)}`;
    badge.textContent = z.status;

    // Find closest CSV reading if within 200m
    const tel = window.NETGUARD_TELEMETRY || [];
    let nearest = null;
    let bestD = 220;
    tel.forEach(r => {
      const d = window.NG.haversineM(z.lat + 0.0005, z.lon + 0.0005, r.lat, r.lon);
      if (d < bestD) { bestD = d; nearest = r; }
    });

    document.getElementById('inspBody').innerHTML = `
      <div style="display:flex; flex-direction:column; gap:5px; font-size:0.79rem; color:var(--text);">
        <div><span class="text-muted">Grid Corner:</span> <code class="mono">${z.lat}, ${z.lon}</code></div>
        <div><span class="text-muted">Cell Center:</span> <code class="mono">${(z.lat + 0.0005).toFixed(4)}, ${(z.lon + 0.0005).toFixed(4)}</code></div>
        <div><span class="text-muted">Visits:</span> <strong>${z.visits}</strong> (${conf})</div>
        <div><span class="text-muted">Provider:</span> <strong style="text-transform:uppercase;">${window.NG.escapeHtml(z.provider)}</strong></div>
        <div><span class="text-muted">Original map color:</span> <strong>${z.origColor}</strong> ${bugMismatch ? '<span class="badge b-fair" style="margin-left:4px;">mapGenerater.py bug</span>' : ''}</div>
        ${nearest ? `
          <div style="margin-top:6px; padding-top:6px; border-top:1px solid var(--border);">
            <div style="font-weight:700; color:var(--accent); margin-bottom:2px;">Nearest CSV Reading (${Math.round(bestD)}m away)</div>
            <div>RSRP: <code>${nearest.rsrp} dBm</code> • RSRQ: <code>${nearest.rsrq} dB</code></div>
            <div>Ping: <code>${nearest.ping} ms</code> • Loss: <code>${nearest.loss}%</code> • Score: <strong>${nearest.score}</strong></div>
          </div>
        ` : `<div class="text-muted" style="font-size:0.74rem;">No CSV sample within 220m (comes from full SQLite DB export).</div>`}
        <button class="btn btn-sm" style="margin-top:6px;" onclick="window.NG.aimProbeAt(${z.lat + 0.0005}, ${z.lon + 0.0005})">Aim Look-Ahead Probe Here</button>
      </div>
    `;
  }

  window.NG.aimProbeAt = (tLat, tLon) => {
    const start = window.NG.destPoint(tLat, tLon, 225, 340);
    probeLat = start[0];
    probeLon = start[1];
    document.getElementById('rngHeading').value = 45;
    document.getElementById('lblHeading').textContent = '45°';
    updateSimulator();
    map.setView([tLat, tLon], Math.max(map.getZoom(), 14));
  };

  // JS recreation of the missing lookaheadengine.py (LookAheadPredictor)
  function updateSimulator() {
    if (!map) return;
    simLayer.clearLayers();

    const heading = parseFloat(document.getElementById('rngHeading').value);
    const distM = parseFloat(document.getElementById('rngLookahead').value);
    const coneHalf = parseFloat(document.getElementById('rngCone').value);
    const provFilter = document.getElementById('mapProviderSelect').value;

    document.getElementById('lblHeading').textContent = `${heading}°`;
    document.getElementById('lblLookahead').textContent = `${distM} m`;
    document.getElementById('lblCone').textContent = `±${coneHalf}°`;
    document.getElementById('hudCoords').textContent = `${probeLat.toFixed(4)}, ${probeLon.toFixed(4)}`;

    // Build cone polygon
    const conePts = [[probeLat, probeLon]];
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const a = heading - coneHalf + (2 * coneHalf * i) / steps;
      conePts.push(window.NG.destPoint(probeLat, probeLon, a, distM));
    }
    conePts.push([probeLat, probeLon]);

    // Check bad zones inside cone
    const zones = window.NETGUARD_ZONES || [];
    const hits = [];
    zones.forEach(z => {
      if (z.status !== 'Dead Zone' && z.status !== 'Poor') return;
      if (provFilter !== 'ALL' && z.provider !== provFilter) return;
      const cLat = z.lat + 0.0005;
      const cLon = z.lon + 0.0005;
      const d = window.NG.haversineM(probeLat, probeLon, cLat, cLon);
      if (d <= distM) {
        const b = window.NG.bearingDeg(probeLat, probeLon, cLat, cLon);
        if (window.NG.angleDiff(heading, b) <= coneHalf) {
          hits.push({ z, cLat, cLon, d: Math.round(d) });
        }
      }
    });
    hits.sort((a, b) => a.d - b.d);

    const hasAlert = hits.length > 0;
    const coneColor = hasAlert ? '#ef4444' : '#38bdf8';

    L.polygon(conePts, {
      color: coneColor,
      weight: 1.8,
      dashArray: '5 4',
      fillColor: coneColor,
      fillOpacity: hasAlert ? 0.2 : 0.14,
      interactive: false
    }).addTo(simLayer);

    // Center heading arrow
    const endPt = window.NG.destPoint(probeLat, probeLon, heading, distM);
    L.polyline([[probeLat, probeLon], endPt], {
      color: coneColor,
      weight: 2.2,
      interactive: false
    }).addTo(simLayer);

    // Highlight hits
    hits.forEach(h => {
      L.circle([h.cLat, h.cLon], {
        radius: 95,
        color: '#fef08a',
        weight: 2.5,
        fillColor: '#ef4444',
        fillOpacity: 0.45,
        interactive: false
      }).addTo(simLayer);
    });

    // Probe vehicle marker
    L.circleMarker([probeLat, probeLon], {
      radius: 8,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#0ea5e9',
      fillOpacity: 1
    }).addTo(simLayer);

    // Update Android Notification Preview + HUD
    const box = document.getElementById('simAlertBox');
    const titleEl = document.getElementById('simAlertTitle');
    const bodyEl = document.getElementById('simAlertBody');
    const hud = document.getElementById('mapHud');
    const hudSum = document.getElementById('hudSummary');

    if (hasAlert) {
      const nearest = hits[0];
      const isDead = nearest.z.status === 'Dead Zone';
      const score = isDead ? 20 : 40;
      const conf = nearest.z.visits >= 3 ? 'High (3+ visits)' : (nearest.z.visits === 2 ? 'Medium (2 visits)' : 'Low (1 visit)');
      box.className = isDead ? 'android-notif warn' : 'android-notif poor';
      hud.classList.add('alert-on');
      titleEl.textContent = `⚠ ${nearest.z.status} Ahead (${nearest.d}m)`;
      bodyEl.textContent = `Signal drops to ~${score}% in ${nearest.d}m (${conf}) • ${nearest.z.provider.toUpperCase()} • ${hits.length} bad zone${hits.length > 1 ? 's' : ''} in cone.`;
      hudSum.innerHTML = `<strong style="color:#f87171;">ALERT:</strong> ${hits.length} zone(s) in cone. Nearest ${nearest.z.status} at ${nearest.d}m.`;
    } else {
      box.className = 'android-notif';
      hud.classList.remove('alert-on');
      titleEl.textContent = 'Path Ahead is Clear';
      bodyEl.textContent = `No Dead Zone or Poor grid cell detected within ${distM} m (±${coneHalf}° cone).`;
      hudSum.textContent = `Clear • ${distM}m lookahead • ±${coneHalf}° cone at ${heading}°`;
    }
  }

  function startPlayback() {
    stopPlayback();
    const sess = document.getElementById('simRouteSelect').value;
    const pts = (window.NETGUARD_TELEMETRY || []).filter(r => r.session === sess);
    if (pts.length < 2) return;

    playIdx = 0;
    map.setView([pts[0].lat, pts[0].lon], 13);
    document.getElementById('btnPlayRoute').textContent = 'Playing…';
    window.NG.toast(`Simulating drive: ${window.NG.routeShortName(sess)}`);

    const tick = () => {
      if (playIdx >= pts.length - 1) {
        stopPlayback();
        window.NG.toast('Drive playback complete.');
        return;
      }
      const curr = pts[playIdx];
      const next = pts[playIdx + 1];
      probeLat = curr.lat;
      probeLon = curr.lon;
      const brng = Math.round(window.NG.bearingDeg(curr.lat, curr.lon, next.lat, next.lon));
      document.getElementById('rngHeading').value = brng;
      document.getElementById('simAlertTime').textContent = curr.ts.slice(11, 16);
      updateSimulator();
      map.panTo([probeLat, probeLon], { animate: true, duration: 0.35 });
      playIdx++;
    };
    tick();
    playTimer = setInterval(tick, 450);
  }

  function stopPlayback() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    const btn = document.getElementById('btnPlayRoute');
    if (btn) btn.textContent = '▶ Play Drive';
  }

  // Bind UI controls
  document.getElementById('mapStatusChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    document.querySelectorAll('#mapStatusChips .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    activeStatus = chip.dataset.status;
    if (map) renderZones();
  });

  ['mapProviderSelect', 'mapMinVisits', 'chkShowZones', 'chkCenterOffset', 'chkGridRects', 'chkOrigBugColors'].forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
      if (!map) return;
      renderZones();
      updateSimulator();
    });
  });

  document.getElementById('chkShowRoutes').addEventListener('change', (e) => {
    if (!map) return;
    if (e.target.checked) routeLayer.addTo(map);
    else map.removeLayer(routeLayer);
  });
  document.getElementById('chkShowCsvPts').addEventListener('change', (e) => {
    if (!map) return;
    if (e.target.checked) csvLayer.addTo(map);
    else map.removeLayer(csvLayer);
  });

  ['rngHeading', 'rngLookahead', 'rngCone'].forEach(id => {
    document.getElementById(id).addEventListener('input', updateSimulator);
  });

  document.getElementById('btnPlayRoute').addEventListener('click', startPlayback);
  document.getElementById('btnStopRoute').addEventListener('click', stopPlayback);

  document.getElementById('btnFitAllZones').addEventListener('click', () => {
    if (!map) return;
    map.fitBounds([[12.79, 77.37], [13.61, 78.37]], { padding: [20, 20] });
  });

  document.getElementById('btnJumpDeadZone').addEventListener('click', () => {
    if (!map) return;
    // Cluster around Kothapalli dead zones (13.573-13.576, 78.325-78.338)
    probeLat = 13.5735;
    probeLon = 78.3335;
    document.getElementById('rngHeading').value = 300;
    document.getElementById('rngLookahead').value = 700;
    map.setView([13.5745, 78.331], 14);
    updateSimulator();
    window.NG.toast('Focused on Kothapalli dead-zone cluster (airtel & IND-JIO)');
  });

  window.NG.onTab('map', initMap);
  window.NG.onThemeChange.push(() => {
    if (map && initialized) renderZones();
  });
})();

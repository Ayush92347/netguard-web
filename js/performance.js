/* NetGuard Device Performance Telemetry (63 interval logs / 9 sessions) */
(function () {
  let mode = 'session'; // 'session' | 'timeline'
  let initialized = false;

  const rawLogs = window.NETGUARD_PERF_RAW || [];
  const sessions = window.NETGUARD_SESSION_META || [];

  // Replicate session assignment (split on > 30 min gaps)
  const enriched = [];
  let sid = 1;
  rawLogs.forEach((row, idx) => {
    if (idx > 0) {
      const prev = new Date(rawLogs[idx - 1].timestamp.replace(' ', 'T')).getTime();
      const curr = new Date(row.timestamp.replace(' ', 'T')).getTime();
      if ((curr - prev) / 60000 > 30) sid++;
    }
    enriched.push({
      ...row,
      idx: idx + 1,
      session: sid,
      isGlitch: row.battery_pct === 100 && row.temp_c === 0
    });
  });

  // Populate session dropdown
  const sessSel = document.getElementById('perfSessionSelect');
  sessions.forEach(s => {
    const opt = document.createElement('option');
    opt.value = String(s.id);
    opt.textContent = `Session ${s.id} (${s.dateLabel}, ${s.logsCount} logs)`;
    sessSel.appendChild(opt);
  });

  function render() {
    const filterGlitch = document.getElementById('perfFilterGlitch').checked;
    const showDrain = document.getElementById('perfShowDrain').checked;
    const sessFilter = sessSel.value;
    const tc = window.NG.themeColors();

    const activeSessions = sessFilter === 'ALL' ? sessions : sessions.filter(s => String(s.id) === sessFilter);
    const activeLogs = sessFilter === 'ALL' ? enriched : enriched.filter(r => String(r.session) === sessFilter);
    const cleanLogs = activeLogs.filter(r => !r.isGlitch);
    const usedLogs = filterGlitch ? cleanLogs : activeLogs;

    // KPIs
    const avgBat = usedLogs.length ? (usedLogs.reduce((s, r) => s + r.battery_pct, 0) / usedLogs.length).toFixed(1) : '—';
    const avgTemp = usedLogs.length ? (usedLogs.reduce((s, r) => s + r.temp_c, 0) / usedLogs.length).toFixed(1) : '—';
    const ramLogs = activeLogs.filter(r => r.total_ram_mb != null);
    const avgRam = ramLogs.length ? (ramLogs.reduce((s, r) => s + r.total_ram_mb, 0) / ramLogs.length).toFixed(1) : '—';
    const glitchCount = activeLogs.filter(r => r.isGlitch).length;

    document.getElementById('perfKpis').innerHTML = [
      { label: 'Total Active Battery Used', val: '42%', note: '9.01 hrs • Avg drain 4.66%/hr', color: '#f59e0b' },
      { label: 'Avg Battery Level', val: `${avgBat}%`, note: filterGlitch ? `${glitchCount} glitch row(s) filtered` : 'Includes 100% glitch defaults', color: '#f97316' },
      { label: 'Avg Battery Temp', val: `${avgTemp}°C`, note: 'Healthy band: 25°C – 38°C', color: '#ef4444' },
      { label: 'Avg Total Tracked RAM', val: `${avgRam} MB`, note: `${activeLogs.length} interval logs shown`, color: '#38bdf8' }
    ].map(k => `
      <div class="kpi" style="--kpi-color:${k.color};">
        <span class="kpi-label">${k.label}</span>
        <span class="kpi-val">${k.val}</span>
        <span class="kpi-note">${k.note}</span>
      </div>
    `).join('');

    const isSess = mode === 'session';
    const labels = isSess
      ? activeSessions.map(s => `S${s.id} (${s.dateLabel})`)
      : activeLogs.map(r => r.timestamp.slice(5, 16));

    // 1. RAM Chart
    if (window.NG.charts.perfRam) window.NG.charts.perfRam.destroy();
    window.NG.charts.perfRam = new Chart(document.getElementById('perfRamChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Total Tracked RAM (MB)',
            data: isSess ? activeSessions.map(s => s.totalRam) : activeLogs.map(r => r.total_ram_mb),
            borderColor: '#38bdf8',
            backgroundColor: 'rgba(56,189,248,0.12)',
            fill: true,
            borderWidth: 2.2,
            tension: 0.25,
            spanGaps: true
          },
          {
            label: 'App / NetGuard RAM (MB)',
            data: isSess ? activeSessions.map(s => s.appRam) : activeLogs.map(r => r.app_ram_mb),
            borderColor: '#10b981',
            borderDash: [5, 4],
            borderWidth: 1.8,
            tension: 0.25,
            spanGaps: true
          },
          {
            label: 'Service RAM (MB)',
            data: isSess ? activeSessions.map(s => s.svcRam) : activeLogs.map(r => r.svc_ram_mb),
            borderColor: '#a855f7',
            borderDash: [2, 3],
            borderWidth: 1.8,
            tension: 0.25,
            spanGaps: true
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.muted, maxTicksLimit: 10 }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: tc.muted }, grid: { color: tc.grid }, title: { display: true, text: 'MB', color: tc.muted } }
        }
      }
    });

    // 2. Temp Chart
    if (window.NG.charts.perfTemp) window.NG.charts.perfTemp.destroy();
    window.NG.charts.perfTemp = new Chart(document.getElementById('perfTempChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: filterGlitch ? 'Battery Temp (°C, cleaned)' : 'Battery Temp (°C, raw)',
            data: isSess
              ? activeSessions.map(s => s.avgTemp)
              : activeLogs.map(r => (filterGlitch && r.isGlitch) ? null : r.temp_c),
            borderColor: '#ef4444',
            backgroundColor: 'rgba(239,68,68,0.12)',
            fill: true,
            borderWidth: 2,
            tension: 0.25,
            spanGaps: true
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.muted, maxTicksLimit: 9 }, grid: { display: false } },
          y: { min: filterGlitch ? 24 : 0, max: 40, ticks: { color: tc.muted }, grid: { color: tc.grid }, title: { display: true, text: '°C', color: tc.muted } }
        }
      }
    });

    // 3. Battery + Drain Overlay
    const batDatasets = [
      {
        label: 'Battery Level (%)',
        data: isSess
          ? activeSessions.map(s => filterGlitch ? s.batCleaned : s.batRaw)
          : activeLogs.map(r => (filterGlitch && r.isGlitch) ? null : r.battery_pct),
        borderColor: '#f59e0b',
        backgroundColor: 'rgba(245,158,11,0.14)',
        fill: true,
        borderWidth: 2,
        tension: 0.25,
        spanGaps: true,
        yAxisID: 'y'
      }
    ];
    if (isSess && showDrain) {
      batDatasets.push({
        type: 'bar',
        label: 'Drain Rate (%/hr)',
        data: activeSessions.map(s => s.drainRate),
        backgroundColor: 'rgba(239,68,68,0.45)',
        borderColor: '#ef4444',
        borderWidth: 1,
        borderRadius: 4,
        yAxisID: 'y1'
      });
    }
    if (window.NG.charts.perfBat) window.NG.charts.perfBat.destroy();
    window.NG.charts.perfBat = new Chart(document.getElementById('perfBatChart'), {
      type: 'line',
      data: { labels, datasets: batDatasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.muted, maxTicksLimit: 9 }, grid: { display: false } },
          y: { min: 0, max: 105, ticks: { color: '#f59e0b' }, grid: { color: tc.grid }, title: { display: true, text: 'Battery %', color: tc.muted } },
          ...(isSess && showDrain ? {
            y1: { position: 'right', min: 0, max: 14, ticks: { color: '#ef4444' }, grid: { drawOnChartArea: false }, title: { display: true, text: '%/hr', color: tc.muted } }
          } : {})
        }
      }
    });

    // Table
    document.getElementById('perfTableCount').textContent = `${activeLogs.length} logs`;
    document.getElementById('perfTableBody').innerHTML = activeLogs.map(r => `
      <tr class="${r.isGlitch ? 'glitch-row' : ''}">
        <td class="mono">${r.idx}</td>
        <td><span class="badge b-muted">S${r.session}</span></td>
        <td class="mono">${r.timestamp}</td>
        <td class="mono"><strong>${r.battery_pct}%</strong></td>
        <td class="mono text-muted">${r.temp_raw}</td>
        <td class="mono">${r.temp_c}°C</td>
        <td class="mono">${r.app_ram_mb ?? '—'}</td>
        <td class="mono">${r.svc_ram_mb ?? '—'}</td>
        <td class="mono"><strong>${r.total_ram_mb ?? '—'}</strong></td>
        <td>${r.isGlitch ? '<span class="badge b-dead">Glitch (100% / 0°C)</span>' : '<span class="badge b-excellent">Valid</span>'}</td>
      </tr>
    `).join('');
  }

  document.getElementById('perfModeSession').addEventListener('click', () => {
    mode = 'session';
    document.getElementById('perfModeSession').classList.add('btn-primary');
    document.getElementById('perfModeTimeline').classList.remove('btn-primary');
    render();
  });
  document.getElementById('perfModeTimeline').addEventListener('click', () => {
    mode = 'timeline';
    document.getElementById('perfModeTimeline').classList.add('btn-primary');
    document.getElementById('perfModeSession').classList.remove('btn-primary');
    render();
  });
  ['perfSessionSelect', 'perfFilterGlitch', 'perfShowDrain'].forEach(id => {
    document.getElementById(id).addEventListener('change', render);
  });

  window.NG.onTab('performance', () => {
    initialized = true;
    render();
  });
  window.NG.onThemeChange.push(() => {
    if (initialized) render();
  });
})();

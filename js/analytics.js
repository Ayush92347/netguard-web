/* NetGuard Route Telemetry & CSV Explorer (459 real rows) */
(function () {
  let sortCol = 'ts';
  let sortAsc = true;
  let page = 1;
  const pageSize = 25;
  let initialized = false;

  function filteredRows() {
    const route = document.getElementById('telRouteFilter').value;
    return (window.NETGUARD_TELEMETRY || []).filter(r => route === 'ALL' || r.session === route);
  }

  function tableRows() {
    const label = document.getElementById('telLabelFilter').value;
    const q = document.getElementById('telSearch').value.trim().toLowerCase();
    let rows = filteredRows().filter(r => {
      if (label !== 'ALL' && r.label !== label) return false;
      if (q) {
        const hay = `${r.ts} ${r.zId} ${r.provider} ${r.label} ${r.session} ${r.netType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    rows.sort((a, b) => {
      const av = a[sortCol], bv = b[sortCol];
      if (typeof av === 'number' && typeof bv === 'number') return sortAsc ? av - bv : bv - av;
      return sortAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
    });
    return rows;
  }

  function renderKpis(rows) {
    const dead = rows.filter(r => r.label === 'Dead Zone').length;
    const avgRsrp = rows.length ? (rows.reduce((s, r) => s + r.rsrp, 0) / rows.length).toFixed(1) : '0';
    const avgScore = rows.length ? (rows.reduce((s, r) => s + r.score, 0) / rows.length).toFixed(1) : '0';
    const avgPing = rows.length ? (rows.reduce((s, r) => s + r.ping, 0) / rows.length).toFixed(1) : '0';
    const lossGt0 = rows.filter(r => r.loss > 0).length;
    const uniqZones = new Set(rows.map(r => r.zId)).size;

    const kpis = [
      { label: 'Readings / Unique Zones', val: `${rows.length} / ${uniqZones}`, note: `${dead} Dead Zone readings`, color: '#38bdf8' },
      { label: 'Avg Connectivity Score', val: `${avgScore} / 100`, note: `5-tier equal-weight + cap`, color: '#10b981' },
      { label: 'Avg Signal (RSRP)', val: `${avgRsrp} dBm`, note: rows.length ? `Min ${Math.min(...rows.map(r => r.rsrp))} • Max ${Math.max(...rows.map(r => r.rsrp))}` : 'No rows', color: '#3b82f6' },
      { label: 'Avg Ping / Packet Loss', val: `${avgPing} ms`, note: `${lossGt0} readings with Loss > 0%`, color: '#ef4444' }
    ];
    document.getElementById('telKpis').innerHTML = kpis.map(k => `
      <div class="kpi" style="--kpi-color:${k.color};">
        <span class="kpi-label">${k.label}</span>
        <span class="kpi-val">${k.val}</span>
        <span class="kpi-note">${k.note}</span>
      </div>
    `).join('');
    document.getElementById('telTimelineBadge').textContent = `${rows.length} readings`;
  }

  function renderCharts(rows) {
    const tc = window.NG.themeColors();
    const labels = rows.map(r => r.ts.slice(5, 16));
    const capPing = document.getElementById('chkCapPing').checked;

    // 1. Score + RSRP
    if (window.NG.charts.telScore) window.NG.charts.telScore.destroy();
    window.NG.charts.telScore = new Chart(document.getElementById('telScoreChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Connectivity Score',
            data: rows.map(r => r.score),
            borderColor: '#10b981',
            backgroundColor: 'rgba(16,185,129,0.12)',
            fill: true,
            borderWidth: 1.8,
            pointRadius: rows.length > 150 ? 0 : 2.5,
            tension: 0.2,
            yAxisID: 'y'
          },
          {
            label: 'RSRP (dBm)',
            data: rows.map(r => r.rsrp),
            borderColor: '#38bdf8',
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0.2,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.muted, maxTicksLimit: 8 }, grid: { display: false } },
          y: { min: 0, max: 105, ticks: { color: '#10b981' }, grid: { color: tc.grid }, title: { display: true, text: 'Score', color: tc.muted } },
          y1: { position: 'right', min: -135, max: -50, ticks: { color: '#38bdf8' }, grid: { drawOnChartArea: false }, title: { display: true, text: 'dBm', color: tc.muted } }
        }
      }
    });

    // 2. Ping + Packet Loss
    if (window.NG.charts.telPing) window.NG.charts.telPing.destroy();
    window.NG.charts.telPing = new Chart(document.getElementById('telPingChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: capPing ? 'Ping (ms, capped 1200)' : 'Ping (ms)',
            data: rows.map(r => capPing ? Math.min(r.ping, 1200) : r.ping),
            borderColor: '#f59e0b',
            borderWidth: 1.6,
            pointRadius: rows.length > 150 ? 0 : 2,
            yAxisID: 'y'
          },
          {
            type: 'bar',
            label: 'Packet Loss (%)',
            data: rows.map(r => r.loss),
            backgroundColor: 'rgba(239,68,68,0.6)',
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.muted, maxTicksLimit: 8 }, grid: { display: false } },
          y: { min: 0, ticks: { color: '#f59e0b' }, grid: { color: tc.grid }, title: { display: true, text: 'ms', color: tc.muted } },
          y1: { position: 'right', min: 0, max: 100, ticks: { color: '#ef4444' }, grid: { drawOnChartArea: false }, title: { display: true, text: '% Loss', color: tc.muted } }
        }
      }
    });

    // 3. Empirical RSRP vs RSRQ Scatter
    const groups = ['Excellent', 'Good', 'Fair', 'Poor', 'Dead Zone'];
    if (window.NG.charts.telScatter) window.NG.charts.telScatter.destroy();
    window.NG.charts.telScatter = new Chart(document.getElementById('telScatterChart'), {
      type: 'scatter',
      data: {
        datasets: groups.map(g => ({
          label: g,
          data: rows.filter(r => r.label === g).map(r => ({ x: r.rsrp, y: r.rsrq, meta: r })),
          backgroundColor: window.NG.statusColor(g),
          pointRadius: g === 'Dead Zone' || g === 'Poor' ? 5 : 3.5,
          pointHoverRadius: 7
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: tc.text, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const m = ctx.raw.meta;
                return `${m.label}: RSRP ${m.rsrp}, RSRQ ${m.rsrq}, Ping ${m.ping}ms, Loss ${m.loss}% (Score ${m.score})`;
              }
            }
          }
        },
        scales: {
          x: { min: -135, max: -55, ticks: { color: tc.muted }, grid: { color: tc.grid }, title: { display: true, text: 'RSRP (dBm)', color: tc.text } },
          y: { min: -22, max: -4, ticks: { color: tc.muted }, grid: { color: tc.grid }, title: { display: true, text: 'RSRQ (dB)', color: tc.text } }
        }
      }
    });

    // 4. Status Doughnut
    if (window.NG.charts.telDist) window.NG.charts.telDist.destroy();
    window.NG.charts.telDist = new Chart(document.getElementById('telDistChart'), {
      type: 'doughnut',
      data: {
        labels: groups,
        datasets: [{
          data: groups.map(g => rows.filter(r => r.label === g).length),
          backgroundColor: groups.map(g => window.NG.statusColor(g)),
          borderColor: tc.bg,
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '58%',
        plugins: {
          legend: { position: 'right', labels: { color: tc.text, font: { size: 12 } } }
        }
      }
    });
  }

  function renderTable() {
    const rows = tableRows();
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    if (page > totalPages) page = totalPages;
    const start = (page - 1) * pageSize;
    const slice = rows.slice(start, start + pageSize);

    document.getElementById('telTableCount').textContent = `${rows.length} rows`;
    document.getElementById('telPageInfo').textContent = `Page ${page} of ${totalPages} (showing ${slice.length} of ${rows.length})`;

    document.getElementById('telTableBody').innerHTML = slice.map(r => `
      <tr>
        <td class="mono">${r.ts}</td>
        <td class="mono">${r.zId}</td>
        <td><strong>${window.NG.escapeHtml(r.provider)}</strong></td>
        <td class="mono">${r.rsrp}</td>
        <td class="mono">${r.rsrq}</td>
        <td class="mono">${r.rssi}</td>
        <td class="mono">${r.bars}</td>
        <td class="mono" style="${r.ping > 500 ? 'color:#f87171;font-weight:700;' : ''}">${r.ping}</td>
        <td class="mono" style="${r.loss > 20 ? 'color:#f87171;font-weight:700;' : ''}">${r.loss}%</td>
        <td class="mono"><strong>${r.score}</strong></td>
        <td><span class="badge ${window.NG.badgeClass(r.label)}">${r.label}</span></td>
        <td class="text-muted">${r.src}</td>
      </tr>
    `).join('');
  }

  function refreshAll() {
    const rows = filteredRows();
    renderKpis(rows);
    renderCharts(rows);
    renderTable();
  }

  document.getElementById('telRouteFilter').addEventListener('change', () => { page = 1; refreshAll(); });
  document.getElementById('chkCapPing').addEventListener('change', () => renderCharts(filteredRows()));
  document.getElementById('telLabelFilter').addEventListener('change', () => { page = 1; renderTable(); });
  document.getElementById('telSearch').addEventListener('input', () => { page = 1; renderTable(); });
  document.getElementById('telPrevPage').addEventListener('click', () => { if (page > 1) { page--; renderTable(); } });
  document.getElementById('telNextPage').addEventListener('click', () => {
    const maxP = Math.max(1, Math.ceil(tableRows().length / pageSize));
    if (page < maxP) { page++; renderTable(); }
  });

  document.querySelectorAll('#telTable thead th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (sortCol === col) sortAsc = !sortAsc;
      else { sortCol = col; sortAsc = true; }
      renderTable();
    });
  });

  window.NG.onTab('telemetry', () => {
    initialized = true;
    refreshAll();
  });
  window.NG.onThemeChange.push(() => {
    if (initialized) renderCharts(filteredRows());
  });
})();

/* NetGuard App Shell, Shared Helpers, Theme & Overview */
(function () {
  window.NG = {
    charts: {},
    statusColor(status) {
      const s = String(status || '').toLowerCase();
      if (s === 'excellent') return '#10b981';
      if (s === 'good') return '#3b82f6';
      if (s === 'fair') return '#f59e0b';
      if (s === 'poor') return '#f97316';
      if (s.includes('dead')) return '#ef4444';
      return '#94a3b8';
    },
    origBugColor(status) {
      // Exact logic from src/mapGenerater.py lines 48-56
      const s = String(status || '').trim().toLowerCase();
      if (s.includes('dead zone')) return '#ef4444';
      if (s.includes('good') || s.includes('fair') || s.includes('drop')) return '#f97316';
      return '#10b981';
    },
    badgeClass(status) {
      const s = String(status || '').toLowerCase();
      if (s === 'excellent') return 'b-excellent';
      if (s === 'good') return 'b-good';
      if (s === 'fair') return 'b-fair';
      if (s === 'poor') return 'b-poor';
      if (s.includes('dead')) return 'b-dead';
      return 'b-muted';
    },
    toast(msg) {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(window.NG._toastTimer);
      window.NG._toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    },
    themeColors() {
      const light = document.documentElement.getAttribute('data-theme') === 'light';
      return {
        light,
        text: light ? '#334155' : '#cbd5e1',
        muted: light ? '#64748b' : '#8da2c0',
        grid: light ? 'rgba(148,163,184,0.28)' : 'rgba(51,65,85,0.5)',
        bg: light ? '#ffffff' : '#131d31'
      };
    },
    escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    },
    haversineM(lat1, lon1, lat2, lon2) {
      const R = 6371000;
      const toRad = d => (d * Math.PI) / 180;
      const dLat = toRad(lat2 - lat1);
      const dLon = toRad(lon2 - lon1);
      const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(a));
    },
    bearingDeg(lat1, lon1, lat2, lon2) {
      const toRad = d => (d * Math.PI) / 180;
      const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
      const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
        Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
      return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    },
    destPoint(lat, lon, bearingDeg, distM) {
      const R = 6371000;
      const toRad = d => (d * Math.PI) / 180;
      const toDeg = r => (r * 180) / Math.PI;
      const brng = toRad(bearingDeg);
      const lat1 = toRad(lat);
      const lon1 = toRad(lon);
      const dr = distM / R;
      const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(brng));
      const lon2 = lon1 + Math.atan2(Math.sin(brng) * Math.sin(dr) * Math.cos(lat1), Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2));
      return [toDeg(lat2), toDeg(lon2)];
    },
    angleDiff(a, b) {
      let d = ((b - a + 540) % 360) - 180;
      return Math.abs(d);
    },
    routeShortName(s) {
      return String(s || '').replace(/^route:/, '').replace(/-/g, ' → ');
    }
  };

  // Tab Routing
  const tabListeners = {};
  window.NG.onTab = (name, fn) => {
    tabListeners[name] = tabListeners[name] || [];
    tabListeners[name].push(fn);
  };

  function activateTab(tabName) {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach(panel => {
      panel.classList.toggle('active', panel.id === 'tab-' + tabName);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (tabListeners[tabName]) {
      tabListeners[tabName].forEach(fn => fn());
    }
  }
  window.NG.activateTab = activateTab;

  document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) {
      activateTab(tabBtn.dataset.tab);
      return;
    }
    const goBtn = e.target.closest('[data-go-tab]');
    if (goBtn) {
      activateTab(goBtn.dataset.goTab);
    }
  });

  // Theme Toggle
  const themeBtn = document.getElementById('themeToggle');
  themeBtn.addEventListener('click', () => {
    const html = document.documentElement;
    const next = html.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    html.setAttribute('data-theme', next);
    localStorage.setItem('ng-theme', next);
    updateThemeIcon(next);
    renderOverviewChart();
    if (window.NG.onThemeChange) {
      window.NG.onThemeChange.forEach(fn => fn(next));
    }
  });
  window.NG.onThemeChange = [];

  function updateThemeIcon(theme) {
    const icon = document.getElementById('themeIcon');
    if (!icon) return;
    if (theme === 'light') {
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
    } else {
      icon.innerHTML = '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
    }
  }

  const savedTheme = localStorage.getItem('ng-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', savedTheme);
    updateThemeIcon(savedTheme);
  }

  // Hydrate Overview KPIs from REAL repo data
  function renderOverviewKpis() {
    const zones = window.NETGUARD_ZONES || [];
    const tel = window.NETGUARD_TELEMETRY || [];
    const totalVisits = zones.reduce((s, z) => s + z.visits, 0);
    const deadZones = zones.filter(z => z.status === 'Dead Zone').length;
    const highConf = zones.filter(z => z.visits >= 3).length;
    const routes = new Set(tel.map(r => r.session)).size;
    const avgScore = tel.length ? (tel.reduce((s, r) => s + r.score, 0) / tel.length).toFixed(1) : '0';

    const items = [
      { label: 'Master Grid Zones', val: zones.length.toLocaleString(), note: `${totalVisits.toLocaleString()} total visits (~111m cells)`, color: '#38bdf8' },
      { label: 'Mapped Dead Zones', val: deadZones, note: `${zones.filter(z => z.status === 'Poor').length} Poor • ${highConf} High-conf (3+)`, color: '#ef4444' },
      { label: 'CSV Telemetry Logs', val: tel.length, note: `${routes} driven routes (Nov 13–17)`, color: '#10b981' },
      { label: 'Avg Route Score', val: `${avgScore}`, note: `Out of 100 (5-tier Python model)`, color: '#3b82f6' },
      { label: 'Avg Battery Drain', val: '4.66%/hr', note: '42% used over 9.01 hrs (9 sessions)', color: '#f59e0b' },
      { label: 'Avg Tracked RAM', val: '69.3 MB', note: '63 interval logs • 5 Python scripts', color: '#a855f7' }
    ];

    document.getElementById('overviewKpis').innerHTML = items.map(k => `
      <div class="kpi" style="--kpi-color:${k.color};">
        <span class="kpi-label">${k.label}</span>
        <span class="kpi-val">${k.val}</span>
        <span class="kpi-note">${k.note}</span>
      </div>
    `).join('');
  }

  // Overview Comparison Chart: 653 Master Zones vs 459 CSV Readings
  function renderOverviewChart() {
    const canvas = document.getElementById('overviewStatusChart');
    if (!canvas) return;
    const tc = window.NG.themeColors();
    const order = ['Excellent', 'Good', 'Fair', 'Poor', 'Dead Zone'];
    const zones = window.NETGUARD_ZONES || [];
    const tel = window.NETGUARD_TELEMETRY || [];

    const zCounts = order.map(k => zones.filter(z => z.status === k).length);
    const tCounts = order.map(k => tel.filter(r => r.label === k).length);

    if (window.NG.charts.overviewStatus) window.NG.charts.overviewStatus.destroy();
    window.NG.charts.overviewStatus = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: order,
        datasets: [
          {
            label: 'Master Map Zones (653)',
            data: zCounts,
            backgroundColor: ['#10b981', '#3b82f6', '#f59e0b', '#f97316', '#ef4444'],
            borderRadius: 6
          },
          {
            label: 'CSV Telemetry Rows (459)',
            data: tCounts,
            backgroundColor: ['rgba(16,185,129,0.45)', 'rgba(59,130,246,0.45)', 'rgba(245,158,11,0.45)', 'rgba(249,115,22,0.45)', 'rgba(239,68,68,0.45)'],
            borderColor: ['#10b981', '#3b82f6', '#f59e0b', '#f97316', '#ef4444'],
            borderWidth: 1.5,
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: tc.text, font: { size: 11 } } },
          tooltip: { mode: 'index', intersect: false }
        },
        scales: {
          x: { ticks: { color: tc.text }, grid: { display: false } },
          y: { ticks: { color: tc.muted }, grid: { color: tc.grid }, beginAtZero: true }
        }
      }
    });
  }

  renderOverviewKpis();
  renderOverviewChart();
})();

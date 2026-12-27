/* NetGuard Signal Classifier — Comparing All 3 Repository Models */
(function () {
  let initialized = false;
  const PRESETS = {
    best:      { rsrp: -63,  rsrq: -8,  ping: 31,   loss: 0 },
    typical:   { rsrp: -88,  rsrq: -13, ping: 75,   loss: 0 },
    edge:      { rsrp: -108, rsrq: -17, ping: 115,  loss: 0 },
    pingSpike: { rsrp: -94,  rsrq: -13, ping: 517,  loss: 0 },
    lossDrop:  { rsrp: -107, rsrq: -14, ping: 211,  loss: 25 },
    jioOutage: { rsrp: -127, rsrq: -17, ping: 1500, loss: 100 }
  };

  function calcModels(rsrp, rsrq, ping, loss, w1) {
    const w2 = +(1 - w1).toFixed(2);
    // 1. PDF §6.1 Continuous CHI
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const nRsrp = clamp((rsrp - (-140)) / (-40 - (-140)), 0, 1);
    const nRsrq = clamp((rsrq - (-20)) / (-3 - (-20)), 0, 1);
    const chi = +(w1 * nRsrp + w2 * nRsrq).toFixed(3);

    // 2. PDF §7 4-Tier Matrix (using conservative min of RSRP tier & RSRQ tier)
    const t4Rsrp = rsrp >= -80 ? 4 : rsrp >= -95 ? 3 : rsrp >= -110 ? 2 : 1;
    const t4Rsrq = rsrq >= -10 ? 4 : rsrq >= -15 ? 3 : rsrq >= -19 ? 2 : 1;
    const t4 = Math.min(t4Rsrp, t4Rsrq);
    const t4Meta = {
      4: { label: 'Excellent (Safe Zone)', cls: 'b-excellent', color: '#10b981', action: 'Suppress alerts; allow intensive cloud syncing / high-bandwidth transfers.' },
      3: { label: 'Good (Safe Zone)',      cls: 'b-good',      color: '#3b82f6', action: 'Standard operation; periodic background telemetry collection remains active.' },
      2: { label: 'Fair / Low (Buffer)',   cls: 'b-fair',      color: '#f59e0b', action: 'Prepare trajectory tracking; warn background services to pause traffic.' },
      1: { label: 'Poor / Dead (Deficit)', cls: 'b-dead',      color: '#ef4444', action: 'Trigger pre-emptive push alert; freeze cloud pipes; activate offline caching.' }
    }[t4];

    // 3. Actual Python code (src/network_data_prediction.py lines 162-213)
    const rs = rsrp >= -85 ? 100 : rsrp >= -95 ? 80 : rsrp >= -105 ? 60 : rsrp >= -115 ? 40 : 20;
    const rq = rsrq >= -10 ? 100 : rsrq >= -14 ? 80 : rsrq >= -17 ? 60 : rsrq >= -20 ? 40 : 20;
    const pg = ping < 40 ? 100 : ping < 80 ? 80 : ping < 150 ? 60 : ping < 300 ? 40 : 20;
    const ls = loss === 0 ? 100 : loss <= 2 ? 80 : loss <= 5 ? 60 : loss <= 15 ? 40 : 20;
    let rawScore = 0.25 * (rs + rq + pg + ls);
    const capped = (loss > 20 || ping > 500);
    if (capped) rawScore = Math.min(rawScore, 20.0);
    const label = rawScore >= 85 ? 'Excellent' : rawScore >= 70 ? 'Good' : rawScore >= 50 ? 'Fair' : rawScore >= 35 ? 'Poor' : 'Dead Zone';

    return { w2, chi, t4, t4Meta, rs, rq, pg, ls, rawScore, capped, label };
  }

  function update() {
    const rsrp = parseFloat(document.getElementById('clfRsrp').value);
    const rsrq = parseFloat(document.getElementById('clfRsrq').value);
    const ping = parseFloat(document.getElementById('clfPing').value);
    const loss = parseFloat(document.getElementById('clfLoss').value);
    const w1 = parseFloat(document.getElementById('clfW1').value);

    const m = calcModels(rsrp, rsrq, ping, loss, w1);

    document.getElementById('clfRsrpVal').textContent = `${rsrp} dBm`;
    document.getElementById('clfRsrqVal').textContent = `${rsrq} dB`;
    document.getElementById('clfPingVal').textContent = ping >= 1500 ? `1500+ ms` : `${ping} ms`;
    document.getElementById('clfLossVal').textContent = `${loss} %`;
    document.getElementById('clfW1Val').textContent = w1.toFixed(2);
    document.getElementById('clfW2Val').textContent = m.w2.toFixed(2);

    // Card 1: CHI
    document.getElementById('chiScoreVal').textContent = m.chi.toFixed(3);
    const chiBadge = document.getElementById('chiBadge');
    const chiCard = document.getElementById('modelChiCard');
    if (m.chi < 0.35) {
      chiBadge.className = 'badge b-dead'; chiBadge.textContent = 'DEFICIT (<0.35)';
      chiCard.style.borderTopColor = '#ef4444';
    } else if (m.chi < 0.40) {
      chiBadge.className = 'badge b-fair'; chiBadge.textContent = 'ZONE DZ (<0.40)';
      chiCard.style.borderTopColor = '#f59e0b';
    } else {
      chiBadge.className = 'badge b-excellent'; chiBadge.textContent = 'SAFE (≥0.40)';
      chiCard.style.borderTopColor = '#10b981';
    }

    // Card 2: 4-Tier
    document.getElementById('t4Badge').className = `badge ${m.t4Meta.cls}`;
    document.getElementById('t4Badge').textContent = `Score ${m.t4}`;
    document.getElementById('t4Title').textContent = m.t4Meta.label;
    document.getElementById('t4Action').textContent = m.t4Meta.action;
    document.getElementById('model4TierCard').style.borderTopColor = m.t4Meta.color;

    // Card 3: 5-Tier Python
    const t5Color = window.NG.statusColor(m.label);
    document.getElementById('t5Badge').className = `badge ${window.NG.badgeClass(m.label)}`;
    document.getElementById('t5Badge').textContent = m.label;
    document.getElementById('t5ScoreVal').textContent = `${m.rawScore.toFixed(1)} / 100`;
    document.getElementById('t5Breakdown').textContent = `RSRP:${m.rs} RSRQ:${m.rq} Ping:${m.pg} Loss:${m.ls}`;
    document.getElementById('t5CapNote').innerHTML = m.capped
      ? `<strong style="color:#f87171;">Dead-Zone cap triggered!</strong> (Loss &gt; 20% or Ping &gt; 500ms forces score ≤ 20.0)`
      : `Equal-weighted mean (0.25 × sum). No hard cap triggered.`;
    document.getElementById('model5TierCard').style.borderTopColor = t5Color;

    renderCharts(rsrp, rsrq);
  }

  function renderCharts(rsrp, rsrq) {
    const tc = window.NG.themeColors();
    const tiers = ['Score 4 (Excl)', 'Score 3 (Good)', 'Score 2 (Fair)', 'Score 1 (Dead)'];
    const rsrpPos = rsrp >= -80 ? 0 : rsrp >= -95 ? 1 : rsrp >= -110 ? 2 : 3;
    const rsrqPos = rsrq >= -10 ? 0 : rsrq >= -15 ? 1 : rsrq >= -19 ? 2 : 3;

    // RSRP Chart
    if (window.NG.charts.clfRsrp) window.NG.charts.clfRsrp.destroy();
    window.NG.charts.clfRsrp = new Chart(document.getElementById('clfRsrpChart'), {
      type: 'line',
      data: {
        labels: tiers,
        datasets: [
          {
            label: 'Upper Bound (dBm)',
            data: [-65, -81, -96, -111],
            borderColor: '#10b981',
            backgroundColor: 'rgba(16,185,129,0.14)',
            fill: '+1',
            borderWidth: 2,
            pointRadius: 5
          },
          {
            label: 'Lower Bound (dBm)',
            data: [-80, -95, -110, -125],
            borderColor: '#64748b',
            borderDash: [5, 4],
            borderWidth: 1.5,
            pointRadius: 4
          },
          {
            label: `Live Probe (${rsrp} dBm)`,
            data: [0, 1, 2, 3].map(i => i === rsrpPos ? rsrp : null),
            borderColor: '#38bdf8',
            backgroundColor: '#38bdf8',
            pointRadius: 9,
            pointStyle: 'rectRot',
            showLine: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.text }, grid: { color: tc.grid } },
          y: { min: -140, max: -50, ticks: { color: tc.muted }, grid: { color: tc.grid }, title: { display: true, text: 'dBm', color: tc.muted } }
        }
      }
    });

    // RSRQ Chart
    if (window.NG.charts.clfRsrq) window.NG.charts.clfRsrq.destroy();
    window.NG.charts.clfRsrq = new Chart(document.getElementById('clfRsrqChart'), {
      type: 'line',
      data: {
        labels: tiers,
        datasets: [
          {
            label: 'Upper Bound (dB)',
            data: [-5, -11, -16, -20],
            borderColor: '#3b82f6',
            backgroundColor: 'rgba(59,130,246,0.14)',
            fill: '+1',
            borderWidth: 2,
            pointRadius: 5
          },
          {
            label: 'Lower Bound (dB)',
            data: [-10, -15, -19, -24],
            borderColor: '#64748b',
            borderDash: [5, 4],
            borderWidth: 1.5,
            pointRadius: 4
          },
          {
            label: `Live Probe (${rsrq} dB)`,
            data: [0, 1, 2, 3].map(i => i === rsrqPos ? rsrq : null),
            borderColor: '#f59e0b',
            backgroundColor: '#f59e0b',
            pointRadius: 9,
            pointStyle: 'rectRot',
            showLine: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tc.text, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: tc.text }, grid: { color: tc.grid } },
          y: { min: -26, max: -3, ticks: { color: tc.muted }, grid: { color: tc.grid }, title: { display: true, text: 'dB', color: tc.muted } }
        }
      }
    });
  }

  ['clfRsrp', 'clfRsrq', 'clfPing', 'clfLoss', 'clfW1'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => {
      document.getElementById('clfPreset').value = 'custom';
      update();
    });
  });

  document.getElementById('clfPreset').addEventListener('change', (e) => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    document.getElementById('clfRsrp').value = p.rsrp;
    document.getElementById('clfRsrq').value = p.rsrq;
    document.getElementById('clfPing').value = p.ping;
    document.getElementById('clfLoss').value = p.loss;
    update();
  });

  window.NG.onTab('classifier', () => {
    initialized = true;
    update();
  });
  window.NG.onThemeChange.push(() => {
    if (initialized) update();
  });
})();

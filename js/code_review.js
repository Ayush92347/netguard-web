/* NetGuard Source Code Explorer & Detailed Engineering Review */
(function () {
  const FILE_META = [
    {
      key: 'network_data_prediction.py', path: 'src/network_data_prediction.py', role: 'DB init, 5-tier scoring, AWS upload',
      notes: '⚠️ Line 20 queries non-existent columns (primary_provider, status). Lines 58-61 DELETE high-confidence zones after upload instead of marking synced_to_aws=1. Line 9 hardcodes private IP 10.201.10.40 over plain HTTP.',
      bugLines: [9, 10, 20, 21, 58, 59, 60, 61],
      warnLines: [7, 159, 202, 231]
    },
    {
      key: 'network_data_collector.py', path: 'src/network_data_collector.py', role: 'GPS/cell/ping collector daemon',
      notes: '⚠️ Does not call init_db() before inserting. Line 10 uses ~/networkpredict/network_intel.db while network_data_prediction.py uses relative "network_intel.db". Line 168 breaks forever on battery <15% (docs say retry after 15m). No RAM Guard implemented.',
      bugLines: [10, 165, 166, 167, 168],
      warnLines: [48, 112, 143]
    },
    {
      key: 'live_deadzone_predictor.py', path: 'src/live_deadzone_predictor.py', role: 'Live 500m/45° look-ahead alerter',
      notes: '🚨 CRITICAL: Line 6 imports `from lookaheadengine import LookAheadPredictor, haversine_m`, which is MISSING from the repository! Script cannot run out of the box.',
      bugLines: [6],
      warnLines: [8, 38, 54]
    },
    {
      key: 'mapGenerater.py', path: 'src/mapGenerater.py', role: 'Folium HTML coverage map generator',
      notes: '🚨 Line 51 colors "Good" zones ORANGE, and "Poor" zones fall through to line 55 GREEN ("STABLE COVERAGE ZONE"). Verified in committed index.html! Lines 26-29 repeat the exact same SQL query inside except.',
      bugLines: [28, 51, 52, 55, 56],
      warnLines: [70, 71, 72]
    },
    {
      key: 'monitorAgent.py', path: 'src/monitorAgent.py', role: 'RAM & battery perf CSV logger',
      notes: '🚨 Line 38 divides Termux temp (°C) by 10.0 (causing temp_raw 3.33). Line 44 searches for non-existent "livenetworkprediction.py". Line 49 omits monitor_ram from CSV output. Line 14 uses shell=True with grep.',
      bugLines: [38, 44, 49],
      warnLines: [14, 33, 39]
    },
    {
      key: 'requirements.txt', path: 'requirements.txt', role: 'Python dependencies (unpinned)',
      notes: 'All 4 dependencies (pandas, numpy, requests, folium) are unpinned—no version locks or psutil package (even though PDF mentions psutil).',
      bugLines: [],
      warnLines: [1, 2, 3, 4]
    },
    {
      key: 'README.md', path: 'README.md', role: 'Project overview & Termux guide',
      notes: 'Line 32 references wrong folder name (`cd netguard-predictive-connectivity`), line 39 runs non-existent `python collector.py`, and links point to plain-HTTP AWS ELB ports 81/83/84.',
      bugLines: [32, 39],
      warnLines: [59, 65, 74, 93]
    }
  ];

  const REVIEW_ITEMS = [
    {
      sev: 'Critical', file: 'src/live_deadzone_predictor.py:6',
      issue: 'Missing `lookaheadengine.py` module',
      fix: 'Imports `LookAheadPredictor` and `haversine_m` from a file not committed to the repo. Commit `lookaheadengine.py` (or inline it) so live alerting can run.'
    },
    {
      sev: 'Critical', file: 'src/network_data_prediction.py:20',
      issue: 'SQL column mismatch crashes cloud offload',
      fix: 'Queries `primary_provider, status` from `master_zone`, but the schema defines `Networkprovider, zone_status`. Throws `OperationalError` immediately.'
    },
    {
      sev: 'Critical', file: 'src/mapGenerater.py:51-56',
      issue: 'Good=Orange & Poor=Green ("STABLE") color bug',
      fix: 'Verified inside `documents/screenshorts/index.html`! Use an explicit dict mapping: Excellent→green, Good→blue, Fair→amber, Poor→orange, Dead Zone→red.'
    },
    {
      sev: 'High', file: 'src/network_data_prediction.py:58-61',
      issue: 'Deletes highest-confidence zones locally after upload',
      fix: 'After pushing `visit_count >= 10` zones to AWS, the script `DELETE`s them from local SQLite—making the device forget its best data! Update `synced_to_aws = 1` instead.'
    },
    {
      sev: 'High', file: 'src/monitorAgent.py:38, 44, 49',
      issue: 'Temp ÷10 bug, wrong process name & missing CSV column',
      fix: 'Termux already outputs °C (`33.3`, not `333`); remove `/ 10.0`. Change `"livenetworkprediction.py"` → `"live_deadzone_predictor.py"`. Include `monitor_ram` in CSV row & header.'
    },
    {
      sev: 'High', file: 'src/network_data_collector.py:10 vs prediction.py:7',
      issue: 'Mismatched DB paths & missing `init_db()` call',
      fix: 'Collector uses `~/networkpredict/network_intel.db`; prediction uses relative `"network_intel.db"`. Share one config constant and call `init_db()` on startup.'
    },
    {
      sev: 'High', file: 'src/network_data_prediction.py:9-10',
      issue: 'Hardcoded private IP `10.201.10.40:5000` over plain HTTP',
      fix: 'No TLS, no auth, no spatial/timestamp obfuscation (contradicting PDF §5.1). Externalize endpoint via env var, enforce HTTPS + token auth, and strip PII.'
    },
    {
      sev: 'Medium', file: 'README.md / Technical_Design.pdf vs src/',
      issue: 'RAM Guard & FIFO pruning not implemented',
      fix: 'Both docs highlight a `/proc/meminfo` (>25% free) RAM Guard and FIFO disk pruning. Zero memory/disk check code exists in `src/`. Implement or mark as planned.'
    },
    {
      sev: 'Medium', file: 'Docs vs CSV vs Python Code',
      issue: '3 conflicting connectivity scoring models',
      fix: 'PDF §6.1 defines continuous CHI, PDF §7/HTML define 4-tier RSRP/RSRQ, and Python code runs 5-tier equal-weight (RSRP/RSRQ/Ping/Loss) + ≤20 cap. Consolidate to one spec.'
    },
    {
      sev: 'Medium', file: 'src/network_data_collector.py:165-168',
      issue: 'Battery <15% exits permanently instead of retrying',
      fix: 'Architecture diagram says "Retry after 15min", but code `break`s forever. Also calls `termux-wake-unlock` without ever acquiring `termux-wake-lock`.'
    },
    {
      sev: 'Medium', file: 'src/monitorAgent.py:14, 33-40',
      issue: 'Shell injection pattern & silent glitch defaults',
      fix: 'Replace `shell=True` `ps | grep` with Python `/proc` scanning. Log `None` on battery API errors instead of defaulting to `100% / 0.0°C` (which caused the 3 glitch rows).'
    },
    {
      sev: 'Medium', file: 'src/mapGenerater.py:26-29, 71',
      issue: 'Broken `except` fallback & corner-centered circles',
      fix: 'Fallback runs the exact same failing SQL query and breaks tuple unpacking. Offset circle coords by `+0.0005` so 60m radius aligns with grid center (matching predictor).'
    },
    {
      sev: 'Low', file: 'Repository hygiene & size',
      issue: '212 MB repo (110 MB MP4s in Git), `.DS_Store`, no license',
      fix: 'Move MP4s out of Git (YouTube links already exist in README), add `.gitignore` + LICENSE + `pytest` unit tests + pinned `requirements.txt`.'
    },
    {
      sev: 'Low', file: 'README.md:32, 39 & filenames',
      issue: 'Incorrect setup commands & typos',
      fix: 'Fix `cd netguard-predictive-connectivity`, `python collector.py`, `screenshorts/`, `preducted_sample_data.csv`, and `mapGenerater.py`.'
    },
    {
      sev: 'Low', file: 'Data/preducted_sample_data.csv & index.html',
      issue: 'Single-carrier bias & low visit counts',
      fix: '99.6% of CSV rows (457/459) and 99.8% of zones (652/653) are Airtel LTE; 93.3% of zones have 1–2 visits. Expand multi-carrier (Jio/Vi/BSNL) and 5G NR (`ssRsrp`) sampling.'
    }
  ];

  let activeKey = FILE_META[0].key;

  function formatBackticks(str) {
    return window.NG.escapeHtml(str).replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function highlightLine(line) {
    // Single-pass safe tokenizer so HTML attributes are never corrupted
    const re = /(#.*$)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(import|from|def|class|return|if|elif|else|for|while|in|not|and|or|try|except|finally|with|as|True|False|None|break|continue|is|pass|lambda)\b|\b(\d+(?:\.\d+)?)\b/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) out += window.NG.escapeHtml(line.slice(last, m.index));
      const tok = window.NG.escapeHtml(m[0]);
      if (m[1]) out += `<span class="tok-com">${tok}</span>`;
      else if (m[2]) out += `<span class="tok-str">${tok}</span>`;
      else if (m[3]) out += `<span class="tok-kw">${tok}</span>`;
      else if (m[4]) out += `<span class="tok-num">${tok}</span>`;
      last = m.index + m[0].length;
    }
    if (last < line.length) out += window.NG.escapeHtml(line.slice(last));
    return out;
  }

  function renderFileList() {
    document.getElementById('codeFileList').innerHTML = FILE_META.map(f => {
      const code = (window.NETGUARD_SOURCES || {})[f.key] || '';
      const lines = code.split(/\r?\n/).length;
      const issueCount = f.bugLines.length + f.warnLines.length;
      return `
        <button class="file-item ${f.key === activeKey ? 'active' : ''}" data-file-key="${f.key}">
          <span class="fname">${f.path}</span>
          <span class="fmeta">
            <span>${lines} lines</span>
            <span style="color:${f.bugLines.length ? '#f87171' : '#fbbf24'};">${f.role}</span>
          </span>
        </button>
      `;
    }).join('');
  }

  function renderCode() {
    const meta = FILE_META.find(f => f.key === activeKey);
    const raw = (window.NETGUARD_SOURCES || {})[activeKey] || '';
    const lines = raw.split(/\r?\n/);

    document.getElementById('codeActiveName').textContent = meta.path;
    document.getElementById('codeActiveMeta').textContent = `${lines.length} lines`;
    document.getElementById('btnDownloadCode').href = 'src/' + meta.key;
    document.getElementById('btnDownloadCode').download = meta.key;
    document.getElementById('codeFileNotes').innerHTML = formatBackticks(meta.notes);

    const bugSet = new Set(meta.bugLines);
    const warnSet = new Set(meta.warnLines);
    document.getElementById('codePre').innerHTML = lines.map((ln, i) => {
      const n = i + 1;
      const cls = bugSet.has(n) ? 'bug-line' : (warnSet.has(n) ? 'warn-line' : '');
      return `<div class="code-line ${cls}"><span class="ln">${n}</span><span class="lc">${highlightLine(ln)}</span></div>`;
    }).join('');
  }

  function renderReview() {
    const sevFilter = document.getElementById('reviewSeverityFilter').value;
    const rows = REVIEW_ITEMS.filter(r => sevFilter === 'ALL' || r.sev === sevFilter);
    document.getElementById('reviewCountBadge').textContent = `${rows.length} finding${rows.length === 1 ? '' : 's'}`;

    const sevBadge = (s) => s === 'Critical' ? 'b-dead' : s === 'High' ? 'b-poor' : s === 'Medium' ? 'b-fair' : 'b-info';
    document.getElementById('reviewTableBody').innerHTML = rows.map(r => `
      <tr>
        <td><span class="badge ${sevBadge(r.sev)}">${r.sev}</span></td>
        <td class="mono" style="font-size:0.74rem; white-space:normal; min-width:140px;">${window.NG.escapeHtml(r.file)}</td>
        <td class="wrap-cell"><strong>${formatBackticks(r.issue)}</strong></td>
        <td class="wrap-cell text-soft">${formatBackticks(r.fix)}</td>
      </tr>
    `).join('');
  }

  document.getElementById('codeFileList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-file-key]');
    if (!item) return;
    activeKey = item.dataset.fileKey;
    renderFileList();
    renderCode();
  });

  document.getElementById('btnCopyCode').addEventListener('click', async () => {
    const raw = (window.NETGUARD_SOURCES || {})[activeKey] || '';
    try {
      await navigator.clipboard.writeText(raw);
      window.NG.toast(`Copied ${activeKey} to clipboard!`);
    } catch {
      window.NG.toast('Clipboard unavailable—use Download File instead.');
    }
  });

  document.getElementById('reviewSeverityFilter').addEventListener('change', renderReview);

  renderFileList();
  renderCode();
  renderReview();
})();

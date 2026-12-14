/**
 * Cell Count — tool wiring (tools/cell-count/tool.js)
 *
 * The counting UI and maths live in assets/js/labtools-hemocytometer.js
 * (shared with Cell Seeding). This file adds the result panel, sanity
 * warnings, the session log, exports, autosave, Workbench and the
 * "Plan seeding →" hand-off.
 *
 * Test contract (tests/e2e): window.selectMode(i), window.calculate(),
 * inputs #live1 #live2 #dead1 #dead2 #df #vol, #res-density, and the hooks
 * serialize() → { samples: [{ name, conc, unit }] } and
 * state() → { density: <#res-density text>, live1: <#live1 value> }.
 */
(function () {
  'use strict';

  var TOOL = 'cell-count';
  var STORAGE_KEY = 'labtools:cell-count:session:v1';
  var DEFAULT_NAME = 'Cell Suspension';

  labtoolsRegisterToolTypes('cell-count', ['sample-list'], []);

  var $ = function (id) { return document.getElementById(id); };
  var nameEl = $('cc-name');
  var log = [];               // [{ id, name, time, modeId, countAll, live1…vol, avgLive, viability, density, total }]
  var lastResult = null;
  var saver = null;
  var restoring = false;

  // ── Formatting ─────────────────────────────────────────────────────────────

  function sci(n) { return labtoolsFormatSci(n, 3); }
  function compact(n) { return labtoolsFormatCompact(n, 3); }
  function pct(n) { return Number.isFinite(n) ? n.toFixed(1) + '%' : '—'; }
  function sampleName() { return nameEl.value.trim(); }
  function modeLabel(modeId) {
    var m = (MODES || []).filter(function (x) { return x.id === Number(modeId); })[0];
    return m ? m.tag.replace(/\n/g, ' ') : '';
  }

  // ── Mount the shared counting component ────────────────────────────────────

  var hemo = labtoolsMountHemocytometer($('cc-hemo'), {
    idPrefix: '',
    docsHref: '../../docs/counting-modes.html',
    onChange: function (result) {
      lastResult = result;
      render(result);
      if (!restoring && saver) saver.schedule();
    },
  });
  lastResult = hemo.getResult();

  // ── Result rendering ──────────────────────────────────────────────────────

  function setStat(id, tone) {
    var el = $(id);
    ['is-good', 'is-warn', 'is-bad', 'is-muted'].forEach(function (c) { el.classList.remove(c); });
    if (tone) el.classList.add('is-' + tone);
  }

  function render(r) {
    var ok = r.ok;
    var hero = $('cc-hero');
    hero.classList.toggle('is-muted', !ok);
    $('cc-hero-label').textContent = r.countAll ? 'Cell concentration' : 'Live cells';
    $('res-density').textContent = ok ? sci(r.density) : '—';
    $('res-density-note').textContent = 'cells/mL';

    var sub;
    if (ok) {
      sub = compact(r.density) + '/mL';
      if (Number.isFinite(r.viability)) sub += ' · ' + r.viability.toFixed(1) + '% viable';
      if (Number.isFinite(r.totalCells)) sub += ' · ' + sci(r.totalCells) + ' total';
    } else if (Object.keys(r.errors).some(function (k) { return k !== 'vol'; }) && r.live.n > 0) {
      sub = 'Fix the highlighted field to see the concentration.';
    } else {
      sub = 'Enter a live count to see the concentration.';
    }
    $('cc-hero-sub').textContent = sub;

    // Viability
    if (r.countAll) {
      $('res-via').textContent = 'N/A';
      $('res-via-note').textContent = 'count-all mode';
      setStat('cc-stat-via', 'muted');
    } else if (Number.isFinite(r.viability)) {
      $('res-via').textContent = r.viability.toFixed(1) + '%';
      $('res-via-note').textContent = (r.dead.n === 2 ? 'avg of 2 dead counts' : 'from dead count') +
        ' · ' + (r.viabilityTone === 'good' ? 'good' : r.viabilityTone === 'warn' ? 'fair' : 'low');
      setStat('cc-stat-via', r.viabilityTone);
    } else {
      $('res-via').textContent = '—';
      $('res-via-note').textContent = r.dead.n > 0 ? 'waiting for live count' : 'enter dead counts';
      setStat('cc-stat-via', 'muted');
    }

    // Total
    $('res-total-label').textContent = r.countAll ? 'Total cells' : 'Total live cells';
    if (Number.isFinite(r.totalCells)) {
      $('res-total').textContent = sci(r.totalCells);
      $('res-total-note').textContent = 'in ' + r.volML + ' mL';
      setStat('cc-stat-total', null);
    } else {
      $('res-total').textContent = '—';
      $('res-total-note').textContent = ok ? 'enter resuspension volume' : '—';
      setStat('cc-stat-total', 'muted');
    }

    // Average count
    if (r.live.n > 0 && Number.isFinite(r.live.avg) && !r.errors.live1 && !r.errors.live2) {
      $('res-avg').textContent = r.live.avg.toFixed(1);
      $('res-avg-note').textContent = r.live.n === 2 ? 'avg of 2 counts' : 'single count';
      setStat('cc-stat-avg', null);
    } else {
      $('res-avg').textContent = '—';
      $('res-avg-note').textContent = 'from counts';
      setStat('cc-stat-avg', 'muted');
    }

    // Warnings (never block)
    var box = $('cc-warnings');
    box.innerHTML = '';
    r.warnings.forEach(function (w) {
      if (w.code === 'df-below-1' && !r.ok) return;
      var div = document.createElement('div');
      div.className = 'lt-alert lt-alert-warn';
      div.textContent = w.message;
      box.appendChild(div);
    });

    // Sample badge
    var badge = $('cc-result-sample');
    badge.hidden = !sampleName();
    badge.textContent = sampleName();

    // Dock (phones)
    $('cc-dock-label').textContent = r.countAll ? 'Cells' : 'Live cells';
    $('cc-dock-value').textContent = ok ? sci(r.density) + ' /mL' : '—';

    // Actions
    $('cc-add-log-btn').disabled = !ok;
    updatePlanLink(r);
  }

  function updatePlanLink(r) {
    var a = $('cc-plan-btn');
    var base = typeof labtoolsToolHref === 'function' ? labtoolsToolHref('seeding-calc') : null;
    if (!r.ok || !(r.density > 0) || !base) {
      a.removeAttribute('href');
      a.setAttribute('aria-disabled', 'true');
      a.title = r.ok ? 'Count live cells first (concentration must be greater than 0)' : 'Enter a count first';
      return;
    }
    var q = '?density=' + encodeURIComponent(String(r.density));
    if (Number.isFinite(r.volML)) q += '&vol=' + encodeURIComponent(String(r.volML));
    if (sampleName()) q += '&name=' + encodeURIComponent(sampleName());
    a.href = base + q;
    a.removeAttribute('aria-disabled');
    a.removeAttribute('title');
  }

  $('cc-plan-btn').addEventListener('click', function (e) {
    if (this.getAttribute('aria-disabled') === 'true') {
      e.preventDefault();
      labtoolsToast('Enter a live count first', { tone: 'info' });
    } else if (saver) {
      saver.saveNow();
    }
  });

  nameEl.addEventListener('input', function () {
    render(lastResult);
    if (saver) saver.schedule();
  });
  nameEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); hemo.focus(); }
  });

  // ── Export rows (same Field/Value rows as v1; new rows appended) ───────────

  function getExportRows() {
    var s = hemo.getState();
    var r = lastResult || hemo.getResult();
    var mode = (MODES || []).filter(function (m) { return m.id === s.modeId; })[0] || MODES[0];
    var viability = s.countAll ? 'N/A' : pct(r.viability);
    return [
      ['Field', 'Value'],
      ['Counting mode', mode.tag.replace(/\n/g, ' ')],
      ['Formula', mode.formulaNote],
      ['Count all cells', s.countAll ? 'Yes' : 'No'],
      ['Live count 1', s.live1 || ''],
      ['Live count 2', s.live2 || ''],
      ['Dead count 1', s.dead1 || ''],
      ['Dead count 2', s.dead2 || ''],
      ['Dilution factor', s.df || ''],
      ['Resuspension volume (mL)', s.vol || ''],
      ['Average live count', r.live.n > 0 && Number.isFinite(r.live.avg) ? r.live.avg.toFixed(1) : '—'],
      ['Viability', viability],
      ['Final concentration (cells/mL)', fmt(r.density)],
      ['Total cells', fmt(r.totalCells)],
      ['Sample name', sampleName()],
    ];
  }

  function resultText() {
    var r = lastResult;
    if (!r || !r.ok) return '';
    var lines = [];
    if (sampleName()) lines.push(sampleName());
    lines.push((r.countAll ? 'Cells: ' : 'Live cells: ') + sci(r.density) + ' cells/mL (' + fmt(r.density) + ')');
    if (Number.isFinite(r.viability)) lines.push('Viability: ' + r.viability.toFixed(1) + '%');
    if (Number.isFinite(r.totalCells)) {
      lines.push((r.countAll ? 'Total cells: ' : 'Total live cells: ') + sci(r.totalCells) + ' in ' + r.volML + ' mL');
    }
    lines.push('Average count: ' + r.live.avg.toFixed(1) + ' (' + modeLabel(r.modeId) + ', DF ' + r.df + ')');
    lines.push('');
    getExportRows().slice(1).forEach(function (row) {
      if (row[0] === 'Sample name' && !row[1]) return;
      lines.push(row[0] + ': ' + row[1]);
    });
    return lines.join('\n');
  }

  labtoolsCopyButton($('cc-copy-btn'), resultText);

  $('cc-csv-btn').addEventListener('click', function () {
    if (!lastResult || !lastResult.ok) { labtoolsToast('Enter a live count first', { tone: 'info' }); return; }
    labtoolsDownloadText('cell-count-results.csv', labtoolsToCsv(getExportRows(), { eol: '\n' }),
      'text/csv;charset=utf-8');
    labtoolsToast('Downloaded cell-count-results.csv', { tone: 'success' });
  });

  // ── Session log ───────────────────────────────────────────────────────────

  function logRowFromCurrent() {
    var s = hemo.getState();
    var r = lastResult;
    return {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: sampleName(),
      time: Date.now(),
      modeId: s.modeId, countAll: s.countAll,
      live1: s.live1, live2: s.live2, dead1: s.dead1, dead2: s.dead2, df: s.df, vol: s.vol,
      avgLive: r.live.avg,
      viability: Number.isFinite(r.viability) ? r.viability : null,
      density: r.density,
      total: Number.isFinite(r.totalCells) ? r.totalCells : null,
    };
  }

  function logName(row, i) { return row.name || 'Sample ' + (i + 1); }

  function renderLog() {
    var body = $('cc-log-body');
    $('cc-log-count').textContent = String(log.length);
    var none = log.length === 0;
    $('cc-log-csv-btn').disabled = none;
    $('cc-log-wb-btn').disabled = none;
    $('cc-log-clear-btn').disabled = none;
    if (none) {
      body.innerHTML = '<div class="lt-empty cc-log-empty"><div class="lt-empty-title">No samples logged yet</div>' +
        '<div class="lt-empty-text">Use <strong>Add to log</strong> after each count to build a table you can export.</div></div>';
      return;
    }
    var esc = labtoolsEscapeHtml;
    var rows = log.map(function (row, i) {
      var via = row.countAll ? 'N/A' : (Number.isFinite(row.viability) ? row.viability.toFixed(1) + '%' : '—');
      return '<tr data-id="' + esc(row.id) + '">' +
        '<td class="cc-log-name">' + esc(logName(row, i)) + '</td>' +
        '<td>' + esc(modeLabel(row.modeId)) + '</td>' +
        '<td class="num">' + (Number.isFinite(row.avgLive) ? row.avgLive.toFixed(1) : '—') + '</td>' +
        '<td class="num">' + via + '</td>' +
        '<td class="num">' + esc(sci(row.density)) + '</td>' +
        '<td class="num">' + (row.total === null ? '—' : esc(sci(row.total))) + '</td>' +
        '<td class="num">' + esc(new Date(row.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) + '</td>' +
        '<td class="cc-log-del"><button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon" ' +
          'data-del="' + esc(row.id) + '" aria-label="Remove ' + esc(logName(row, i)) + ' from the log">×</button></td>' +
      '</tr>';
    }).join('');
    body.innerHTML = '<div class="lt-table-wrap cc-log-wrap"><table class="lt-table lt-table--compact cc-log-table">' +
      '<thead><tr><th scope="col">Sample</th><th scope="col">Mode</th><th scope="col" class="num">Live avg</th>' +
      '<th scope="col" class="num">Viability</th><th scope="col" class="num">Cells/mL</th>' +
      '<th scope="col" class="num">Total</th><th scope="col" class="num">Time</th>' +
      '<th scope="col"><span class="lt-sr-only">Remove</span></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  $('cc-log-body').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-del]');
    if (!btn) return;
    var idx = log.findIndex(function (r) { return r.id === btn.getAttribute('data-del'); });
    if (idx === -1) return;
    var removed = log.splice(idx, 1)[0];
    renderLog();
    if (saver) saver.schedule();
    labtoolsToast('Removed “' + logName(removed, idx) + '” from the log', {
      action: { label: 'Undo', onAction: function () {
        log.splice(Math.min(idx, log.length), 0, removed);
        renderLog();
        if (saver) saver.schedule();
      } },
    });
  });

  $('cc-add-log-btn').addEventListener('click', function () {
    if (!lastResult || !lastResult.ok) return;
    var row = logRowFromCurrent();
    log.push(row);
    var label = logName(row, log.length - 1);
    var snapshot = { hemo: hemo.getState(), name: nameEl.value };
    // Ready for the next sample: keep mode, DF and volume; clear counts + name.
    hemo.reset({ keep: ['modeId', 'df', 'vol'] });
    nameEl.value = '';
    renderLog();
    render(lastResult);
    if (saver) saver.schedule();
    nameEl.focus();
    labtoolsToast('Added “' + label + '” to the log', {
      tone: 'success',
      action: { label: 'Undo', onAction: function () {
        log = log.filter(function (r) { return r.id !== row.id; });
        nameEl.value = snapshot.name;
        hemo.setState(snapshot.hemo);
        renderLog();
        if (saver) saver.schedule();
      } },
    });
  });

  function logCsv() {
    var rows = [['Sample', 'Time', 'Counting mode', 'Count all cells', 'Live count 1', 'Live count 2',
      'Dead count 1', 'Dead count 2', 'Dilution factor', 'Resuspension volume (mL)', 'Average live count',
      'Viability (%)', 'Concentration (cells/mL)', 'Total cells']];
    log.forEach(function (r, i) {
      rows.push([
        logName(r, i), labtoolsFormatTimestamp(r.time), modeLabel(r.modeId), r.countAll ? 'Yes' : 'No',
        labtoolsParseNumber(r.live1), labtoolsParseNumber(r.live2), labtoolsParseNumber(r.dead1),
        labtoolsParseNumber(r.dead2), labtoolsParseNumber(r.df), labtoolsParseNumber(r.vol),
        Number.isFinite(r.avgLive) ? Number(r.avgLive.toFixed(2)) : null,
        Number.isFinite(r.viability) ? Number(r.viability.toFixed(2)) : null,
        r.density, r.total,
      ]);
    });
    return labtoolsToCsv(rows);
  }

  $('cc-log-csv-btn').addEventListener('click', function () {
    if (!log.length) return;
    labtoolsDownloadText('cell-count-log.csv', logCsv(), 'text/csv;charset=utf-8');
    labtoolsToast('Downloaded cell-count-log.csv', { tone: 'success' });
  });

  $('cc-log-clear-btn').addEventListener('click', function () {
    if (!log.length) return;
    labtoolsConfirmDialog({
      title: 'Clear the session log?',
      message: 'This removes all ' + log.length + ' logged sample' + (log.length === 1 ? '' : 's') +
        ' from this browser. Export the CSV first if you need it.',
      confirmText: 'Clear log',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      log = [];
      renderLog();
      if (saver) saver.schedule();
    });
  });

  // ── Workbench ─────────────────────────────────────────────────────────────

  /** Current result as a sample-list payload (conc is null when there is no result). */
  function serializeForWorkbench() {
    var r = lastResult || hemo.getResult();
    return {
      samples: [{
        name: sampleName() || DEFAULT_NAME,
        conc: r.ok ? r.density : null,
        unit: 'cells/mL',
      }],
    };
  }

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#wb-save-btn',
    serialize: function () { return lastResult && lastResult.ok ? serializeForWorkbench() : null; },
    suggestLabel: function () {
      return sampleName() || ('Cell Count ' + labtoolsFormatTimestamp(Date.now()).slice(0, 10));
    },
    metadata: function () { return { sampleCount: 1, unit: 'cells/mL' }; },
  });

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#cc-log-wb-btn',
    serialize: function () {
      if (!log.length) return null;
      return {
        samples: log.map(function (r, i) {
          return { name: logName(r, i), conc: Number.isFinite(r.density) ? r.density : null, unit: 'cells/mL' };
        }),
      };
    },
    suggestLabel: function () { return 'Cell counts ' + labtoolsFormatTimestamp(Date.now()).slice(0, 10); },
    metadata: function () { return { sampleCount: log.length, unit: 'cells/mL' }; },
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializeForWorkbench,
    state: function () {
      return {
        density: $('res-density').textContent,
        live1: $('live1').value,
      };
    },
  });

  // ── Test-contract globals ─────────────────────────────────────────────────
  window.selectMode = function (id) { hemo.selectMode(Number(id)); };   // test contract
  window.calculate = function () { return hemo.update(); };             // test contract

  // ── Reset ─────────────────────────────────────────────────────────────────

  function hasCounts() { return !hemo.isEmpty() || !!sampleName(); }

  function clearCounts() {
    hemo.reset({ keep: ['modeId', 'df'] });
    nameEl.value = '';
    render(lastResult);
    if (saver) saver.schedule();
  }

  $('cc-reset-btn').addEventListener('click', function () {
    if (!hasCounts()) { clearCounts(); return; }
    labtoolsConfirmDialog({
      title: 'Reset the count?',
      message: 'Clears the counts, volume and sample name. The counting mode, dilution factor and session log are kept.',
      confirmText: 'Reset',
      danger: true,
    }).then(function (ok) { if (ok) { clearCounts(); hemo.focus(); } });
  });

  function startFresh() {
    var snapshot = getState();
    hemo.reset();
    nameEl.value = '';
    log = [];
    renderLog();
    render(lastResult);
    saver.clear();
    labtoolsToast('Started fresh', {
      action: { label: 'Undo', onAction: function () { applyState(snapshot); saver.schedule(); } },
    });
  }

  // ── Autosave ──────────────────────────────────────────────────────────────

  function getState() {
    var h = hemo.getState();
    var untouched = hemo.isEmpty() && !sampleName() && !log.length && h.modeId === 1 &&
      String(h.df).trim() === '20' && !h.countAll;
    if (untouched) return null;
    return { hemo: h, name: nameEl.value, log: log };
  }

  function applyState(s) {
    if (!s || typeof s !== 'object') return;
    restoring = true;
    try {
      nameEl.value = typeof s.name === 'string' ? s.name : '';
      log = Array.isArray(s.log) ? s.log.filter(function (r) { return r && typeof r === 'object' && r.id; }) : [];
      if (s.hemo) hemo.setState(s.hemo);
      renderLog();
      render(hemo.getResult());
    } finally {
      restoring = false;
    }
  }

  saver = labtoolsAutosave({ key: STORAGE_KEY, getState: getState, applyState: applyState });
  var restored = saver.restore();
  renderLog();
  render(hemo.getResult());
  if (restored.restored) {
    labtoolsRestoreNotice($('cc-notices'), { savedAt: restored.savedAt, onStartFresh: startFresh });
  }

  // Hide the phone result dock while the hero itself is on screen.
  if (typeof IntersectionObserver === 'function') {
    var dock = $('cc-dock');
    new IntersectionObserver(function (entries) {
      var e = entries[0];
      dock.classList.toggle('cc-dock-hidden', e.isIntersecting || e.boundingClientRect.top < 0);
    }).observe($('cc-hero'));
  }
})();

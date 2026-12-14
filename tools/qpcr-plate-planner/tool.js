/**
 * qPCR Plate Planner — page wiring (v2, ported from origin/dev; D-21, brief §6.10).
 *
 * Pure planning lives in ./qpp-core.js (`qppCore`). This file owns the DOM:
 * factor and gene rows (labtools-rows), combination toggles, layout options,
 * the read-only plate preview, autosave, Workbench wiring and the hand-offs to
 * the Layout Planner and qPCR Analysis (save, then navigate with ?wbLoad=<id>).
 *
 * Storage: labtools:qpcr-plate-planner:session:v1 (params only).
 * Test hooks (labtoolsRegisterTestHooks): serialize, apply, state,
 * readParams, applyParams.
 */
(function () {
  'use strict';

  var TOOL = 'qpcr-plate-planner';
  var SESSION_KEY = 'labtools:qpcr-plate-planner:session:v1';
  var C = window.qppCore;

  // Literal declaration (unit tests scan for it).
  labtoolsRegisterToolTypes('qpcr-plate-planner', ['plate-layout'], ['sample-list']);

  function $(id) { return document.getElementById(id); }
  var esc = labtoolsEscapeHtml;

  var params = C.defaultParams();
  var result = null;
  var activePlate = 0;
  var comboSig = null;
  var restoring = false;
  var saver = null;
  var wb = null;
  var factorRows = null;
  var geneRows = null;

  // ── Rows: factors ─────────────────────────────────────────────────────────

  var FACTOR_COLUMNS = [
    { key: 'name', label: 'Factor', type: 'text', placeholder: 'e.g. Treatment', width: '11rem', maxlength: 60 },
    { key: 'values', label: 'Values', type: 'text', placeholder: 'Comma-separated, e.g. Ctrl, T1, T2', span: 'full', maxlength: 2000 },
  ];

  // ── Rows: genes (name with colour swatch + anchor badge; role radios) ─────

  var GENE_COLUMNS = [
    {
      key: 'name', label: 'Gene', type: 'custom', span: 'full',
      render: function (row, ctx) {
        return '<div class="qpp-gene-name">' +
          '<span class="lt-swatch lt-swatch--lg qpp-gene-swatch" aria-hidden="true"></span>' +
          '<input class="lt-input lt-rows-input" type="text" data-field="name" maxlength="40" autocomplete="off" ' +
          'placeholder="e.g. GAPDH" aria-label="' + ctx.esc(ctx.label) + '" value="' + ctx.esc(row.name || '') + '" />' +
          '<span class="lt-badge lt-badge-blue qpp-anchor-badge" hidden>Anchor</span>' +
          '</div>';
      },
      sync: function (cell, row) {
        var input = cell.querySelector('[data-field="name"]');
        if (input && input !== document.activeElement && input.value !== String(row.name || '')) input.value = row.name || '';
      },
      relabel: function (cell, ctx) {
        var input = cell.querySelector('[data-field="name"]');
        if (input) input.setAttribute('aria-label', ctx.label);
      },
    },
    {
      key: 'role', label: 'Role', type: 'custom', span: 'full', width: '13rem',
      render: function (row, ctx) {
        var name = 'qpp-role-' + row.rowId;
        var opt = function (value, text) {
          return '<label class="qpp-role-opt"><input class="qpp-role-input" type="radio" data-field="role" name="' +
            ctx.esc(name) + '" value="' + value + '"' + (row.role === value ? ' checked' : '') + ' />' +
            '<span>' + text + '</span></label>';
        };
        return '<div class="qpp-role" role="radiogroup" aria-label="Role, ' + ctx.esc(ctx.rowLabel) + '">' +
          opt('reference', 'Reference') + opt('target', 'Target') + '</div>';
      },
      sync: function (cell, row) {
        Array.prototype.forEach.call(cell.querySelectorAll('[data-field="role"]'), function (r) {
          r.checked = r.value === row.role;
        });
      },
      relabel: function (cell, ctx) {
        var g = cell.querySelector('.qpp-role');
        if (g) g.setAttribute('aria-label', 'Role, ' + ctx.rowLabel);
      },
    },
  ];

  function stripIds(list) {
    return list.map(function (r) {
      var out = {};
      Object.keys(r).forEach(function (k) { if (k !== 'rowId') out[k] = r[k]; });
      return out;
    });
  }

  // Undo for a deleted row (the rows component replaces the last row with a
  // blank one; then the blank is refilled instead of adding a second row).
  function offerUndo(rows, change, what, onRestore) {
    var removed = change.row;
    if (!removed) return;
    var label = removed.name ? ' (' + removed.name + ')' : '';
    labtoolsToast('Deleted ' + what + label, {
      action: {
        label: 'Undo',
        onAction: function () {
          if (change.replacedId && rows.indexOf(change.replacedId) !== -1) {
            rows.updateRow(change.replacedId, removed);
            onRestore();
          } else {
            rows.add(removed, change.index);
          }
        },
      },
    });
  }

  function onFactorsChange(list, change) {
    params.factors = list;
    if (change.type === 'input') { scheduleRecompute(); return; }
    if (change.type === 'remove') {
      offerUndo(factorRows, change, 'factor', function () { params.factors = factorRows.getRows(); recomputeNow(); });
    }
    recomputeNow();
  }

  function onGenesChange(list, change) {
    params.genes = list;
    if (change.type === 'input' && change.key === 'name') { scheduleRecompute(); return; }
    if (change.type === 'remove') {
      offerUndo(geneRows, change, 'gene', function () { params.genes = geneRows.getRows(); recomputeNow(); });
    }
    recomputeNow();
  }

  // ── Recompute ─────────────────────────────────────────────────────────────

  function recompute() {
    params.skip = C.pruneSkip(params);
    result = C.plan(params, { palette: window.LABTOOLS_PALETTE });
    render();
    if (!restoring && saver) saver.schedule();
  }

  var scheduleRecompute = labtoolsDebounce(recompute, 120);

  function recomputeNow() {
    scheduleRecompute.cancel();
    recompute();
  }

  // ── Render ────────────────────────────────────────────────────────────────

  function render() {
    renderError();
    renderStats();
    renderDock();
    renderRowIssues();
    renderGeneDecor();
    renderCombos();
    renderOptions();
    renderPlates();
    renderLegend();
    renderSampleKey();
  }

  function renderError() {
    var el = $('qpp-error');
    if (result.ok) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.innerHTML = '<div class="lt-callout-title">Can’t build the plates yet</div>' + esc(result.error.message);
  }

  function setStat(id, value, ok) {
    $(id).textContent = ok ? String(value) : '—';
  }

  function renderStats() {
    var s = result.stats;
    var ok = result.ok;
    ['qpp-stat-samples', 'qpp-stat-genes', 'qpp-stat-plates', 'qpp-stat-wells'].forEach(function (id) {
      $(id).classList.toggle('is-muted', !ok);
    });
    setStat('qpp-n-samples', s.samples, ok || s.samples > 0);
    setStat('qpp-n-genes', s.genes, ok || s.genes > 0);
    setStat('qpp-n-plates', s.plates, ok);
    setStat('qpp-n-wells', s.wellsUsed, ok);
    $('qpp-n-free').textContent = ok ? s.wellsFree + ' free of ' + s.wellsTotal : '—';
  }

  function renderDock() {
    $('qpp-dock-label').textContent = 'Plate plan';
    $('qpp-dock-value').textContent = result.ok
      ? result.stats.plates + ' plate' + (result.stats.plates === 1 ? '' : 's') + ' · ' + result.stats.wellsUsed + ' wells'
      : 'Can’t build yet';
    $('qpp-dock').classList.toggle('is-bad', !result.ok);
  }

  function quoteList(list) {
    return list.map(function (v) { return '“' + v + '”'; }).join(', ');
  }

  // Inline row messages: repeated factor values (placed once) and gene names
  // that repeat an earlier row (the duplicate row itself is flagged).
  function renderRowIssues() {
    if (!factorRows || !geneRows) return;
    var issues = C.rowIssues(params);
    var fBy = {};
    issues.factors.forEach(function (it) { fBy[it.index] = it; });
    params.factors.forEach(function (f, i) {
      var it = fBy[i];
      factorRows.setCellState(f.rowId, 'values', it ? 'warning' : null,
        it ? quoteList(it.duplicates) + ' listed more than once; placed once' : '');
    });
    var gBy = {};
    issues.genes.forEach(function (it) { gBy[it.index] = it; });
    params.genes.forEach(function (g, i) {
      var it = gBy[i];
      var msg = !it ? '' : it.reserved ? '“NTC” is reserved for the control wells'
        : 'Same name as Gene ' + (it.duplicateOf + 1);
      geneRows.setCellState(g.rowId, 'name', it ? 'invalid' : null, msg);
    });
  }

  function renderGeneDecor() {
    if (!geneRows) return;
    var anchorAt = C.anchorIndex(params);
    var anchorId = anchorAt === -1 ? null : params.genes[anchorAt].rowId;
    var tbody = $('qpp-genes');
    params.genes.forEach(function (g, i) {
      var tr = tbody.querySelector('tr[data-row-id="' + cssEscape(g.rowId) + '"]');
      if (!tr) return;
      var name = String(g.name || '').trim();
      var swatch = tr.querySelector('.qpp-gene-swatch');
      if (swatch) {
        var color = name ? result.colors[name] : null;
        if (color) swatch.style.setProperty('--swatch', color);
        else swatch.style.removeProperty('--swatch');
      }
      var isAnchor = g.rowId === anchorId;
      var badge = tr.querySelector('.qpp-anchor-badge');
      if (badge) badge.hidden = !isAnchor;
      var rm = tr.querySelector('[data-rows-action="remove"]');
      if (rm) {
        rm.disabled = isAnchor;
        rm.title = isAnchor ? 'The anchor gene can’t be removed. Switch it to target first.' : 'Delete';
        rm.setAttribute('aria-label', 'Delete Gene ' + (i + 1) + (isAnchor ? ' (anchor, can’t be removed)' : ''));
      }
    });
  }

  function cssEscape(s) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(s));
    return String(s).replace(/["\\]/g, '\\$&');
  }

  function renderCombos() {
    var host = $('qpp-combos');
    var all = result.allSamples;
    var included = all.filter(function (s) { return !C.isSkipped(params.skip, s.id); }).length;
    $('qpp-combo-count').textContent = included + ' of ' + all.length + ' included';
    $('qpp-combos-empty').hidden = all.length > 0;
    $('qpp-combos-all').disabled = !all.length || included === all.length;
    $('qpp-combos-none').disabled = !all.length || included === 0;

    var sig = all.map(function (s) { return s.id; }).join('\u0001');
    if (sig !== comboSig) {
      var focusedId = null;
      if (host.contains(document.activeElement)) focusedId = document.activeElement.getAttribute('data-combo');
      host.innerHTML = all.map(function (s) {
        return '<button type="button" class="qpp-combo" data-combo="' + esc(s.id) + '" aria-pressed="true" title="Sample ID: ' +
          esc(s.id) + '"><span class="qpp-combo-mark" aria-hidden="true"></span><span class="qpp-combo-label">' + esc(s.display) + '</span></button>';
      }).join('');
      comboSig = sig;
      if (focusedId !== null) {
        var again = host.querySelector('[data-combo="' + cssEscape(focusedId) + '"]');
        if (again) again.focus();
      }
    }
    Array.prototype.forEach.call(host.querySelectorAll('.qpp-combo'), function (btn) {
      var on = !C.isSkipped(params.skip, btn.getAttribute('data-combo'));
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.querySelector('.qpp-combo-mark').textContent = on ? '✓' : '✕';
    });
  }

  function renderOptions() {
    var fit = result.stats.maxBands;
    $('qpp-bands-help').textContent = 'Up to ' + fit + ' fit with ' + params.replicates + ' replicate' + (params.replicates === 1 ? '' : 's');
    var input = $('qpp-bands');
    // A typed value out of 1–6 keeps its own message (onOptionInput).
    if (readIntInput(input, 1, 6) === null) return;
    setFieldMessage(input, params.bandsPerPlate > fit
      ? params.bandsPerPlate + ' bands don’t fit with ' + params.replicates + ' replicates' : '');
  }

  function sampleNumbers() {
    var map = Object.create(null);
    result.samples.forEach(function (s, i) { map[s.label] = i + 1; });
    return map;
  }

  function plateTableHtml(plate, numbers) {
    var fmt = labtoolsPlateFormat(plate.plateType);
    var rep = params.replicates;
    var width = 2 * rep;
    var bands = C.plateBands(plate, rep, params.bandsPerPlate);
    var named = bands.map(function (g, b) { return g ? g + (b === 0 ? ' (anchor)' : '') : 'empty'; });
    // Band boundaries are drawn as a divider line (not colour alone).
    var start = function (c) { return c > 0 && c % width === 0 && c < bands.length * width ? ' is-band-start' : ''; };
    var html = '<table class="qpp-plate"><caption class="lt-sr-only">' + esc(plate.name) + ' — bands: ' + esc(named.join(', ')) + '</caption>';
    html += '<thead><tr class="qpp-band-row"><td></td>';
    bands.forEach(function (g, b) {
      var anchor = g && b === 0;
      html += '<th scope="colgroup" colspan="' + width + '" class="qpp-band' + (g ? '' : ' is-empty') + (anchor ? ' is-anchor' : '') +
        start(b * width) + '" title="' + esc(g ? g + (anchor ? ' · anchor' : '') : 'Empty band') + '">' +
        (anchor ? '<span class="qpp-band-anchor" aria-hidden="true">⚓</span>' : '') + esc(g || 'empty') +
        (anchor ? '<span class="lt-sr-only"> (anchor)</span>' : '') + '</th>';
    });
    var rest = fmt.cols - bands.length * width;
    if (rest > 0) html += '<td colspan="' + rest + '"></td>';
    html += '</tr><tr><td></td>';
    fmt.colLabels.forEach(function (c, ci) { html += '<th scope="col" class="qpp-col' + start(ci) + '">' + esc(c) + '</th>'; });
    html += '</tr></thead><tbody>';
    fmt.rowLabels.forEach(function (rowLabel, r) {
      html += '<tr><th scope="row" class="qpp-rowhead">' + esc(rowLabel) + '</th>';
      for (var c = 0; c < fmt.cols; c++) {
        var id = labtoolsWellId(r, c);
        var a = plate.assignments[id];
        var edge = start(c);
        if (!a) {
          html += '<td class="qpp-well is-empty' + edge + '"><span class="qpp-dot"></span><span class="lt-sr-only">' + id + ' empty</span></td>';
        } else if (a.content === 'NTC') {
          html += '<td class="qpp-well is-ntc' + edge + '" title="' + id + ' · NTC"><span class="qpp-dot" aria-hidden="true">N</span>' +
            '<span class="lt-sr-only">' + id + ' NTC</span></td>';
        } else {
          var n = numbers[a.sample] || '';
          html += '<td class="qpp-well' + edge + '" title="' + esc(id + ' · ' + a.gene + ' · ' + a.sample) + '">' +
            '<span class="qpp-dot" aria-hidden="true" style="--qpp-well:' + esc(a.color) + ';--qpp-well-text:' +
            labtoolsContrastText(a.color) + '">' + n + '</span><span class="lt-sr-only">' + esc(id + ' ' + a.gene + ', ' + a.sample) + '</span></td>';
        }
      }
      html += '</tr>';
    });
    html += '</tbody></table>';
    var wells = Object.keys(plate.assignments).length;
    html += '<p class="qpp-plate-meta">' + esc(plate.name) + ' · ' + wells + ' wells · ' +
      esc(bands.filter(Boolean).join(', ')) + '</p>';
    return html;
  }

  function renderPlates() {
    var host = $('qpp-plates');
    host.innerHTML = '';
    if (!result.ok) return;
    var plates = result.packed.plates;
    if (activePlate >= plates.length) activePlate = 0;
    var numbers = sampleNumbers();
    if (plates.length === 1) {
      var single = document.createElement('div');
      single.className = 'qpp-plate-panel';
      single.innerHTML = plateTableHtml(plates[0], numbers);
      host.appendChild(single);
      return;
    }
    var nav = document.createElement('div');
    nav.className = 'lt-tabs qpp-plate-tabs';
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Plates');
    host.appendChild(nav);
    plates.forEach(function (plate, i) {
      var tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'lt-tab';
      tab.id = 'tab-qpp-plate-' + i;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'qpp-plate-panel-' + i);
      tab.textContent = plate.name.replace(/^Plate /, 'P');
      tab.setAttribute('aria-label', plate.name);
      nav.appendChild(tab);
      var panel = document.createElement('div');
      panel.className = 'qpp-plate-panel';
      panel.id = 'qpp-plate-panel-' + i;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.tabIndex = 0;
      panel.hidden = i !== activePlate;
      panel.innerHTML = plateTableHtml(plate, numbers);
      host.appendChild(panel);
    });
    labtoolsTabs(nav, {
      initial: 'qpp-plate-' + activePlate,
      onChange: function (id) { activePlate = Number(String(id).split('-').pop()) || 0; },
    });
  }

  function renderLegend() {
    var host = $('qpp-legend');
    host.hidden = !result.ok;
    if (!result.ok) { host.innerHTML = ''; return; }
    var items = result.genes.map(function (g) {
      var note = g.name === result.anchor ? 'anchor' : g.role;
      return '<li class="qpp-legend-item"><span class="lt-swatch lt-swatch--lg" style="--swatch:' + esc(result.colors[g.name]) +
        '" aria-hidden="true"></span><span class="qpp-legend-name">' + esc(g.name) + '</span><span class="qpp-legend-role">' + note + '</span></li>';
    });
    if (params.ntc) {
      items.push('<li class="qpp-legend-item"><span class="qpp-legend-ntc" aria-hidden="true">N</span>' +
        '<span class="qpp-legend-name">NTC</span><span class="qpp-legend-role">no-template control</span></li>');
    }
    host.innerHTML = '<ul class="qpp-legend-list">' + items.join('') + '</ul>' +
      '<p class="lt-help">⚓ marks the anchor band. Numbers in wells are sample numbers, listed below.</p>';
  }

  function renderSampleKey() {
    $('qpp-sample-key-wrap').hidden = !result.ok;
    $('qpp-sample-key').innerHTML = result.ok
      ? result.samples.map(function (s) { return '<li>' + esc(s.label) + '</li>'; }).join('')
      : '';
  }

  // ── Combinations ──────────────────────────────────────────────────────────

  function toggleCombo(id) {
    if (C.isSkipped(params.skip, id)) delete params.skip[id];
    else params.skip[id] = true;
    recomputeNow();
  }

  function setAllCombos(include) {
    var skip = Object.create(null);
    if (!include) result.allSamples.forEach(function (s) { skip[s.id] = true; });
    params.skip = skip;
    recomputeNow();
  }

  // ── Options ───────────────────────────────────────────────────────────────

  function readIntInput(input, lo, hi) {
    var n = labtoolsParseNumber(input.value);
    if (!Number.isFinite(n) || Math.round(n) !== n || n < lo || n > hi) return null;
    return n;
  }

  function setFieldMessage(input, message) {
    var field = input.closest('.lt-field');
    field.classList.toggle('is-invalid', !!message);
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    $(input.id + '-msg').textContent = message || '';
  }

  // Out-of-range text stays visible with a message (the plan keeps the last
  // valid value until it is fixed); it is never silently reverted.
  function onOptionInput(input, key, lo, hi) {
    var n = readIntInput(input, lo, hi);
    if (n === null) {
      setFieldMessage(input, 'Enter a whole number from ' + lo + ' to ' + hi + ' (planning with ' + params[key] + ' until then).');
      return;
    }
    setFieldMessage(input, '');
    var before = params[key];
    params[key] = n;
    if (key === 'replicates' && n > before) {
      var fit = C.maxBands(n, params.plateType);
      if (fit >= 1 && params.bandsPerPlate > fit) {
        params.bandsPerPlate = fit;
        $('qpp-bands').value = String(fit);
        setFieldMessage($('qpp-bands'), '');
        labtoolsToast('Gene bands per plate lowered to ' + fit + ' so ' + n + ' replicates fit', { tone: 'info' });
      }
    }
    scheduleRecompute();
  }

  function syncOptionInputs() {
    $('qpp-replicates').value = String(params.replicates);
    $('qpp-bands').value = String(params.bandsPerPlate);
    $('qpp-ntc').checked = !!params.ntc;
    setFieldMessage($('qpp-replicates'), '');
    setFieldMessage($('qpp-bands'), '');
  }

  // ── State in / out ────────────────────────────────────────────────────────

  function readParams() {
    var p = C.normalizeParams(params);
    p.factors = stripIds(p.factors);
    p.genes = stripIds(p.genes);
    return p;
  }

  function applyParams(p) {
    var n = C.normalizeParams(p);
    restoring = true;
    try {
      params = n;
      factorRows.setRows(n.factors.map(function (f) { return { name: f.name, values: f.values }; }));
      geneRows.setRows(n.genes.map(function (g) { return { name: g.name, role: g.role }; }));
      params.factors = factorRows.getRows();
      params.genes = geneRows.getRows();
      syncOptionInputs();
      comboSig = null;
      activePlate = 0;
      recomputeNow();
    } finally {
      restoring = false;
    }
  }

  function serializeLayout() {
    return result && result.ok ? result.layout : null;
  }

  function hasData() {
    return !C.isDefault(params);
  }

  // Workbench apply: a sample-list seeds one "Sample" factor (dev behaviour).
  function applySampleList(data) {
    var factor = C.factorFromSampleList(data);
    if (!factor) throw new Error('that sample list has no sample names');
    factorRows.setRows([factor]);
    params.factors = factorRows.getRows();
    recomputeNow();
    if (saver) saver.schedule();
  }

  // ── Hand-offs ─────────────────────────────────────────────────────────────

  function guardPlan() {
    if (result && result.ok) return true;
    labtoolsToast(result && result.error ? result.error.message : 'Nothing to save yet', { tone: 'warn' });
    var callout = $('qpp-error');
    if (!callout.hidden && callout.scrollIntoView) callout.scrollIntoView({ block: 'nearest' });
    return false;
  }

  var HANDOFF_TITLES = {
    'microplate-layout-planner': 'Save, then open in Layout Planner',
    'qpcr-analysis': 'Save, then open in qPCR Analysis',
  };

  function handoff(toolId) {
    if (!guardPlan()) return;
    wb.saveItem({
      title: HANDOFF_TITLES[toolId],
      confirmText: 'Save and open',
      message: 'The layout is saved to the Workbench in this browser, then opens in the next tool.',
      uniqueName: true,
    }).then(function (item) {
      if (!item) return;
      var href = labtoolsToolHref(toolId);
      if (!href) return;
      if (saver) saver.saveNow();
      window.location.href = href + '?wbLoad=' + encodeURIComponent(item.id);
    });
  }

  // ── Reset ─────────────────────────────────────────────────────────────────

  function startOver(withUndo) {
    var snapshot = readParams();
    applyParams(C.defaultParams());
    if (saver) saver.clear();
    labtoolsToast('Started over', withUndo === false ? {} : {
      action: { label: 'Undo', onAction: function () { applyParams(snapshot); if (saver) saver.schedule(); } },
    });
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  function init() {
    factorRows = labtoolsEditableRows('#qpp-factors', {
      columns: FACTOR_COLUMNS,
      rows: params.factors,
      minRows: 1,
      blankRow: function () { return { name: '', values: '' }; },
      rowLabel: function (i) { return 'Factor ' + (i + 1); },
      removeLabel: 'Delete',
      onChange: onFactorsChange,
    });
    geneRows = labtoolsEditableRows('#qpp-genes', {
      columns: GENE_COLUMNS,
      rows: params.genes,
      minRows: 1,
      blankRow: function () { return { name: '', role: 'target' }; },
      rowLabel: function (i) { return 'Gene ' + (i + 1); },
      removeLabel: 'Delete',
      onChange: onGenesChange,
    });
    params.factors = factorRows.getRows();
    params.genes = geneRows.getRows();

    $('qpp-add-factor').addEventListener('click', function () {
      var id = factorRows.add({ name: 'Factor ' + (factorRows.count() + 1), values: '' });
      factorRows.focusCell(id, 'values');
    });
    $('qpp-add-gene').addEventListener('click', function () {
      var id = geneRows.add({ name: '', role: 'target' });
      geneRows.focusCell(id, 'name');
    });

    $('qpp-combos').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-combo]');
      if (btn) toggleCombo(btn.getAttribute('data-combo'));
    });
    $('qpp-combos-all').addEventListener('click', function () { setAllCombos(true); });
    $('qpp-combos-none').addEventListener('click', function () { setAllCombos(false); });

    labtoolsNumberSteppers(document.querySelector('.qpp-options'));
    $('qpp-replicates').addEventListener('input', function (e) { onOptionInput(e.target, 'replicates', 1, 4); });
    $('qpp-bands').addEventListener('input', function (e) { onOptionInput(e.target, 'bandsPerPlate', 1, 6); });
    ['qpp-replicates', 'qpp-bands'].forEach(function (id) {
      $(id).addEventListener('blur', function () { scheduleRecompute.flush(); });
    });

    // Phone result dock: jumps to the plate plan; hidden while it is on screen.
    $('qpp-dock').addEventListener('click', function () {
      var card = $('qpp-result-card');
      card.scrollIntoView({ block: 'start' });
      $('qpp-result-title').focus({ preventScroll: true });
    });
    if (typeof IntersectionObserver === 'function') {
      new IntersectionObserver(function (entries) {
        var e = entries[0];
        $('qpp-dock').classList.toggle('qpp-dock-hidden', e.isIntersecting || e.boundingClientRect.top < 0);
      }).observe($('qpp-result-card'));
    }
    $('qpp-ntc').addEventListener('change', function (e) { params.ntc = e.target.checked; recomputeNow(); });

    wb = labtoolsWireWorkbench({
      tool: TOOL,
      loadButton: '#wb-load-btn',
      serialize: serializeLayout,
      suggestLabel: function () { return result && result.ok ? C.suggestLabel(result) : ''; },
      metadata: function () { return result && result.ok ? C.metadata(result) : null; },
      apply: applySampleList,
      hasData: hasData,
    });
    // Save is bound here so an incomplete plan explains itself instead of
    // showing "Nothing to save yet".
    $('wb-save-btn').addEventListener('click', function () { if (guardPlan()) wb.save(); });
    $('qpp-load-samples').addEventListener('click', function () { wb.load(); });
    $('qpp-to-planner').addEventListener('click', function () { handoff('microplate-layout-planner'); });
    $('qpp-to-qpcr').addEventListener('click', function () { handoff('qpcr-analysis'); });

    $('qpp-reset').addEventListener('click', function () {
      if (!hasData()) { startOver(false); return; }
      labtoolsConfirmDialog({
        title: 'Start over?',
        message: 'Clears your factors, genes, skipped combinations and options and returns to the example plan.',
        confirmText: 'Start over',
        danger: true,
      }).then(function (ok) { if (ok) startOver(true); });
    });

    saver = labtoolsAutosave({
      key: SESSION_KEY,
      getState: function () { return hasData() ? readParams() : null; },
      applyState: applyParams,
    });
    var restored = saver.restore();
    if (!restored.restored) recomputeNow();
    else {
      labtoolsRestoreNotice($('qpp-notices'), {
        savedAt: restored.savedAt,
        onStartFresh: function () { startOver(true); },
      });
    }
  }

  init();

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializeLayout,
    apply: function (data, type) {
      if (type && type !== 'sample-list') throw new Error('qpcr-plate-planner consumes sample-list only');
      applySampleList(data);
      return true;
    },
    state: function () {
      var s = result.stats;
      return {
        samples: s.samples,
        genes: s.genes,
        plates: s.plates,
        wells: s.wellsUsed,
        combos: s.combos,
        included: result.allSamples.filter(function (x) { return !C.isSkipped(params.skip, x.id); }).length,
        anchor: result.anchor,
        error: result.error ? result.error.code : null,
      };
    },
    readParams: readParams,
    applyParams: function (p) { applyParams(p); if (saver) saver.schedule(); return true; },
  });
})();

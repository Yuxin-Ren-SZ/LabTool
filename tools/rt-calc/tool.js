/**
 * RT Calculator — UI wiring (tool.js)
 * ====================================
 * Kit & reaction settings, sample import/editing, master mix with overage,
 * bench sheet, exports, autosave, Workbench and test hooks.
 * Pure logic lives in rt-core.js (rt* globals); shared helpers come from
 * labtools-common.js / labtools-ui.js / labtools-workbench.js.
 */
(function () {
  'use strict';

  var TOOL = 'rt-calc';
  var AUTOSAVE_KEY = 'labtools:rt-calc:session:v1';
  var LEGACY_KEY = 'rt-calc-state';   // v1 key — only ever removed
  var EXPORT_FILE = 'rt-calc-results.csv';
  var DASH = '—';

  var $ = function (id) { return document.getElementById(id); };
  var esc = labtoolsEscapeHtml;

  var el = {
    main: $('main'),
    preset: $('cfgPreset'),
    modeTabs: $('modeTabs'),
    kitFields: $('rtKitFields'),
    reagentRow: $('reagentRow'),
    editDetails: $('rtEditReaction'),
    fldSuperMix: $('fldSuperMix'),
    fldMasterMix: $('fldMasterMix'),
    fldPrimer: $('fldRandomPrimer'),
    lblPrimer: $('lblPrimer'),
    summary: $('rtSummary'),
    count: $('rtSampleCount'),
    dropzone: $('rtDropzone'),
    dropzoneSub: $('rtDropzoneSub'),
    fileInput: $('fileInput'),
    importError: $('rtImportError'),
    paste: $('rtPaste'),
    csv: $('csvTextarea'),
    btnParse: $('btnParse'),
    tableTools: $('rtTableTools'),
    bulkScale: $('rtBulkScale'),
    table: $('sampleTable'),
    tbody: $('sampleBody'),
    includeAll: $('rtIncludeAll'),
    empty: $('emptyState'),
    addRow: $('manualEntry'),
    manName: $('manName'),
    manConc: $('manConc'),
    btnAdd: $('btnAddManual'),
    overageMode: $('rtOverageMode'),
    overageValue: $('rtOverageValue'),
    overageUnit: $('rtOverageUnit'),
    settingsAlert: $('rtSettingsAlert'),
    mixEmpty: $('rtMixEmpty'),
    mixBody: $('rtMixBody'),
    mixCallout: $('rtMixCallout'),
    mixStats: $('rtMixStats'),
    mixTable: $('rtMixTable'),
    mixPerHead: $('rtMixPerHead'),
    pipetTable: $('rtPipetTable'),
    sheet: $('rtBenchSheet'),
    btnPrint: $('btnPrint'),
    btnCopy: $('btnCopyCSV'),
    btnDownload: $('btnDownloadCSV'),
    btnReset: $('btnReset'),
  };

  /** Settings fields: normalised key → input element id. */
  var FIELDS = {
    baseVol: 'cfgBaseVol', superMix: 'cfgSuperMix', masterMix: 'cfgMasterMix',
    primer: 'cfgRandomPrimer', targetRNA: 'cfgTargetRNA', reactions: 'cfgReactions',
    maxRNAVol: 'cfgMaxRNAVol',
  };
  var FIELD_DEFAULTS = {
    baseVol: '20', superMix: '4', masterMix: '4', primer: '1',
    targetRNA: '1000', reactions: '1', maxRNAVol: '19',
  };

  // ── State ─────────────────────────────────────────────────────────────────
  var samples = [];            // { id, name, conc, concRaw, a260_280, a260_230, scale, include, concBad }
  var nextId = 1;
  var mode = 'super';
  var primerName = RT_DEFAULTS.primerName;
  var overage = { mode: 'percent', pct: '10', extra: '1' };
  var importInfo = null;       // { fileName, count } of the last file/paste import
  var lastFile = null;         // { name, text } — lets #btnParse re-parse a loaded file
  var view = null;             // last computed { norm, valid, results }
  var restoreNotice = null;    // handle from labtoolsRestoreNotice when shown

  function toNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'string' && v.trim()) {
      var n = labtoolsParseNumber(v);
      return isNaN(n) ? null : n;
    }
    return null;
  }
  function makeSample(src, i) {
    var s = src || {};
    var conc = toNum(s.conc);
    var scale = Number(s.scale);
    var name = s.name === undefined || s.name === null ? '' : String(s.name).trim();
    var validConc = conc !== null && conc > 0 ? conc : null;
    return {
      id: 's' + (nextId++),
      name: name || 'Sample ' + ((i || 0) + 1),
      conc: validConc,
      concRaw: validConc === null ? '' : String(validConc),
      a260_280: toNum(s.a260_280),
      a260_230: toNum(s.a260_230),
      scale: [1, 1.5, 2].indexOf(scale) !== -1 ? scale : -1,
      include: s.include !== false,
      concBad: false,
    };
  }
  function findSample(id) {
    for (var i = 0; i < samples.length; i++) if (samples[i].id === id) return samples[i];
    return null;
  }

  // ── Formatting ────────────────────────────────────────────────────────────
  function f1(v) { return typeof v === 'number' && isFinite(v) ? v.toFixed(1) : DASH; }
  function trimNum(v, places) {
    if (typeof v !== 'number' || !isFinite(v)) return DASH;
    var p = Math.pow(10, places === undefined ? 2 : places);
    return String(Math.round(v * p) / p);
  }
  function plural(n, word, pl) { return n + ' ' + (Number(n) === 1 ? word : (pl || word + 's')); }

  // ── Settings ──────────────────────────────────────────────────────────────
  function fieldInput(key) { return $(FIELDS[key]); }
  function rawSettings() {
    var raw = { mode: mode, primerName: primerName, overageMode: overage.mode };
    Object.keys(FIELDS).forEach(function (k) { raw[k] = fieldInput(k).value; });
    raw.overageValue = el.overageValue.value;
    return raw;
  }
  function relevantErrors(errors) {
    var out = {};
    Object.keys(errors).forEach(function (k) {
      if (mode === 'super' && (k === 'masterMix' || k === 'primer')) return;
      if (mode === 'master' && k === 'superMix') return;
      out[k] = errors[k];
    });
    return out;
  }
  function setFieldError(input, msg) {
    var field = input.closest('.lt-field');
    var msgEl = $(input.id + '-msg');
    if (field) field.classList.toggle('is-invalid', !!msg);
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    if (msgEl) msgEl.textContent = msg || '';
  }

  function showModeFields() {
    el.fldSuperMix.hidden = mode !== 'super';
    el.fldMasterMix.hidden = mode === 'super';
    el.fldPrimer.hidden = mode === 'super';
    el.lblPrimer.textContent = primerName;
  }

  /** Apply a kit preset: mode, reagent volumes and primer label (v1 behaviour). */
  function applyPreset(key) {
    var p = RT_KIT_PRESETS[key];
    if (!p) return;
    mode = p.mode;
    fieldInput('baseVol').value = String(p.baseVol);
    if (p.mode === 'super') {
      fieldInput('superMix').value = String(p.superMix);
    } else {
      fieldInput('masterMix').value = String(p.masterMix);
      fieldInput('primer').value = String(p.primer);
      primerName = p.primerName;
    }
    modeCtl.set(mode, { silent: true });
    showModeFields();
  }

  function isEdited(cfg) {
    var p = RT_KIT_PRESETS[el.preset.value];
    if (!p) return false;
    if (cfg.mode !== p.mode || cfg.baseVol !== p.baseVol) return true;
    if (p.mode === 'super') return cfg.superMix !== p.superMix;
    return cfg.masterMix !== p.masterMix || cfg.primer !== p.primer || cfg.primerName !== p.primerName;
  }

  // ── Compute + render ──────────────────────────────────────────────────────
  function compute() {
    var norm = rtNormalizeSettings(rawSettings());
    norm.errors = relevantErrors(norm.errors);
    var calcErrors = Object.keys(norm.errors).filter(function (k) { return k !== 'overageValue'; });
    var valid = calcErrors.length === 0;
    var results = samples.map(function (s) { return valid ? rtCalcSample(s.conc, s.scale, norm.cfg) : null; });
    return { norm: norm, valid: valid, results: results, calcErrors: calcErrors };
  }

  function render() {
    view = compute();
    renderSettings(view);
    renderSamples(view);
    renderMix(view);
    renderSheet(view);
  }

  function renderSettings(v) {
    Object.keys(FIELDS).forEach(function (k) { setFieldError(fieldInput(k), v.norm.errors[k]); });
    setFieldError(el.overageValue, v.norm.errors.overageValue);
    var hidden = ['baseVol', 'superMix', 'masterMix', 'primer'].some(function (k) { return v.norm.errors[k]; });
    if (hidden && !el.editDetails.open) el.editDetails.open = true;

    if (!v.valid) {
      el.summary.textContent = 'Fix the highlighted reaction settings to see volumes.';
      el.settingsAlert.hidden = false;
      el.settingsAlert.textContent = 'Volumes are hidden until the highlighted settings are fixed.';
      return;
    }
    el.settingsAlert.hidden = true;
    var c = v.norm.cfg;
    var reag = rtBaseReagents(c);
    var reagText = Object.keys(reag).map(function (n) {
      return '<strong>' + esc(trimNum(reag[n])) + ' µL</strong> ' + esc(n);
    }).join(' + ');
    var free = +(c.baseVol - rtTotalReagentVol(c, 1)).toFixed(1);
    el.summary.innerHTML =
      '<strong>' + esc(trimNum(c.baseVol)) + ' µL</strong> reaction with ' + reagText +
      ' — <strong>' + esc(trimNum(free)) + ' µL</strong> left for RNA + water. ' +
      'Target <strong>' + esc(trimNum(c.targetRNA)) + ' ng</strong> RNA per 1× reaction; Auto uses 1.5× (' +
      esc(trimNum(+(c.targetRNA * 1.5).toFixed(0))) + ' ng) or 2× (' + esc(trimNum(+(c.targetRNA * 2).toFixed(0))) +
      ' ng) when it fits, with at most <strong>' + esc(trimNum(c.maxRNAVol)) + ' µL</strong> RNA.' +
      (isEdited(c) ? ' <span class="lt-badge lt-badge-yellow">Edited</span>' : '');
  }

  // Samples table — rows are keyed by sample id and updated in place so
  // typing in a cell never loses focus or caret position.
  var ROW_HTML =
    '<td class="rt-col-check"><label class="rt-check-hit"><input type="checkbox" data-field="include" /></label></td>' +
    '<td class="rt-col-idx" data-cell="idx"></td>' +
    '<td><input class="lt-table-input rt-name" type="text" data-field="name" autocomplete="off" spellcheck="false" /></td>' +
    '<td class="num"><input class="lt-table-input rt-conc" type="text" inputmode="decimal" data-field="conc" autocomplete="off" /></td>' +
    '<td class="num" data-cell="r280"></td>' +
    '<td class="num" data-cell="r230"></td>' +
    '<td><select class="lt-select" data-field="scale">' +
      RT_SCALES.map(function (s) { return '<option value="' + s.value + '">' + s.label + '</option>'; }).join('') +
    '</select></td>' +
    '<td class="num rt-out rt-out-rna" data-cell="rna"></td>' +
    '<td class="num rt-out" data-cell="water"></td>' +
    '<td class="num" data-cell="used"></td>' +
    '<td class="num" data-cell="cdna"></td>' +
    '<td data-cell="status"></td>' +
    '<td><button class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon rt-del" type="button" data-action="delete">×</button></td>';

  function buildRow(s) {
    var tr = document.createElement('tr');
    tr.dataset.id = s.id;
    tr.innerHTML = ROW_HTML;
    return tr;
  }
  function cell(tr, name) { return tr.querySelector('[data-cell="' + name + '"]'); }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function setHtml(node, html) { if (node._rtHtml !== html) { node.innerHTML = html; node._rtHtml = html; } }

  function ratioHtml(kind, v) {
    if (v === null || v === undefined) return DASH;
    var flag = rtRatioFlag(kind, v);
    if (!flag) return esc(v.toFixed(2));
    return '<span class="rt-flag" title="' + esc(flag) + '">' + esc(v.toFixed(2)) + ' ⚠</span>' +
      '<span class="lt-sr-only"> ' + esc(flag) + '</span>';
  }

  function statusHtml(s, res, v) {
    if (!v.valid || !res) return DASH;
    if (res.status === 'missing') {
      return '<span class="lt-badge lt-badge-default">' + (s.concBad ? 'Check conc' : 'No conc') + '</span>';
    }
    var label = rtScaleLabel(res.scale);
    if (res.status === 'ok') {
      var note = res.rnaVol > 0 && res.rnaVol < 1
        ? '<span class="rt-status-note is-warn">⚠ Under 1 µL RNA — consider diluting</span>' : '';
      return '<span class="rt-status"><span class="lt-badge lt-badge-green">✓ ' + label +
        (s.scale < 0 ? ' auto' : '') + '</span>' + note + '</span>';
    }
    var reason = res.cappedBy === 'limit' ? trimNum(v.norm.cfg.maxRNAVol) + ' µL limit' : 'reaction volume';
    var short = res.excess > 0 ? ' · ' + res.excess + ' ng below target' : '';
    return '<span class="rt-status"><span class="lt-badge lt-badge-yellow">⚠ Capped ' + label + '</span>' +
      '<span class="rt-status-note">' + esc(reason) + esc(short) + '</span></span>';
  }

  function updateRow(tr, s, i, res, v) {
    var name = s.name;
    setText(cell(tr, 'idx'), String(i + 1));
    var inc = tr.querySelector('[data-field="include"]');
    inc.checked = s.include;
    inc.setAttribute('aria-label', 'Include ' + name);
    var nameIn = tr.querySelector('[data-field="name"]');
    if (document.activeElement !== nameIn && nameIn.value !== name) nameIn.value = name;
    nameIn.setAttribute('aria-label', 'Sample name, row ' + (i + 1));
    var concIn = tr.querySelector('[data-field="conc"]');
    if (document.activeElement !== concIn) {
      var cv = s.concBad ? (s.concRaw || '') : (s.conc === null ? '' : String(s.conc));
      if (concIn.value !== cv) concIn.value = cv;
    }
    concIn.setAttribute('aria-label', 'Concentration of ' + name + ' (ng/µL)');
    if (s.concBad) concIn.setAttribute('aria-invalid', 'true'); else concIn.removeAttribute('aria-invalid');
    setHtml(cell(tr, 'r280'), ratioHtml('280', s.a260_280));
    setHtml(cell(tr, 'r230'), ratioHtml('230', s.a260_230));
    var sel = tr.querySelector('[data-field="scale"]');
    if (sel.value !== String(s.scale)) sel.value = String(s.scale);
    sel.setAttribute('aria-label', 'Scale for ' + name);
    var ok = v.valid && res && res.status !== 'missing';
    setText(cell(tr, 'rna'), ok ? f1(res.rnaVol) : DASH);
    setText(cell(tr, 'water'), ok ? f1(res.water) : DASH);
    setText(cell(tr, 'used'), ok ? res.rnaUsed + ' ng' : DASH);
    setText(cell(tr, 'cdna'), ok ? f1(rtCdnaConc(res, v.norm.cfg)) : DASH);
    setHtml(cell(tr, 'status'), statusHtml(s, res, v));
    tr.querySelector('[data-action="delete"]').setAttribute('aria-label', 'Delete ' + name);
    tr.classList.toggle('is-excluded', !s.include);
  }

  function renderSamples(v) {
    var n = samples.length;
    el.count.hidden = !n;
    el.count.textContent = String(n);
    el.empty.hidden = n > 0;
    el.table.hidden = n === 0;
    el.tableTools.hidden = n === 0;

    var live = {};
    samples.forEach(function (s) { live[s.id] = true; });
    Array.prototype.slice.call(el.tbody.children).forEach(function (tr) {
      if (!live[tr.dataset.id]) tr.remove();
    });
    var rows = {};
    Array.prototype.slice.call(el.tbody.children).forEach(function (tr) { rows[tr.dataset.id] = tr; });
    samples.forEach(function (s, i) {
      var tr = rows[s.id] || buildRow(s);
      if (el.tbody.children[i] !== tr) el.tbody.insertBefore(tr, el.tbody.children[i] || null);
      updateRow(tr, s, i, v.results[i], v);
    });

    var included = samples.filter(function (s) { return s.include; }).length;
    el.includeAll.checked = n > 0 && included === n;
    el.includeAll.indeterminate = included > 0 && included < n;
  }

  function mixFor(v) {
    return rtMasterMix(samples, v.norm.cfg, {
      reactions: v.norm.reactions,
      overage: v.norm.errors.overageValue ? { mode: v.norm.overage.mode, value: 0 } : v.norm.overage,
    });
  }
  function overageText(v) {
    var o = v.norm.overage;
    if (v.norm.errors.overageValue) return 'no overage';
    return o.mode === 'extra' ? '+' + plural(trimNum(o.value), 'reaction') : '+' + trimNum(o.value) + ' %';
  }
  /** Included samples with a result, in table order, for the pipetting lists. */
  function tubeRows(v) {
    var out = [];
    samples.forEach(function (s, i) {
      var res = v.results[i];
      if (!s.include || !res || res.status === 'missing') return;
      out.push({ s: s, res: res, mix: rtTotalReagentVol(v.norm.cfg, res.scale),
        total: rtTotalVol(v.norm.cfg, res.scale) });
    });
    return out;
  }

  function renderMix(v) {
    var m = v.valid ? mixFor(v) : null;
    var has = !!(m && m.tubes > 0);
    var canExport = samples.length > 0 && v.valid;
    el.btnPrint.disabled = !has;
    el.btnCopy.disabled = !canExport;
    el.btnDownload.disabled = !canExport;
    el.mixEmpty.hidden = has || !v.valid;
    el.mixBody.hidden = !has;
    if (!has) return;
    var c = v.norm.cfg;
    var perLabel = m.scale ? rtScaleLabel(m.scale) + ' rxn' : '1× rxn';
    var mult = trimNum(m.multiplier);
    var tubesText = plural(m.tubes, 'tube');

    var perTube = m.scale
      ? '<strong>' + f1(m.perRxnTotal) + ' µL</strong> to each tube'
      : '<strong>' + f1(m.perRxnTotal) + ' µL</strong> per 1× reaction to each tube (1.5× tubes ' +
        f1(rtTotalReagentVol(c, 1.5)) + ' µL, 2× tubes ' + f1(rtTotalReagentVol(c, 2)) + ' µL — see the Mix column)';
    var body;
    if (m.lines.length === 1) {
      body = 'Aliquot <strong>' + f1(m.lines[0].total) + ' µL</strong> ' + esc(m.lines[0].name) +
        ' for ' + tubesText + ' (' + esc(overageText(v)) + '), then add ' + perTube + '.';
    } else {
      body = 'Combine ' + m.lines.map(function (l) {
        return '<strong>' + f1(l.total) + ' µL</strong> ' + esc(l.name);
      }).join(' + ') + ' (= <strong>' + f1(m.total) + ' µL</strong>) for ' + tubesText +
        ' (' + esc(overageText(v)) + '), then add ' + perTube + '.';
    }
    setHtml(el.mixCallout, '<div class="lt-callout-title">Master mix</div>' + body);

    var stats = [
      ['Tubes', String(m.tubes), '', v.norm.reactions > 1
        ? plural(m.samples, 'sample') + ' × ' + v.norm.reactions : plural(m.samples, 'sample')],
      ['Mix reactions', mult, '× ' + perLabel, 'incl. ' + overageText(v)],
      ['Water, all tubes', f1(m.waterTotal), 'µL', ''],
    ];
    if (m.skipped || m.missing) {
      var bits = [];
      if (m.skipped) bits.push(m.skipped + ' skipped');
      if (m.missing) bits.push(m.missing + ' without conc');
      stats.push(['Not in mix', String(m.skipped + m.missing), '', bits.join(' · ')]);
    }
    setHtml(el.mixStats, stats.map(function (st) {
      return '<div class="lt-stat"><div class="lt-stat-label">' + esc(st[0]) + '</div>' +
        '<div class="lt-stat-value">' + esc(st[1]) + (st[2] ? '<span class="lt-stat-unit">' + esc(st[2]) + '</span>' : '') +
        '</div>' + (st[3] ? '<div class="lt-stat-sub">' + esc(st[3]) + '</div>' : '') + '</div>';
    }).join(''));

    setText(el.mixPerHead, 'Per ' + perLabel);
    setHtml(el.mixTable.tBodies[0], m.lines.map(function (l) {
      return '<tr><td>' + esc(l.name) + '</td><td class="num">' + f1(l.perRxn) + ' µL</td>' +
        '<td class="num">× ' + mult + '</td><td class="num"><strong>' + f1(l.total) + ' µL</strong></td></tr>';
    }).join(''));
    setHtml(el.mixTable.tFoot, m.lines.length > 1
      ? '<tr><td>Master mix</td><td class="num">' + f1(m.perRxnTotal) + ' µL</td><td></td>' +
        '<td class="num">' + f1(m.total) + ' µL</td></tr>' : '');

    var reps = v.norm.reactions;
    setHtml(el.pipetTable.tBodies[0], tubeRows(v).map(function (t, i) {
      return '<tr><td>' + (i + 1) + '</td><td>' + esc(t.s.name) + (reps > 1 ? ' <span class="lt-muted">× ' + reps + '</span>' : '') +
        '</td><td class="num">' + f1(t.res.water) + '</td><td class="num">' + f1(t.res.rnaVol) +
        '</td><td class="num">' + f1(t.mix) + '</td><td class="num">' + f1(t.total) + '</td></tr>';
    }).join(''));
  }

  function renderSheet(v) {
    var c = v.norm.cfg;
    var kit = RT_KIT_PRESETS[el.preset.value];
    var head = '<h2>RT bench sheet</h2><p class="rt-sheet-meta">' +
      esc(labtoolsFormatTimestamp(Date.now())) + ' · ' + esc(kit ? kit.label : '') +
      (v.valid && isEdited(c) ? ' (edited)' : '') + '</p>';
    var m = v.valid ? mixFor(v) : null;
    if (!m || !m.tubes) {
      setHtml(el.sheet, head + '<p>No samples to set up yet.</p>');
      return;
    }
    var reag = rtBaseReagents(c);
    var html = head + '<p>' + esc(trimNum(c.baseVol)) + ' µL 1× reaction (' +
      Object.keys(reag).map(function (n) { return trimNum(reag[n]) + ' µL ' + n; }).map(esc).join(' + ') +
      ') · target ' + esc(trimNum(c.targetRNA)) + ' ng RNA per 1× reaction · max ' + esc(trimNum(c.maxRNAVol)) +
      ' µL RNA · ' + esc(plural(v.norm.reactions, 'reaction')) + ' per sample</p>';
    var mult = trimNum(m.multiplier);
    html += '<h3>Master mix — ' + esc(plural(m.tubes, 'tube')) + ', ' + esc(overageText(v)) + '</h3>' +
      '<table><thead><tr><th class="rt-box">✓</th><th>Reagent</th><th class="num">Per ' +
      esc(m.scale ? rtScaleLabel(m.scale) : '1×') + ' rxn</th><th class="num">Reactions</th><th class="num">Total</th></tr></thead><tbody>' +
      m.lines.map(function (l) {
        return '<tr><td class="rt-box">☐</td><td>' + esc(l.name) + '</td><td class="num">' + f1(l.perRxn) +
          ' µL</td><td class="num">× ' + mult + '</td><td class="num"><strong>' + f1(l.total) + ' µL</strong></td></tr>';
      }).join('') +
      (m.lines.length > 1 ? '<tr><td></td><td><strong>Master mix</strong></td><td class="num">' + f1(m.perRxnTotal) +
        ' µL</td><td></td><td class="num"><strong>' + f1(m.total) + ' µL</strong></td></tr>' : '') +
      '</tbody></table>';
    html += '<h3>Per tube — pipette water, then RNA, then master mix (µL)</h3>' +
      '<table><thead><tr><th class="rt-box">✓</th><th>#</th><th>Sample</th><th class="num">Conc (ng/µL)</th>' +
      '<th>Scale</th><th class="num">Water</th><th class="num">RNA</th><th class="num">Mix</th><th class="num">Total</th>' +
      '<th>Note</th></tr></thead><tbody>' +
      tubeRows(v).map(function (t, i) {
        var note = t.res.status === 'capped' ? 'Capped: ' + t.res.rnaUsed + ' ng' : t.res.rnaUsed + ' ng';
        if (v.norm.reactions > 1) note += ' · × ' + v.norm.reactions + ' tubes';
        return '<tr><td class="rt-box">☐</td><td>' + (i + 1) + '</td><td>' + esc(t.s.name) + '</td><td class="num">' +
          f1(t.s.conc) + '</td><td>' + rtScaleLabel(t.res.scale) + '</td><td class="num">' + f1(t.res.water) +
          '</td><td class="num">' + f1(t.res.rnaVol) + '</td><td class="num">' + f1(t.mix) + '</td><td class="num">' +
          f1(t.total) + '</td><td>' + esc(note) + '</td></tr>';
      }).join('') + '</tbody></table>';
    if (m.skipped || m.missing) {
      html += '<p class="rt-sheet-meta">Not included: ' + esc([
        m.skipped ? plural(m.skipped, 'skipped sample') : '',
        m.missing ? plural(m.missing, 'sample') + ' without a concentration' : '',
      ].filter(Boolean).join(', ')) + '.</p>';
    }
    html += '<div class="rt-sheet-notes">Notes</div>';
    setHtml(el.sheet, html);
  }

  // ── Changes ───────────────────────────────────────────────────────────────
  function changed() { render(); saver.schedule(); }

  // ── Import ────────────────────────────────────────────────────────────────
  function showImportError(msg) {
    el.importError.textContent = msg ? 'Couldn’t load the data: ' + msg : '';
    el.importError.hidden = !msg;
  }
  function markDropzone() {
    if (importInfo && importInfo.fileName) {
      dz.setLoaded('✓ ' + importInfo.fileName + ' · ' + plural(importInfo.count, 'sample'));
      el.dropzoneSub.textContent = 'Drop or click to load a different file';
    } else {
      dz.reset();
      el.dropzoneSub.textContent = DROPZONE_SUB;
    }
  }

  /** Parse NanoDrop text and replace the samples (undo offered via toast). */
  function importText(text, sourceName) {
    var result = rtParseNanodrop(String(text || '').trim());
    if (result.error) { showImportError(result.error); return false; }
    showImportError('');
    var prev = samples;
    var prevInfo = importInfo;
    samples = result.samples.map(function (s, i) { return makeSample(s, i); });
    importInfo = { fileName: sourceName || null, count: samples.length };
    markDropzone();
    changed();
    labtoolsToast('Loaded ' + plural(samples.length, 'sample') + (sourceName ? ' from ' + sourceName : ''), {
      tone: 'success',
      action: prev.length ? {
        label: 'Undo',
        onAction: function () { samples = prev; importInfo = prevInfo; markDropzone(); changed(); },
      } : undefined,
    });
    return true;
  }

  function onFiles(files) {
    var file = files && files[0];
    if (!file) return;
    labtoolsReadFileAsArrayBuffer(file).then(function (buf) {
      var text = labtoolsDecodeText(buf);
      lastFile = { name: file.name, text: text };
      el.csv.value = text;
      el.btnParse.disabled = !text.trim();
      importText(text, file.name);
    }).catch(function (err) {
      showImportError('couldn’t read “' + file.name + '” (' + (err && err.message ? err.message : err) + ').');
    }).then(function () {
      try { el.fileInput.value = ''; } catch (_) { /* ignore */ }
    });
  }

  // ── Samples: add / edit / delete ──────────────────────────────────────────
  function addSample() {
    var name = el.manName.value.trim();
    var concRaw = el.manConc.value.trim();
    var conc = concRaw ? labtoolsParseNumber(concRaw) : null;
    var bad = false;
    setFieldError(el.manName, name ? '' : 'Enter a sample name');
    if (!name) bad = true;
    if (concRaw && (isNaN(conc) || conc <= 0)) { setFieldError(el.manConc, 'Enter a concentration above 0'); bad = true; }
    else setFieldError(el.manConc, '');
    if (bad) { (name ? el.manConc : el.manName).focus(); return; }
    samples.push(makeSample({ name: name, conc: conc, scale: -1 }, samples.length));
    el.manName.value = '';
    el.manConc.value = '';
    changed();
    el.manName.focus();
  }

  function deleteSample(id) {
    var idx = -1;
    samples.forEach(function (s, i) { if (s.id === id) idx = i; });
    if (idx === -1) return;
    var removed = samples.splice(idx, 1)[0];
    changed();
    var rows = el.tbody.children;
    var focusRow = rows[idx] || rows[idx - 1];
    if (focusRow) focusRow.querySelector('[data-action="delete"]').focus(); else el.manName.focus();
    labtoolsToast('Deleted “' + removed.name + '”', {
      action: {
        label: 'Undo',
        onAction: function () { samples.splice(Math.min(idx, samples.length), 0, removed); changed(); },
      },
    });
  }

  function onTableInput(e) {
    var t = e.target;
    var tr = t.closest('tr[data-id]');
    var s = tr && findSample(tr.dataset.id);
    if (!s) return;
    var f = t.dataset.field;
    if (f === 'name') {
      if (t.value.trim()) s.name = t.value.trim();
    } else if (f === 'conc') {
      var raw = t.value.trim();
      var n = raw ? labtoolsParseNumber(raw) : null;
      s.concRaw = t.value;
      s.concBad = !!raw && (isNaN(n) || n <= 0);
      s.conc = raw && !s.concBad ? n : null;
    } else {
      return;
    }
    changed();
  }
  function onTableChange(e) {
    var t = e.target;
    var tr = t.closest('tr[data-id]');
    var s = tr && findSample(tr.dataset.id);
    if (!s) return;
    var f = t.dataset.field;
    if (f === 'include') s.include = t.checked;
    else if (f === 'scale') s.scale = parseFloat(t.value);
    else if (f === 'name') { t.value = s.name; return; }   // blank → keep the previous name
    else return;
    changed();
  }
  function onTableKeydown(e) {
    var t = e.target;
    if (e.key !== 'Enter' || !t.dataset || (t.dataset.field !== 'name' && t.dataset.field !== 'conc')) return;
    e.preventDefault();
    var tr = t.closest('tr');
    var next = tr && tr.nextElementSibling;
    var target = next ? next.querySelector('[data-field="' + t.dataset.field + '"]') : el.manName;
    target.focus();
    if (typeof target.select === 'function') target.select();
  }

  // ── Exports ───────────────────────────────────────────────────────────────
  function exportRows() {
    var v = view || compute();
    if (!samples.length) return null;
    if (!v.valid) return 'invalid';
    return rtExportRows(samples, v.norm.cfg, { reactions: v.norm.reactions });
  }
  function tsvFrom(rows) {
    return rows.map(function (r) {
      return r.map(function (c) { return c === null || c === undefined ? '' : String(c).replace(/[\t\r\n]+/g, ' '); }).join('\t');
    }).join('\n');
  }

  // ── Workbench + hooks ─────────────────────────────────────────────────────
  function serializeForWorkbench() {
    return {
      samples: samples.map(function (s) {
        return {
          name: s.name || '',
          conc: typeof s.conc === 'number' && isFinite(s.conc) ? s.conc : null,
          unit: 'ng/µL',
          a260_280: typeof s.a260_280 === 'number' && isFinite(s.a260_280) ? s.a260_280 : null,
          a260_230: typeof s.a260_230 === 'number' && isFinite(s.a260_230) ? s.a260_230 : null,
        };
      }),
    };
  }

  function applyFromWorkbench(data, type) {
    if (type === 'conc-data') {
      var results = (data && Array.isArray(data.results)) ? data.results : [];
      if (!samples.length) {
        // Nothing to fill yet: start a sample per result.
        samples = results.filter(function (r) { return r && typeof r === 'object'; })
          .map(function (r, i) { return makeSample({ name: r.sample }, i); });
        importInfo = null;
        markDropzone();
      }
      rtMatchConcResults(samples, results, data && data.unit).forEach(function (m) {
        if (m.conc > 0) {
          samples[m.index].conc = m.conc;
          samples[m.index].concRaw = String(m.conc);
          samples[m.index].concBad = false;
        }
      });
      changed();
    } else if (type === 'sample-list') {
      var list = (data && Array.isArray(data.samples)) ? data.samples : [];
      var next = list.filter(function (s) { return s && typeof s === 'object'; })
        .map(function (s, i) {
          var rawConc = toNum(s.conc);
          var f = rtUnitFactor(s.unit);
          var conc = rawConc !== null && rawConc > 0
            ? (f === 1 ? rawConc : +(rawConc * f).toPrecision(12)) : null;
          return makeSample({ name: s.name, conc: conc, a260_280: s.a260_280, a260_230: s.a260_230, scale: -1 }, i);
        });
      if (next.length) {
        samples = next;
        importInfo = null;
        markDropzone();
        changed();
      }
    }
  }

  function suggestWbLabel() {
    var n = samples.length;
    return 'RT Samples (' + n + ' sample' + (n !== 1 ? 's' : '') + ') ' + new Date().toISOString().slice(0, 10);
  }

  labtoolsRegisterToolTypes('rt-calc', ['sample-list'], ['conc-data', 'sample-list']);

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#wb-save-btn',
    loadButton: '#wb-load-btn',
    serialize: function () { return samples.length ? serializeForWorkbench() : null; },
    suggestLabel: suggestWbLabel,
    metadata: function () { return { sampleCount: samples.length }; },
    apply: applyFromWorkbench,
    hasData: function () { return samples.length > 0; },
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializeForWorkbench,
    apply: applyFromWorkbench,
    state: function () {
      return { sampleCount: samples.length, names: samples.map(function (s) { return s.name; }) };
    },
  });

  // ── Autosave ──────────────────────────────────────────────────────────────
  function isPristine() {
    if (samples.length || el.preset.value !== RT_DEFAULTS.preset || mode !== 'super') return false;
    if (overage.mode !== 'percent' || overage.pct !== '10' || overage.extra !== '1') return false;
    return Object.keys(FIELDS).every(function (k) { return fieldInput(k).value === FIELD_DEFAULTS[k]; });
  }
  function getState() {
    syncOverage();
    if (isPristine()) return null;
    var fields = {};
    Object.keys(FIELDS).forEach(function (k) { fields[k] = fieldInput(k).value; });
    return {
      preset: el.preset.value, mode: mode, primerName: primerName, fields: fields,
      overage: { mode: overage.mode, pct: overage.pct, extra: overage.extra },
      samples: samples.map(function (s) {
        return { name: s.name, conc: s.conc, a260_280: s.a260_280, a260_230: s.a260_230, scale: s.scale, include: s.include };
      }),
      importInfo: importInfo,
    };
  }
  function applyState(st) {
    if (!st || typeof st !== 'object') return;
    if (RT_KIT_PRESETS[st.preset]) el.preset.value = st.preset;
    mode = st.mode === 'master' ? 'master' : 'super';
    if (typeof st.primerName === 'string' && st.primerName) primerName = st.primerName;
    var fields = st.fields || {};
    Object.keys(FIELDS).forEach(function (k) {
      if (typeof fields[k] === 'string') fieldInput(k).value = fields[k];
    });
    var o = st.overage || {};
    overage = {
      mode: o.mode === 'extra' ? 'extra' : 'percent',
      pct: typeof o.pct === 'string' ? o.pct : '10',
      extra: typeof o.extra === 'string' ? o.extra : '1',
    };
    samples = (Array.isArray(st.samples) ? st.samples : []).map(function (s, i) { return makeSample(s, i); });
    importInfo = st.importInfo && typeof st.importInfo === 'object' ? {
      fileName: typeof st.importInfo.fileName === 'string' ? st.importInfo.fileName : null,
      count: Number(st.importInfo.count) || samples.length,
    } : null;
    modeCtl.set(mode, { silent: true });
    showModeFields();
    showOverage();
    markDropzone();
  }

  // ── Overage control ───────────────────────────────────────────────────────
  function syncOverage() {
    if (overage.mode === 'extra') overage.extra = el.overageValue.value;
    else overage.pct = el.overageValue.value;
  }
  function showOverage() {
    overageCtl.set(overage.mode, { silent: true });
    el.overageValue.value = overage.mode === 'extra' ? overage.extra : overage.pct;
    el.overageValue.placeholder = overage.mode === 'extra' ? '1' : '10';
    el.overageUnit.textContent = overage.mode === 'extra' ? 'rxn' : '%';
  }

  // ── Reset ─────────────────────────────────────────────────────────────────
  function resetAll() {
    if (restoreNotice) { restoreNotice.dismiss(); restoreNotice = null; }
    samples = [];
    importInfo = null;
    lastFile = null;
    Object.keys(FIELDS).forEach(function (k) { fieldInput(k).value = FIELD_DEFAULTS[k]; });
    primerName = RT_DEFAULTS.primerName;
    el.preset.value = RT_DEFAULTS.preset;
    applyPreset(RT_DEFAULTS.preset);
    overage = { mode: 'percent', pct: '10', extra: '1' };
    showOverage();
    el.csv.value = '';
    el.btnParse.disabled = true;
    showImportError('');
    markDropzone();
    ['manName', 'manConc'].forEach(function (id) { $(id).value = ''; setFieldError($(id), ''); });
    render();
    saver.clear();
  }

  // ── Wiring ────────────────────────────────────────────────────────────────
  var DROPZONE_SUB = el.dropzoneSub.textContent;
  var modeCtl = labtoolsSegmented(el.modeTabs, {
    value: 'super',
    onChange: function (v) { mode = v === 'master' ? 'master' : 'super'; showModeFields(); changed(); },
  });
  var overageCtl = labtoolsSegmented(el.overageMode, {
    value: 'percent',
    onChange: function (v) { syncOverage(); overage.mode = v === 'extra' ? 'extra' : 'percent'; showOverage(); changed(); },
  });
  var dz = labtoolsDropzone(el.dropzone, { input: el.fileInput, accept: '.csv,.txt,.tsv', onFiles: onFiles });

  // v1 stored state under 'rt-calc-state' but never restored it; drop it.
  labtoolsStore.remove(LEGACY_KEY);

  document.querySelectorAll('input').forEach(function (i) { i.setAttribute('autocomplete', 'off'); });

  el.preset.addEventListener('change', function () { applyPreset(el.preset.value); changed(); });
  [el.kitFields, el.reagentRow].forEach(function (root) {
    root.addEventListener('input', function (e) {
      if (e.target && e.target.id && Object.keys(FIELDS).some(function (k) { return FIELDS[k] === e.target.id; })) changed();
    });
  });
  el.overageValue.addEventListener('input', function () { syncOverage(); changed(); });
  labtoolsNumberSteppers(el.kitFields);
  labtoolsEnterAdvances(el.kitFields);
  labtoolsEnterAdvances(el.reagentRow);

  el.csv.addEventListener('input', function () { el.btnParse.disabled = !el.csv.value.trim(); });
  el.btnParse.addEventListener('click', function () {
    var text = el.csv.value;
    if (!text.trim()) return;
    importText(text, lastFile && lastFile.text === text ? lastFile.name : null);
  });

  el.tbody.addEventListener('input', onTableInput);
  el.tbody.addEventListener('change', onTableChange);
  el.tbody.addEventListener('keydown', onTableKeydown);
  el.tbody.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action="delete"]');
    var tr = btn && btn.closest('tr[data-id]');
    if (tr) deleteSample(tr.dataset.id);
  });
  el.includeAll.addEventListener('change', function () {
    var on = el.includeAll.checked;
    samples.forEach(function (s) { s.include = on; });
    changed();
  });
  el.bulkScale.addEventListener('change', function () {
    if (el.bulkScale.value === '') return;
    var sc = parseFloat(el.bulkScale.value);
    samples.forEach(function (s) { s.scale = sc; });
    el.bulkScale.value = '';
    changed();
  });

  el.btnAdd.addEventListener('click', addSample);
  labtoolsEnterAdvances(el.addRow, { onLast: addSample });
  [el.manName, el.manConc].forEach(function (inp) {
    inp.addEventListener('input', function () {
      if (inp === el.manConc || inp.value.trim()) setFieldError(inp, '');
    });
  });

  labtoolsCopyButton(el.btnCopy, function () {
    var rows = exportRows();
    if (rows === 'invalid') { labtoolsToast('Fix the highlighted settings first', { tone: 'warn' }); return null; }
    return rows ? tsvFrom(rows) : '';
  });
  el.btnDownload.addEventListener('click', function () {
    var rows = exportRows();
    if (!rows) { labtoolsToast('Nothing to export yet', { tone: 'info' }); return; }
    if (rows === 'invalid') { labtoolsToast('Fix the highlighted settings first', { tone: 'warn' }); return; }
    labtoolsDownloadText(EXPORT_FILE, labtoolsToCsv(rows, { eol: '\n' }), 'text/csv;charset=utf-8');
  });
  el.btnPrint.addEventListener('click', function () {
    render();
    window.print();
  });
  el.btnReset.addEventListener('click', function () {
    if (!samples.length && isPristine()) { resetAll(); return; }
    labtoolsConfirmDialog({
      title: 'Reset the calculator?',
      message: samples.length
        ? 'This clears all ' + plural(samples.length, 'sample') + ' and resets the kit and reaction settings.'
        : 'This resets the kit and reaction settings.',
      confirmText: 'Reset',
      danger: true,
    }).then(function (ok) { if (ok) resetAll(); });
  });

  // ── Init ──────────────────────────────────────────────────────────────────
  var saver = labtoolsAutosave({ key: AUTOSAVE_KEY, getState: getState, applyState: applyState });
  Object.keys(FIELDS).forEach(function (k) { fieldInput(k).value = FIELD_DEFAULTS[k]; });
  el.preset.value = RT_DEFAULTS.preset;
  applyPreset(RT_DEFAULTS.preset);
  showOverage();
  var restored = saver.restore();
  render();
  if (restored.restored) {
    restoreNotice = labtoolsRestoreNotice(el.main, { savedAt: restored.savedAt, onStartFresh: resetAll });
  }
})();

/**
 * tool.js — Thermal → Laser Labels
 *
 * Re-flows one-label-per-page thermal PDFs onto a laser label sheet.
 * Steps: Source PDFs → Sheet → Placement → Export.
 *
 *   1. PDFs are read with pdf-lib; pages are grouped by physical size
 *      (±0.5 pt), groups ordered taller → shorter (export order).
 *   2. Each group picks a sheet preset (auto-matched by label size ±0.05 in,
 *      chosen from the shared catalog, or custom geometry).
 *   3. Each group has a placement plan (labtoolsPlacementPlan): start cell +
 *      cells marked used; labels flow into free cells in order. Used cells can
 *      be remembered per preset after downloading.
 *   4. The output PDF draws every source page into its cell, letterboxed and
 *      centred (geometry semantics unchanged: inches, top-left origin, flipped
 *      into PDF space at 72 pt/in).
 *
 * Shared code: labtools-labelsheet.js (presets, geometry, plan, preview,
 * memory, alignment page) and labtools-label-presets.js (catalog).
 * Source PDFs are never stored (D-05); only the sheet choice autosaves.
 */
(function () {
  'use strict';

  var TOOL = 'thermal-to-laser';
  var OUTPUT_FILENAME = 'thermal-to-laser-output.pdf';
  var PRESETS_EXPORT_FILENAME = 'labtools-label-presets.json';
  var SESSION_KEY = 'labtools:thermal-to-laser:sheet:v1';
  var CUSTOM_ID = '__custom__';
  var AUTO_MATCH_TOLERANCE_IN = 0.05;
  var UNIFORM_SIZE_TOLERANCE_PT = 0.5;
  var EDITOR_FIELDS = {
    presetName: 'name', presetVendor: 'vendor', presetSku: 'sku', presetNotes: 'notes',
    pageWidth: 'pageWidth', pageHeight: 'pageHeight', topMargin: 'topMargin', sideMargin: 'leftMargin',
    horizontalPitch: 'horizontalPitch', verticalPitch: 'verticalPitch',
    labelWidth: 'labelWidth', labelHeight: 'labelHeight', columns: 'columns', rows: 'rows',
  };

  // Test contract: element ids above are unchanged from v1 where they existed.
  labtoolsRegisterToolTypes('thermal-to-laser', [], []);

  var state = {
    hasPdfLib: false,
    catalog: { builtin: [], user: [], all: [] },
    query: '',
    sourceDocuments: [],
    sourcePageCount: 0,
    groups: [],
    activeGroup: 0,
    // Sheet choice before any PDF is loaded (also the default for unmatched groups).
    draft: makeHolder(),
    placementReviewed: false,
    output: { bytes: null, url: '', dirty: true, generating: false, error: '' },
  };

  var els = {};
  var tabs = null;
  var picker = null;
  var sourceDropzone = null;
  var groupSegs = {};
  var saver = null;

  function $(id) { return document.getElementById(id); }

  function makeHolder() {
    return { presetId: '', custom: blankCustom(), startAt: 0, used: [], memoryNote: '' };
  }

  function blankCustom() {
    return labtoolsSanitizeLabelPreset({ pageWidth: 8.5, pageHeight: 11, mode: 'laser-sheet' }, { origin: 'editor' });
  }

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    ['lib-error', 'source-dropzone', 'source-pdf', 'browse-downloads-btn', 'source-status', 'source-summary',
      'to-sheet-btn', 'preset-search', 'preset-picker', 'custom-details', 'editor-errors', 'save-preset-btn',
      'preset-summary-title', 'preset-summary-sub', 'preset-summary-badge', 'preset-kv', 'preset-status',
      'alignment-btn', 'to-placement-btn', 'export-presets-btn', 'import-presets-btn', 'import-presets-input',
      'copy-snippet-btn', 'clear-saved-presets-btn', 'copy-fallback', 'sheet-pages', 'layout-summary',
      'start-cell', 'start-cell-msg', 'start-cell-help', 'remember-used', 'memory-note', 'clear-used-btn', 'to-export-btn',
      'generate-pdf-btn', 'download-pdf-btn', 'output-status', 'output-preview', 'reset-btn'].forEach(function (id) {
      els[id] = $(id);
    });

    state.hasPdfLib = labtoolsRequireGlobal('PDFLib', 'Thermal → Laser: pdf-lib (assets/vendor/pdf-lib.min.js) did not load.');
    els['lib-error'].hidden = state.hasPdfLib;
    reloadCatalog();

    tabs = labtoolsTabs('#flow', {
      onChange: function (_next, prev) {
        if (prev === 'placement') state.placementReviewed = true;
        renderAll();
      },
    });
    picker = labtoolsPresetPicker(els['preset-picker'], { onSelect: onPresetPicked, label: 'Label sheet presets' });
    sourceDropzone = labtoolsDropzone(els['source-dropzone'], {
      input: els['source-pdf'], accept: 'application/pdf,.pdf', multiple: true,
      onFiles: function (files) { loadSourceFiles(files); },
    });
    els['browse-downloads-btn'].hidden = !canUseOpenFilePicker();
    els['remember-used'].checked = labtoolsSheetMemory.remember();
    bindEvents();

    saver = labtoolsAutosave({
      key: SESSION_KEY,
      getState: function () {
        var h = activeHolder();
        if (!h.presetId) return null;
        return { presetId: h.presetId, custom: labtoolsNormalizeLabelPreset(h.custom) };
      },
      applyState: function (saved) {
        if (!saved || !saved.presetId) return;
        state.draft.presetId = String(saved.presetId);
        if (saved.custom) state.draft.custom = labtoolsSanitizeLabelPreset(saved.custom, { origin: 'editor' });
      },
    });
    var restored = saver.restore();
    if (restored.restored && state.draft.presetId === CUSTOM_ID) {
      labtoolsRestoreNotice(document.getElementById('main'), {
        savedAt: restored.savedAt,
        message: 'Restored your custom sheet geometry.',
        onStartFresh: function () { state.draft = makeHolder(); saver.clear(); seedEditor(); renderAll(); },
      });
    }
    if (state.draft.presetId && state.draft.presetId !== CUSTOM_ID && !findPreset(state.draft.presetId)) state.draft.presetId = '';
    applyMemory(state.draft);
    seedEditor();
    registerTestHooks();
    renderAll();
  }

  function bindEvents() {
    els['browse-downloads-btn'].addEventListener('click', browseDownloads);
    els['to-sheet-btn'].addEventListener('click', function () { tabs.select('sheet', { focus: true }); });
    els['to-placement-btn'].addEventListener('click', function () { tabs.select('placement', { focus: true }); });
    els['to-export-btn'].addEventListener('click', function () { tabs.select('export', { focus: true }); });
    els['preset-search'].addEventListener('input', function () { state.query = els['preset-search'].value; renderPicker(); });
    Object.keys(EDITOR_FIELDS).forEach(function (id) { $(id).addEventListener('input', onEditorInput); });
    if (typeof labtoolsEnterAdvances === 'function') labtoolsEnterAdvances($('preset-editor'));
    els['save-preset-btn'].addEventListener('click', saveCurrentPreset);
    els['alignment-btn'].addEventListener('click', downloadAlignmentPage);
    els['export-presets-btn'].addEventListener('click', exportPresets);
    els['import-presets-btn'].addEventListener('click', function () { els['import-presets-input'].click(); });
    els['import-presets-input'].addEventListener('change', importPresets);
    els['copy-snippet-btn'].addEventListener('click', copySnippet);
    els['clear-saved-presets-btn'].addEventListener('click', clearUserPresets);
    els['start-cell'].addEventListener('input', onStartCellInput);
    els['remember-used'].addEventListener('change', function () { labtoolsSheetMemory.setRemember(els['remember-used'].checked); });
    els['clear-used-btn'].addEventListener('click', clearUsedCells);
    els['generate-pdf-btn'].addEventListener('click', function () { generateOutputPdf(); });
    els['download-pdf-btn'].addEventListener('click', downloadOutputPdf);
    els['reset-btn'].addEventListener('click', startOver);
  }

  // ─── Presets ──────────────────────────────────────────────────────────────

  function reloadCatalog() {
    state.catalog = labtoolsLabelPresetCatalog({ mode: 'laser-sheet' });
  }

  function findPreset(id) {
    for (var i = 0; i < state.catalog.all.length; i++) if (state.catalog.all[i].id === id) return state.catalog.all[i];
    return null;
  }

  function activeHolder() { return state.groups[state.activeGroup] || state.draft; }

  /** Valid preset for a holder (group or draft), or null. */
  function presetOf(holder) {
    var h = holder || activeHolder();
    if (!h.presetId) return null;
    var p = h.presetId === CUSTOM_ID ? h.custom : findPreset(h.presetId);
    if (!p) return null;
    return labtoolsValidateLabelPreset(p, { requireName: false }).valid ? p : null;
  }

  function presetErrors(holder) {
    var h = holder || activeHolder();
    if (!h.presetId) return ['Choose a sheet preset or enter a custom sheet.'];
    var p = h.presetId === CUSTOM_ID ? h.custom : findPreset(h.presetId);
    if (!p) return ['The selected preset no longer exists.'];
    return labtoolsValidateLabelPreset(p, { requireName: false }).errors;
  }

  function onPresetPicked(id) {
    var h = activeHolder();
    var preset = findPreset(id);
    if (!preset) return;
    h.presetId = id;
    h.custom = labtoolsSanitizeLabelPreset(Object.assign({}, preset, { id: '' }), { origin: 'editor' });
    resetPlacement(h);
    seedEditor();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function onEditorInput() {
    var h = activeHolder();
    h.presetId = CUSTOM_ID;
    h.custom = collectEditor();
    resetPlacement(h);
    markDirty();
    saver.schedule();
    renderAll();
  }

  function collectEditor() {
    var raw = { mode: 'laser-sheet' };
    Object.keys(EDITOR_FIELDS).forEach(function (id) {
      var v = $(id).value;
      var key = EDITOR_FIELDS[id];
      raw[key] = ['name', 'vendor', 'sku', 'notes'].indexOf(key) !== -1 ? v.trim() : labtoolsParseNumber(v);
    });
    return labtoolsSanitizeLabelPreset(raw, { origin: 'editor' });
  }

  function seedEditor() {
    var h = activeHolder();
    var p = h.presetId && h.presetId !== CUSTOM_ID ? findPreset(h.presetId) : h.custom;
    p = p || blankCustom();
    Object.keys(EDITOR_FIELDS).forEach(function (id) {
      var v = p[EDITOR_FIELDS[id]];
      $(id).value = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : (v || '');
    });
  }

  function saveCurrentPreset() {
    var h = activeHolder();
    var p = h.presetId === CUSTOM_ID ? h.custom : findPreset(h.presetId);
    var check = p ? labtoolsValidateLabelPreset(p) : { valid: false, errors: ['Enter the sheet geometry first.'] };
    if (!check.valid) { labtoolsToast(check.errors[0], { tone: 'danger' }); return; }
    var saved = labtoolsUpsertUserLabelPreset(Object.assign({}, p, { mode: 'laser-sheet', id: p._origin === 'user' ? p.id : '' }));
    reloadCatalog();
    h.presetId = saved.id;
    h.custom = labtoolsSanitizeLabelPreset(Object.assign({}, saved, { id: '' }), { origin: 'editor' });
    saver.schedule();
    labtoolsToast('Saved “' + saved.name + '” in this browser', { tone: 'success' });
    renderAll();
  }

  function clearUserPresets() {
    if (!state.catalog.user.length) { labtoolsToast('No browser-saved presets to clear.'); return; }
    labtoolsConfirmDialog({
      title: 'Clear saved presets?',
      message: 'This removes ' + state.catalog.user.length + ' browser-saved preset(s). Shipped presets are not affected.',
      confirmText: 'Clear presets', danger: true,
    }).then(function (ok) {
      if (!ok) return;
      var removed = {};
      state.catalog.user.forEach(function (p) { removed[p.id] = true; });
      labtoolsClearUserLabelPresets({ mode: 'laser-sheet' });
      reloadCatalog();
      state.groups.concat([state.draft]).forEach(function (h) {
        if (removed[h.presetId]) h.presetId = CUSTOM_ID;
      });
      labtoolsToast('Cleared browser-saved presets', { tone: 'success' });
      renderAll();
    });
  }

  function exportPresets() {
    var list = state.catalog.user.length ? state.catalog.user : [];
    var h = activeHolder();
    if (h.presetId === CUSTOM_ID && labtoolsValidateLabelPreset(h.custom).valid) list = list.concat([h.custom]);
    if (!list.length) list = state.catalog.builtin;
    labtoolsDownloadText(PRESETS_EXPORT_FILENAME, labtoolsLabelPresetsToJson(list), 'application/json;charset=utf-8');
    labtoolsToast('Exported ' + list.length + ' preset(s)', { tone: 'success' });
  }

  function importPresets(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    labtoolsReadFileAsArrayBuffer(file).then(function (buf) {
      var result = labtoolsParseLabelPresetsJson(labtoolsDecodeText(buf));
      result.presets.forEach(function (p) {
        labtoolsUpsertUserLabelPreset(Object.assign({}, p, { mode: p.mode || 'laser-sheet' }));
      });
      reloadCatalog();
      renderAll();
      var msg = 'Imported ' + result.presets.length + ' preset(s)' + (result.errors.length ? '; skipped ' + result.errors.length + ' (' + result.errors[0] + ')' : '');
      labtoolsToast(msg, { tone: result.errors.length ? 'warn' : 'success', duration: 5000 });
    }).catch(function () { labtoolsToast('Could not read that file.', { tone: 'danger' }); });
  }

  function copySnippet() {
    var h = activeHolder();
    var p = presetOf(h);
    if (!p) { labtoolsToast('Choose a valid sheet first.', { tone: 'warn' }); return; }
    var snippet = labtoolsLabelPresetSnippet(Object.assign({}, p, {
      id: p.id && p.id.charAt(0) !== '_' ? p.id : 'custom-' + (labtoolsSlugify(p.name) || 'sheet'),
    }));
    labtoolsCopyText(snippet).then(function () {
      els['copy-fallback'].hidden = true;
      labtoolsToast('Copied — paste it into the presets array in assets/js/labtools-label-presets.js', { tone: 'success', duration: 4000 });
    }).catch(function () {
      els['copy-fallback'].value = snippet;
      els['copy-fallback'].hidden = false;
      els['copy-fallback'].focus();
      els['copy-fallback'].select();
    });
  }

  function downloadAlignmentPage() {
    var p = presetOf();
    if (!p) { labtoolsToast(presetErrors()[0], { tone: 'warn' }); return; }
    if (!state.hasPdfLib) { labtoolsToast('The PDF library did not load.', { tone: 'danger' }); return; }
    labtoolsAlignmentTestPdf(p).then(function (bytes) {
      var name = 'label-alignment-' + (labtoolsSlugify(p.sku || p.name) || 'sheet') + '.pdf';
      return labtoolsSaveFile(name, new Blob([bytes], { type: 'application/pdf' }), { description: 'PDF document' });
    }).catch(function (err) { labtoolsToast(err && err.message ? err.message : 'Could not build the alignment page.', { tone: 'danger' }); });
  }

  // ─── Source PDFs ──────────────────────────────────────────────────────────

  function canUseOpenFilePicker() {
    return !!(window.isSecureContext && typeof window.showOpenFilePicker === 'function');
  }

  function browseDownloads() {
    window.showOpenFilePicker({
      id: 'thermal-to-laser-source-pdfs', multiple: true, startIn: 'downloads',
      types: [{ description: 'PDF documents', accept: { 'application/pdf': ['.pdf'] } }],
    }).then(function (handles) {
      return Promise.all(handles.map(function (h) { return h.getFile(); }));
    }).then(function (files) { if (files.length) loadSourceFiles(files); })
      .catch(function (err) { if (!err || err.name !== 'AbortError') els['source-pdf'].click(); });
  }

  function setSourceStatus(message, tone) {
    var el = els['source-status'];
    el.hidden = !message;
    el.className = 'lt-alert lt-alert-' + (tone || 'info');
    el.textContent = message || '';
  }

  function loadSourceFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return Promise.resolve(false);
    if (!state.hasPdfLib) { setSourceStatus('The PDF library did not load, so PDFs can’t be read.', 'danger'); return Promise.resolve(false); }
    setSourceStatus(list.length === 1 ? 'Reading PDF…' : 'Reading ' + list.length + ' PDFs…', 'info');
    return parseSourceFiles(list).then(function (parsed) {
      applyParsedSource(parsed);
      var label = state.sourceDocuments.length === 1
        ? state.sourceDocuments[0].fileName
        : state.sourceDocuments.length + ' PDF files (' + state.sourcePageCount + ' labels)';
      sourceDropzone.setLoaded(label);
      setSourceStatus(buildLoadedSourceMessage(), 'success');
      renderAll();
      return true;
    }).catch(function (err) {
      if (!state.groups.length) sourceDropzone.reset();
      setSourceStatus(err && err.message ? err.message : 'Unable to read the selected PDF files.', 'danger');
      renderAll();
      return false;
    });
  }

  function parseSourceFiles(files) {
    var sourceDocuments = [];
    var pageEntries = [];
    return files.reduce(function (chain, file, docIndex) {
      return chain.then(function () {
        return labtoolsReadFileAsArrayBuffer(file);
      }).then(function (buf) {
        var bytes = new Uint8Array(buf);
        return PDFLib.PDFDocument.load(bytes).catch(function () {
          throw new Error('Unable to read “' + file.name + '” as a PDF.');
        }).then(function (doc) {
          var pages = doc.getPages();
          if (!pages.length) throw new Error('“' + file.name + '” does not contain any pages.');
          sourceDocuments.push({ fileName: file.name, bytes: bytes, pageCount: pages.length });
          pages.forEach(function (page, pageIndex) {
            var size = page.getSize();
            pageEntries.push({ sourceDocumentIndex: docIndex, pageIndex: pageIndex, fileName: file.name,
              widthPts: size.width, heightPts: size.height, originalOrder: pageEntries.length });
          });
        });
      });
    }, Promise.resolve()).then(function () {
      return { sourceDocuments: sourceDocuments, sourcePageCount: pageEntries.length, groups: buildSourceGroups(pageEntries) };
    });
  }

  function buildSourceGroups(pageEntries) {
    var groups = [];
    pageEntries.forEach(function (entry) {
      var match = null;
      for (var i = 0; i < groups.length; i++) {
        if (Math.abs(groups[i].widthPts - entry.widthPts) <= UNIFORM_SIZE_TOLERANCE_PT &&
            Math.abs(groups[i].heightPts - entry.heightPts) <= UNIFORM_SIZE_TOLERANCE_PT) { match = groups[i]; break; }
      }
      if (!match) {
        match = Object.assign(makeHolder(), { widthPts: entry.widthPts, heightPts: entry.heightPts,
          firstOrder: entry.originalOrder, pages: [], docs: {} });
        groups.push(match);
      }
      match.pages.push(entry);
      match.docs[entry.sourceDocumentIndex] = true;
      match.firstOrder = Math.min(match.firstOrder, entry.originalOrder);
    });
    return groups.sort(function (a, b) {
      return (b.heightPts - a.heightPts) || (b.widthPts - a.widthPts) || (a.firstOrder - b.firstOrder);
    }).map(function (g, index) {
      g.id = 'size-group-' + (index + 1);
      g.pages.sort(function (a, b) { return a.originalOrder - b.originalOrder; });
      g.sourcePageCount = g.pages.length;
      g.sourceDocumentCount = Object.keys(g.docs).length;
      delete g.docs;
      g.detectedPresetIds = labtoolsMatchLabelPresets(state.catalog.all, g.widthPts, g.heightPts, AUTO_MATCH_TOLERANCE_IN);
      if (g.detectedPresetIds.length === 1) {
        g.presetId = g.detectedPresetIds[0];
      } else if (state.draft.presetId && presetOf(state.draft)) {
        g.presetId = state.draft.presetId;
        g.custom = state.draft.custom;
      }
      var chosen = g.presetId && g.presetId !== CUSTOM_ID ? findPreset(g.presetId) : null;
      if (chosen) g.custom = labtoolsSanitizeLabelPreset(Object.assign({}, chosen, { id: '' }), { origin: 'editor' });
      applyMemory(g);
      return g;
    });
  }

  function applyParsedSource(parsed) {
    clearOutput();
    state.placementReviewed = false;
    state.sourceDocuments = parsed.sourceDocuments;
    state.sourcePageCount = parsed.sourcePageCount;
    state.groups = parsed.groups;
    state.activeGroup = 0;
    seedEditor();
  }

  function buildLoadedSourceMessage() {
    var pages = state.sourcePageCount + ' label page' + (state.sourcePageCount === 1 ? '' : 's');
    if (state.groups.length > 1) {
      return 'Loaded ' + pages + ' from ' + state.sourceDocuments.length + ' PDF(s) in ' + state.groups.length +
        ' label sizes. Each size gets its own sheet; export runs taller → shorter labels.';
    }
    if (state.sourceDocuments.length === 1) return 'Loaded ' + pages + ' from ' + state.sourceDocuments[0].fileName + '.';
    return 'Loaded ' + pages + ' from ' + state.sourceDocuments.length + ' PDFs in the selected order.';
  }

  function groupLabel(group, index) { return 'Group ' + (index + 1); }

  function groupSize(group) {
    return labtoolsFormatInches(labtoolsLabelPtToIn(group.widthPts)) + ' × ' + labtoolsFormatInches(labtoolsLabelPtToIn(group.heightPts)) + ' in';
  }

  // ─── Placement ────────────────────────────────────────────────────────────

  function labelCountOf(holder) { return holder.sourcePageCount || 0; }

  function planOf(holder) {
    var h = holder || activeHolder();
    var p = presetOf(h);
    if (!p) return null;
    return labtoolsPlacementPlan({ cellsPerSheet: p.columns * p.rows, labelCount: labelCountOf(h), startAt: h.startAt, used: h.used });
  }

  function resetPlacement(holder) {
    holder.startAt = 0;
    holder.used = [];
    holder.memoryNote = '';
    applyMemory(holder);
  }

  function applyMemory(holder) {
    var p = presetOf(holder);
    holder.memoryNote = '';
    if (!p || !labtoolsSheetMemory.remember()) return;
    var mem = labtoolsSheetMemory.get(labtoolsLabelPresetKey(p));
    if (!mem || !mem.used.length) return;
    holder.used = mem.used.filter(function (i) { return i < p.columns * p.rows; });
    holder.startAt = 0;
    holder.memoryNote = 'Marked ' + holder.used.length + ' cell' + (holder.used.length === 1 ? '' : 's') +
      ' used from your last print on this sheet' + (mem.savedAt ? ' (' + labtoolsRelativeTime(mem.savedAt) + ')' : '') + '.';
  }

  function onSheetCellClick(index, event) {
    var h = activeHolder();
    var plan = planOf(h);
    if (!plan) return;
    if (event && event.shiftKey) {
      if (index >= plan.cellsPerSheet) {
        labtoolsToast('Start cell must be on sheet 1 (cells 1–' + plan.cellsPerSheet + ').', { tone: 'info' });
        return;
      }
      h.startAt = index;
    } else if (plan.cells[index] === 'past') {
      labtoolsToast('Cells before the start cell already count as used. Lower “Start at cell” to free them.');
      return;
    } else {
      h.used = labtoolsToggleUsedCell(h.used, index);
    }
    markDirty();
    els['sheet-pages']._ltlsRefocus = true;
    renderAll();
    els['sheet-pages']._ltlsRefocus = false;
  }

  function onStartCellInput() {
    var h = activeHolder();
    var p = presetOf(h);
    var raw = els['start-cell'].value.trim();
    var n = labtoolsParseNumber(raw);
    var field = els['start-cell'].closest('.lt-field');
    var max = p ? p.columns * p.rows : 1;
    var ok = Number.isInteger(n) && n >= 1 && n <= max;
    var bad = !ok && raw !== '';
    if (field) field.classList.toggle('is-invalid', bad);
    if (els['start-cell-msg']) {
      els['start-cell-msg'].textContent = bad ? 'Enter a whole number from 1 to ' + max + '.' : '';
    }
    if (!ok) return;
    h.startAt = n - 1;
    markDirty();
    renderAll();
  }

  function clearUsedCells() {
    var h = activeHolder();
    var p = presetOf(h);
    var prev = { used: h.used.slice(), startAt: h.startAt, mem: p ? labtoolsSheetMemory.get(labtoolsLabelPresetKey(p)) : null };
    h.used = [];
    h.startAt = 0;
    h.memoryNote = '';
    if (p) labtoolsSheetMemory.clear(labtoolsLabelPresetKey(p));
    markDirty();
    renderAll();
    labtoolsToast('Cleared used cells', {
      action: { label: 'Undo', onAction: function () {
        h.used = prev.used; h.startAt = prev.startAt;
        if (p && prev.mem) labtoolsSheetMemory.set(labtoolsLabelPresetKey(p), prev.mem.used);
        markDirty(); renderAll();
      } },
    });
  }

  function rememberAfterDownload() {
    if (!labtoolsSheetMemory.remember()) return;
    var undo = [];
    state.groups.forEach(function (g) {
      var p = presetOf(g);
      var plan = planOf(g);
      if (!p || !plan) return;
      var key = labtoolsLabelPresetKey(p);
      undo.push({ key: key, prev: labtoolsSheetMemory.get(key) });
      labtoolsSheetMemory.set(key, labtoolsUsedCellsAfterPrint(plan));
    });
    if (!undo.length) return;
    labtoolsToast('Remembered the used cells for your next print on this sheet', {
      tone: 'success', duration: 5000,
      action: { label: 'Undo', onAction: function () {
        undo.forEach(function (u) { labtoolsSheetMemory.set(u.key, u.prev ? u.prev.used : []); });
      } },
    });
  }

  // ─── Output ───────────────────────────────────────────────────────────────

  function markDirty() {
    state.output.dirty = true;
    state.output.error = '';
    clearOutput();
  }

  function clearOutput() {
    if (state.output.url) URL.revokeObjectURL(state.output.url);
    state.output.url = '';
    state.output.bytes = null;
  }

  function incompleteGroups() {
    return state.groups.filter(function (g) { return !presetOf(g); });
  }

  function setOutputStatus(message, tone) {
    state.output.error = tone === 'danger' ? message : '';
    els['output-status'].className = 'lt-alert lt-alert-' + (tone || 'info');
    els['output-status'].textContent = message;
  }

  /** @returns {Promise<Uint8Array|null>} */
  function generateOutputPdf() {
    if (!state.hasPdfLib) { setOutputStatus('The PDF library did not load.', 'danger'); return Promise.resolve(null); }
    if (!state.groups.length) { setOutputStatus('Load source PDFs first.', 'danger'); return Promise.resolve(null); }
    var missing = incompleteGroups();
    if (missing.length) {
      setOutputStatus('Choose a valid sheet for ' + missing.map(function (g) { return groupLabel(g, state.groups.indexOf(g)) + ' (' + groupSize(g) + ')'; }).join(', ') + ' before exporting.', 'danger');
      return Promise.resolve(null);
    }
    state.output.generating = true;
    setOutputStatus('Generating the output PDF…', 'info');
    renderAll();
    var outputDoc;
    var embedded = [];
    var summaries = [];
    var totalPages = 0;
    return PDFLib.PDFDocument.create().then(function (doc) {
      outputDoc = doc;
      return state.sourceDocuments.reduce(function (chain, src) {
        return chain.then(function () { return PDFLib.PDFDocument.load(src.bytes); })
          .then(function (srcDoc) { return outputDoc.embedPages(srcDoc.getPages()); })
          .then(function (pages) { embedded.push(pages); });
      }, Promise.resolve());
    }).then(function () {
      state.groups.forEach(function (g, gi) {
        var p = presetOf(g);
        var plan = planOf(g);
        var geometry = labtoolsBuildSheetGeometry(p);
        var cps = geometry.cellsPerSheet;
        var lastCell = plan.labelCells[plan.labelCells.length - 1];
        var sheetCount = Math.floor(lastCell / cps) + 1;
        var pages = [];
        for (var i = 0; i < sheetCount; i++) pages.push(outputDoc.addPage([geometry.pageWidthPt, geometry.pageHeightPt]));
        totalPages += sheetCount;
        summaries.push(groupLabel(g, gi) + ' ' + groupSize(g) + ': ' + sheetCount + ' page' + (sheetCount === 1 ? '' : 's'));
        plan.labelCells.forEach(function (cellIndex, labelIndex) {
          var src = g.pages[labelIndex];
          var page = embedded[src.sourceDocumentIndex][src.pageIndex];
          var box = geometry.cells[cellIndex % cps].pdf;
          var fit = labtoolsLetterbox(page.width, page.height, box);
          pages[Math.floor(cellIndex / cps)].drawPage(page, fit);
        });
      });
      outputDoc.setTitle(labtoolsPdfSafeText(buildSourceDocumentTitle() + ' · laser layout'));
      outputDoc.setProducer('LabTools');
      outputDoc.setCreator('LabTools thermal-to-laser');
      return outputDoc.save();
    }).then(function (bytes) {
      state.output.bytes = bytes;
      state.output.dirty = false;
      state.output.url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setOutputStatus('Generated ' + totalPages + ' page' + (totalPages === 1 ? '' : 's') + ' (' + summaries.join('; ') +
        '). Check the preview, then download and print at 100% on the label sheet.', 'success');
      return bytes;
    }).catch(function (err) {
      setOutputStatus(err && err.message ? err.message : 'Failed to generate the output PDF.', 'danger');
      return null;
    }).then(function (result) {
      state.output.generating = false;
      renderAll();
      return result;
    });
  }

  function buildSourceDocumentTitle() {
    if (!state.sourceDocuments.length) return 'labels';
    if (state.sourceDocuments.length === 1) return state.sourceDocuments[0].fileName;
    return state.sourceDocuments[0].fileName + ' + ' + (state.sourceDocuments.length - 1) + ' more';
  }

  function downloadOutputPdf() {
    if (!state.output.bytes) return;
    labtoolsSaveFile(OUTPUT_FILENAME, new Blob([state.output.bytes], { type: 'application/pdf' }), { description: 'PDF document' })
      .then(function (result) {
        if (result === 'cancelled') return;
        setOutputStatus(result === 'saved' ? 'Output PDF saved.' : 'Output PDF downloaded.', 'success');
        rememberAfterDownload();
      }).catch(function () { setOutputStatus('The download failed.', 'danger'); });
  }

  function startOver() {
    var go = function () {
      clearOutput();
      state.placementReviewed = false;
      state.sourceDocuments = [];
      state.sourcePageCount = 0;
      state.groups = [];
      state.activeGroup = 0;
      state.output.dirty = true;
      sourceDropzone.reset();
      setSourceStatus('', 'info');
      seedEditor();
      tabs.select('source', { force: true });
      renderAll();
    };
    if (!state.groups.length) { go(); return; }
    labtoolsConfirmDialog({ title: 'Start over?', message: 'This removes the loaded PDFs and their placement. Your sheet presets are kept.', confirmText: 'Start over', danger: true })
      .then(function (ok) { if (ok) go(); });
  }

  // ─── Rendering ────────────────────────────────────────────────────────────

  function renderAll() {
    renderSteps();
    renderSourceSummary();
    renderGroupChoosers();
    renderPicker();
    renderPresetSummary();
    renderPlacement();
    renderOutput();
  }

  function renderSteps() {
    var loaded = state.groups.length > 0;
    var outputReady = !!state.output.bytes && !state.output.dirty;
    tabs.setDisabled('placement', !loaded);
    tabs.setDisabled('export', !loaded);
    tabs.setDone('source', loaded);
    tabs.setDone('sheet', loaded && !incompleteGroups().length);
    tabs.setDone('placement', loaded && !incompleteGroups().length && (state.placementReviewed || outputReady));
    tabs.setDone('export', outputReady);
  }

  function renderSourceSummary() {
    var box = els['source-summary'];
    els['to-sheet-btn'].hidden = !state.groups.length;
    if (!state.groups.length) {
      box.innerHTML = '<div class="lt-empty"><div class="lt-empty-icon" aria-hidden="true">🏷️</div>' +
        '<div class="lt-empty-title">No PDFs yet</div>' +
        '<p class="lt-empty-text">Labels of different sizes are grouped automatically; each group gets its own sheet.</p></div>';
      return;
    }
    var esc = labtoolsEscapeHtml;
    box.innerHTML =
      '<div class="lt-stat-grid">' +
        stat('Labels', state.sourcePageCount) + stat('Files', state.sourceDocuments.length) + stat('Label sizes', state.groups.length) +
      '</div>' +
      '<h3 class="lt-section-title">Label sizes</h3><ol class="t2l-file-list">' +
      state.groups.map(function (g, i) {
        var p = presetOf(g);
        return '<li><span class="t2l-file-order">' + (i + 1) + '.</span><span class="t2l-file-name">' + esc(groupSize(g)) +
          (p ? ' → ' + esc(p.name) : '') + '</span><span class="t2l-file-meta">' + g.sourcePageCount + ' label' + (g.sourcePageCount === 1 ? '' : 's') + '</span></li>';
      }).join('') + '</ol>' +
      '<h3 class="lt-section-title">File order</h3><ol class="t2l-file-list">' +
      state.sourceDocuments.map(function (d, i) {
        return '<li><span class="t2l-file-order">' + (i + 1) + '.</span><span class="t2l-file-name">' + esc(d.fileName) +
          '</span><span class="t2l-file-meta">' + d.pageCount + ' page' + (d.pageCount === 1 ? '' : 's') + '</span></li>';
      }).join('') + '</ol>';
  }

  function stat(label, value) {
    return '<div class="lt-stat"><div class="lt-stat-label">' + label + '</div><div class="lt-stat-value">' + value + '</div></div>';
  }

  function renderGroupChoosers() {
    ['sheet-groups', 'placement-groups'].forEach(function (id) {
      var el = $(id);
      if (state.groups.length < 2) { el.innerHTML = ''; el._t2lHtml = ''; el.hidden = true; return; }
      el.hidden = false;
      var html = state.groups.map(function (g, i) {
        var ok = !!presetOf(g);
        return '<button type="button" class="lt-segmented-btn" data-value="' + i + '">' + groupLabel(g, i) + ' · ' +
          labtoolsEscapeHtml(groupSize(g)) + ' (' + g.sourcePageCount + ')' + (ok ? '' : ' · needs sheet') + '</button>';
      }).join('');
      if (el._t2lHtml !== html) { el.innerHTML = html; el._t2lHtml = html; }
      if (!groupSegs[id]) {
        groupSegs[id] = labtoolsSegmented(el, {
          value: String(state.activeGroup),
          onChange: function (v) {
            state.activeGroup = Number(v) || 0;
            seedEditor();
            renderAll();
          },
        });
      }
      groupSegs[id].set(String(state.activeGroup), { silent: true });
    });
  }

  function renderPicker() {
    var h = activeHolder();
    var list = labtoolsFilterLabelPresets(state.catalog.all, state.query);
    picker.render({ presets: list, selectedId: h.presetId !== CUSTOM_ID ? h.presetId : '', matchIds: h.detectedPresetIds || [] });
    var errs = h.presetId === CUSTOM_ID ? labtoolsValidateLabelPreset(h.custom, { requireName: false }).errors : [];
    els['editor-errors'].hidden = !errs.length;
    els['editor-errors'].textContent = errs[0] || '';
    if (h.presetId === CUSTOM_ID) els['custom-details'].open = true;
  }

  function renderPresetSummary() {
    var h = activeHolder();
    var p = h.presetId === CUSTOM_ID ? h.custom : findPreset(h.presetId);
    var valid = !!presetOf(h);
    var badge = els['preset-summary-badge'];
    var detected = h.detectedPresetIds || [];
    var groupPrefix = state.groups.length ? groupLabel(h, state.activeGroup) + ' · ' + groupSize(h) + ' · ' : '';
    els['preset-summary-title'].textContent = p && p.name ? p.name : (h.presetId === CUSTOM_ID ? 'Custom sheet' : 'No sheet chosen');
    var sub = groupPrefix;
    if (!h.presetId) {
      sub += detected.length > 1 ? 'Several presets match this label size — pick one.' :
        (state.groups.length && !detected.length ? 'No preset matched this label size — pick one or enter a custom sheet.' : 'Pick a preset or enter a custom sheet.');
    } else if (h.presetId === CUSTOM_ID) sub += 'Custom geometry';
    else sub += (p && p._origin === 'user' ? 'Saved in this browser' : 'Shipped preset') + (p && p.vendor ? ' · ' + p.vendor : '');
    els['preset-summary-sub'].textContent = sub;
    var auto = h.presetId && detected.length === 1 && detected[0] === h.presetId;
    badge.hidden = !h.presetId;
    badge.className = 'lt-badge ' + (auto ? 'lt-badge-green' : valid ? 'lt-badge-blue' : 'lt-badge-yellow');
    badge.textContent = auto ? 'Auto-detected' : valid ? (h.presetId === CUSTOM_ID ? 'Custom' : 'Selected') : 'Incomplete';
    var kv = '';
    if (p) {
      var fi = labtoolsFormatInches;
      kv = '<dt>Label</dt><dd>' + fi(p.labelWidth) + ' × ' + fi(p.labelHeight) + ' in</dd>' +
        '<dt>Grid</dt><dd>' + (Number.isFinite(p.columns) ? p.columns : '—') + ' × ' + (Number.isFinite(p.rows) ? p.rows : '—') +
        (valid ? ' = ' + p.columns * p.rows + ' / sheet' : '') + '</dd>' +
        '<dt>Pitch</dt><dd>' + fi(p.horizontalPitch) + ' × ' + fi(p.verticalPitch) + ' in</dd>' +
        '<dt>Margins</dt><dd>' + fi(p.topMargin) + ' top · ' + fi(p.leftMargin) + ' left</dd>' +
        '<dt>Page</dt><dd>' + fi(p.pageWidth) + ' × ' + fi(p.pageHeight) + ' in</dd>';
      if (state.groups.length && valid && Math.abs(labtoolsLabelInToPt(p.labelWidth) / labtoolsLabelInToPt(p.labelHeight) - h.widthPts / h.heightPts) > 0.02) {
        kv += '<dt>Fit</dt><dd>source pages are letterboxed</dd>';
      }
    }
    els['preset-kv'].innerHTML = kv;
    var errors = h.presetId ? presetErrors(h) : [];
    els['preset-status'].hidden = !errors.length;
    els['preset-status'].textContent = errors[0] || '';
    els['alignment-btn'].disabled = !valid || !state.hasPdfLib;
    els['to-placement-btn'].hidden = !state.groups.length;
    els['save-preset-btn'].disabled = h.presetId !== CUSTOM_ID || !labtoolsValidateLabelPreset(h.custom).valid;
  }

  function renderPlacement() {
    var h = activeHolder();
    var p = presetOf(h);
    var plan = planOf(h);
    var container = els['sheet-pages'];
    var summary = els['layout-summary'];
    if (!state.groups.length || !p || !plan) {
      container.innerHTML = '<div class="lt-alert lt-alert-info">' + (state.groups.length ?
        labtoolsEscapeHtml(presetErrors(h)[0]) : 'Load source PDFs to plan the label placement.') + '</div>';
      summary.textContent = 'No labels to place yet.';
      summary.classList.add('is-muted');
      els['start-cell'].disabled = true;
      var disabledFld = els['start-cell'].closest('.lt-field');
      if (disabledFld) disabledFld.classList.remove('is-invalid');
      if (els['start-cell-msg']) els['start-cell-msg'].textContent = '';
      els['clear-used-btn'].disabled = true;
      els['memory-note'].hidden = true;
      return;
    }
    labtoolsRenderSheetPreview(container, { preset: p, plan: plan, onCellClick: onSheetCellClick });
    summary.textContent = labtoolsPlacementSummary(plan);
    summary.classList.remove('is-muted');
    els['start-cell'].disabled = false;
    if (document.activeElement !== els['start-cell']) {
      els['start-cell'].value = String(h.startAt + 1);
      var fld = els['start-cell'].closest('.lt-field');
      if (fld) fld.classList.remove('is-invalid');
      if (els['start-cell-msg']) els['start-cell-msg'].textContent = '';
    }
    els['start-cell-help'].textContent = 'Cells 1–' + (p.columns * p.rows) + ' on sheet 1. Cells before it count as already used.';
    els['clear-used-btn'].disabled = !h.used.length && !h.startAt;
    els['memory-note'].hidden = !h.memoryNote;
    els['memory-note'].textContent = h.memoryNote;
  }

  function renderOutput() {
    var o = state.output;
    var ready = !!o.bytes && !o.dirty;
    els['generate-pdf-btn'].disabled = !state.groups.length || o.generating || !state.hasPdfLib;
    els['generate-pdf-btn'].textContent = o.generating ? 'Generating…' : (ready ? 'Regenerate PDF' : 'Generate PDF');
    els['generate-pdf-btn'].className = 'lt-btn ' + (ready ? 'lt-btn-secondary' : 'lt-btn-primary');
    els['download-pdf-btn'].disabled = !ready;
    els['download-pdf-btn'].className = 'lt-btn ' + (ready ? 'lt-btn-primary' : 'lt-btn-secondary');
    var preview = els['output-preview'];
    if (!ready) {
      if (preview.firstChild) preview.innerHTML = '';
      if (!o.generating) {
        var missing = incompleteGroups();
        if (!state.groups.length) setOutputStatus('Load source PDFs, choose the sheet, then generate the PDF here.', 'info');
        else if (missing.length) setOutputStatus('Choose a valid sheet for ' + missing.map(function (g) { return groupLabel(g, state.groups.indexOf(g)); }).join(', ') + ' first.', 'warn');
        else if (!o.error) setOutputStatus('Ready — generate the PDF to preview it before downloading.', 'info');
      }
      return;
    }
    var frame = preview.querySelector('iframe');
    if (!frame || frame.getAttribute('src') !== o.url) {
      preview.innerHTML = '<iframe class="t2l-preview" title="Output PDF preview" src="' + o.url + '"></iframe>';
    }
  }

  // ─── Test hooks ───────────────────────────────────────────────────────────

  function registerTestHooks() {
    labtoolsRegisterTestHooks(TOOL, {
      state: function () {
        return {
          notes: $('presetNotes').value,
          sourcePageCount: state.sourcePageCount,
          activeGroup: state.activeGroup,
          outputReady: !!state.output.bytes && !state.output.dirty,
          groups: state.groups.map(function (g) {
            var plan = planOf(g);
            return { widthPts: g.widthPts, heightPts: g.heightPts, labels: g.sourcePageCount, presetId: g.presetId,
              detectedPresetIds: g.detectedPresetIds, valid: !!presetOf(g), startAt: g.startAt, used: g.used.slice(),
              labelCells: plan ? plan.labelCells.slice() : [], sheetCount: plan ? plan.sheetCount : 0 };
          }),
        };
      },
      /** @param {Array<Uint8Array|number[]>} list @param {string[]} [names] */
      loadPdfBytes: function (list, names) {
        var files = (list || []).map(function (bytes, i) {
          return new File([bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)], (names && names[i]) || ('label-' + (i + 1) + '.pdf'), { type: 'application/pdf' });
        });
        return loadSourceFiles(files);
      },
      selectPreset: function (id, groupIndex) {
        if (typeof groupIndex === 'number') state.activeGroup = groupIndex;
        onPresetPicked(id);
        return !!presetOf();
      },
      setPlacement: function (opts, groupIndex) {
        var h = typeof groupIndex === 'number' ? state.groups[groupIndex] : activeHolder();
        if (!h) return null;
        if (opts && opts.startAt !== undefined) h.startAt = opts.startAt;
        if (opts && opts.used) h.used = opts.used.slice();
        markDirty();
        renderAll();
        var plan = planOf(h);
        return plan ? plan.labelCells.slice() : null;
      },
      generatePdf: function () { return generateOutputPdf(); },
      alignmentPdf: function () { var p = presetOf(); return p ? labtoolsAlignmentTestPdf(p) : Promise.resolve(null); },
    });
  }
}());

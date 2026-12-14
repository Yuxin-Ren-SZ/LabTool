/**
 * tool.js — Thermal → Laser Labels
 *
 * Re-flows one-label-per-page thermal PDFs onto a laser label sheet.
 * One-page workspace (D-24): files + sheet in the left rail, the clickable
 * sheet preview in the canvas, Preview / Download in the page header.
 *
 *   • Files live in an ordered labtoolsFileList: drops and "Select files…"
 *     append, rows can be removed and reordered. Each file is parsed once
 *     (pdf-lib) and cached by entry id; every list change rebuilds the groups.
 *   • Pages are grouped by physical size (±0.5 pt), groups ordered taller →
 *     shorter (export order). A group keeps its sheet, start cell and used
 *     cells across list changes as long as its size is still present; a new
 *     size is auto-matched to a preset (±0.05 in) when exactly one fits.
 *   • Each group has a placement plan (labtoolsPlacementPlan): start cell +
 *     cells marked used; labels flow into free cells in order. Used cells can
 *     be remembered per preset after downloading.
 *   • Preview PDF and Download PDF always build the PDF from the current
 *     settings. Every source page is drawn into its cell, letterboxed and
 *     centred (inches, top-left origin, flipped into PDF space at 72 pt/in).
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
    entries: [],          // labtoolsFileList entries, in order
    parsed: {},           // entry id → { bytes, pages: [{ widthPts, heightPts }] } | { error }
    syncing: Promise.resolve(true),
    sourceDocuments: [],
    sourcePageCount: 0,
    groups: [],
    activeGroup: 0,
    // Sheet choice before any PDF is loaded (also the default for unmatched groups).
    draft: makeHolder(),
    output: { bytes: null, url: '', generating: false },
  };

  var els = {};
  var picker = null;
  var startDropzone = null;
  var fileList = null;
  var groupSeg = null;
  var saver = null;
  var syncSeq = 0;
  var PDF_PICKER = { startIn: 'downloads', pickerId: 'thermal-to-laser-source-pdfs',
    pickerTypes: [{ description: 'PDF documents', accept: { 'application/pdf': ['.pdf'] } }] };

  function $(id) { return document.getElementById(id); }

  function makeHolder() {
    return { presetId: '', custom: blankCustom(), startAt: 0, used: [], memoryNote: '' };
  }

  function blankCustom() {
    return labtoolsSanitizeLabelPreset({ pageWidth: 8.5, pageHeight: 11, mode: 'laser-sheet' }, { origin: 'editor' });
  }

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    ['lib-error', 't2l-start', 't2l-workspace', 'source-dropzone', 'source-pdf', 'source-files', 'source-count',
      'source-summary', 'source-status', 'preset-search', 'preset-picker', 'custom-details', 'editor-errors', 'save-preset-btn',
      'preset-summary-title', 'preset-summary-sub', 'preset-summary-badge', 'preset-kv', 'preset-status',
      'change-sheet-btn', 'alignment-btn', 'sheet-dialog', 'sheet-dialog-sub', 'sheet-dialog-done',
      'export-presets-btn', 'import-presets-btn', 'import-presets-input',
      'copy-snippet-btn', 'clear-saved-presets-btn', 'copy-fallback', 'placement-groups', 'sheet-pages', 'layout-summary',
      'start-cell', 'start-cell-msg', 'start-cell-help', 'tap-mode', 'remember-used', 'memory-note', 'clear-used-btn',
      'preview-pdf-btn', 'download-pdf-btn', 'pdf-dialog', 'pdf-preview', 'dialog-download-btn', 'pdf-dialog-close',
      'reset-btn'].forEach(function (id) {
      els[id] = $(id);
    });

    state.hasPdfLib = labtoolsRequireGlobal('PDFLib', 'Thermal → Laser: pdf-lib (assets/vendor/pdf-lib.min.js) did not load.');
    els['lib-error'].hidden = state.hasPdfLib;
    reloadCatalog();

    picker = labtoolsPresetPicker(els['preset-picker'], { onSelect: onPresetPicked, label: 'Label sheet presets' });
    fileList = labtoolsFileList(els['source-files'], Object.assign({
      accept: 'application/pdf,.pdf', reorderable: true, label: 'Thermal PDFs, in export order',
      title: 'Drop more PDFs here', buttonLabel: 'Add PDFs…', describe: describeEntry,
      onChange: function () { syncSources(); },
    }, PDF_PICKER));
    startDropzone = labtoolsDropzone(els['source-dropzone'], Object.assign({
      input: els['source-pdf'], accept: 'application/pdf,.pdf', multiple: true, buttonLabel: 'Select PDFs…',
      onFiles: function (files) { fileList.add(files); },
    }, PDF_PICKER));
    els['remember-used'].checked = labtoolsSheetMemory.remember();
    labtoolsSheetTapModeControl(els['tap-mode'], { onChange: renderTapHelp });
    renderTapHelp();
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
    els['change-sheet-btn'].addEventListener('click', openSheetDialog);
    els['sheet-dialog-done'].addEventListener('click', function () { closeDialog(els['sheet-dialog']); });
    els['sheet-dialog'].addEventListener('close', renderAll);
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
    els['preview-pdf-btn'].addEventListener('click', previewOutputPdf);
    els['download-pdf-btn'].addEventListener('click', function () { downloadOutputPdf(); });
    els['dialog-download-btn'].addEventListener('click', function () { downloadOutputPdf(state.output.bytes); });
    els['pdf-dialog-close'].addEventListener('click', function () { closeDialog(els['pdf-dialog']); });
    els['pdf-dialog'].addEventListener('click', function (e) { if (e.target === els['pdf-dialog']) closeDialog(els['pdf-dialog']); });
    els['reset-btn'].addEventListener('click', startOver);
    // The whole page accepts dropped PDFs (they are appended); zones and the
    // file list handle their own drops and call preventDefault first.
    document.addEventListener('dragover', function (e) {
      if (e.defaultPrevented || !dragHasFiles(e) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('drop', function (e) {
      if (e.defaultPrevented || !dragHasFiles(e) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      fileList.add(e.dataTransfer.files);
    });
    window.addEventListener('resize', labtoolsDebounce(sizePreview, 120));
  }

  function dragHasFiles(e) {
    var types = e.dataTransfer && e.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') !== -1;
  }

  function openDialog(dlg) {
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', '');
  }

  function closeDialog(dlg) {
    if (typeof dlg.close === 'function') { if (dlg.open) dlg.close(); } else dlg.removeAttribute('open');
  }

  function openSheetDialog() {
    seedEditor();
    renderPicker();
    openDialog(els['sheet-dialog']);
    var selected = els['preset-picker'].querySelector('[aria-checked="true"]');
    if (selected) selected.scrollIntoView({ block: 'nearest' });
    els['preset-search'].focus();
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

  function setSourceStatus(message, tone) {
    var el = els['source-status'];
    el.hidden = !message;
    el.className = 'lt-alert lt-alert-' + (tone || 'info');
    el.textContent = message || '';
  }

  function isPdfFile(file) {
    return /\.pdf$/i.test(file.name || '') || file.type === 'application/pdf';
  }

  /** Read one list entry with pdf-lib; the result is cached in state.parsed. */
  function parseEntry(entry) {
    if (!isPdfFile(entry.file)) {
      state.parsed[entry.id] = { error: 'Not a PDF file' };
      return Promise.resolve();
    }
    return labtoolsReadFileAsArrayBuffer(entry.file).then(function (buf) {
      var bytes = new Uint8Array(buf);
      return PDFLib.PDFDocument.load(bytes).then(function (doc) {
        var pages = doc.getPages().map(function (page) {
          var size = page.getSize();
          return { widthPts: size.width, heightPts: size.height };
        });
        state.parsed[entry.id] = pages.length ? { bytes: bytes, pages: pages } : { error: 'This PDF has no pages' };
      });
    }).catch(function () {
      state.parsed[entry.id] = { error: 'Can’t read this file as a PDF' };
    });
  }

  function describeEntry(entry) {
    var p = state.parsed[entry.id];
    if (!p) return { meta: 'Reading…' };
    if (p.error) return { error: p.error + '. Remove it to continue.' };
    var sizes = {};
    p.pages.forEach(function (pg) { sizes[Math.round(pg.widthPts * 2) + 'x' + Math.round(pg.heightPts * 2)] = pg; });
    var keys = Object.keys(sizes);
    var meta = p.pages.length + ' label' + (p.pages.length === 1 ? '' : 's') + ' · ';
    meta += keys.length === 1 ? groupSize(sizes[keys[0]]) : keys.length + ' sizes';
    return { meta: meta };
  }

  /**
   * Re-read the file list: parse new entries, then rebuild groups. Returns a
   * promise resolving true when every listed file is a readable PDF.
   */
  function syncSources() {
    var entries = fileList.files();
    var todo = entries.filter(function (e) { return !state.parsed[e.id]; });
    var seq = ++syncSeq;
    if (todo.length && !state.hasPdfLib) {
      todo.forEach(function (e) { state.parsed[e.id] = { error: 'The PDF library did not load' }; });
      todo = [];
    }
    if (todo.length) setSourceStatus(todo.length === 1 ? 'Reading PDF…' : 'Reading ' + todo.length + ' PDFs…', 'info');
    fileList.refresh();
    state.syncing = todo.reduce(function (chain, e) {
      return chain.then(function () { return parseEntry(e); });
    }, Promise.resolve()).then(function () {
      if (seq !== syncSeq) return state.syncing;
      rebuildFromEntries(fileList.files());
      return state.entries.every(function (e) { return state.parsed[e.id] && !state.parsed[e.id].error; });
    });
    return state.syncing;
  }

  function rebuildFromEntries(entries) {
    var keep = {};
    entries.forEach(function (e) { keep[e.id] = true; });
    Object.keys(state.parsed).forEach(function (id) { if (!keep[id]) delete state.parsed[id]; });
    var previous = state.groups;
    var previousActive = previous[state.activeGroup] || null;
    var sourceDocuments = [];
    var pageEntries = [];
    entries.forEach(function (e) {
      var p = state.parsed[e.id];
      if (!p || p.error) return;
      var docIndex = sourceDocuments.length;
      sourceDocuments.push({ fileName: e.name, bytes: p.bytes, pageCount: p.pages.length });
      p.pages.forEach(function (pg, pageIndex) {
        pageEntries.push({ sourceDocumentIndex: docIndex, pageIndex: pageIndex, fileName: e.name,
          widthPts: pg.widthPts, heightPts: pg.heightPts, originalOrder: pageEntries.length });
      });
    });
    clearOutput();
    state.entries = entries;
    state.sourceDocuments = sourceDocuments;
    state.sourcePageCount = pageEntries.length;
    state.groups = buildSourceGroups(pageEntries, previous);
    state.activeGroup = 0;
    if (previousActive) {
      var same = findSameSize(state.groups, previousActive);
      if (same) state.activeGroup = state.groups.indexOf(same);
    }
    var failed = entries.filter(function (e) { return state.parsed[e.id] && state.parsed[e.id].error; }).length;
    setSourceStatus(failed ? failed + ' file' + (failed === 1 ? '' : 's') + ' could not be read and ' +
      (failed === 1 ? 'is' : 'are') + ' left out. Remove ' + (failed === 1 ? 'it' : 'them') + ' with ✕.' : '', 'danger');
    fileList.refresh();
    seedEditor();
    renderAll();
  }

  function sameSize(a, b) {
    return Math.abs(a.widthPts - b.widthPts) <= UNIFORM_SIZE_TOLERANCE_PT &&
      Math.abs(a.heightPts - b.heightPts) <= UNIFORM_SIZE_TOLERANCE_PT;
  }

  function findSameSize(groups, target) {
    for (var i = 0; i < groups.length; i++) if (sameSize(groups[i], target)) return groups[i];
    return null;
  }

  /**
   * Group pages by size. A size that was already present in `previous` keeps
   * that group's sheet and placement (D-24); new sizes are auto-matched.
   */
  function buildSourceGroups(pageEntries, previous) {
    var groups = [];
    pageEntries.forEach(function (entry) {
      var match = findSameSize(groups, entry);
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
      var prior = findSameSize(previous || [], g);
      if (prior) {
        g.presetId = prior.presetId;
        g.custom = prior.custom;
        g.startAt = prior.startAt;
        g.used = prior.used.slice();
        g.memoryNote = prior.memoryNote;
        return g;
      }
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
    // The tap mode (default: set the start cell) applies to a plain click; Shift reverses it.
    var action = labtoolsSheetCellAction(labtoolsSheetTapMode.get(), !!(event && event.shiftKey));
    var next = labtoolsApplySheetCellClick(h, plan, index, action);
    if (next.error) { labtoolsToast(next.error, { tone: 'info' }); return; }
    h.startAt = next.startAt;
    h.used = next.used;
    markDirty();
    els['sheet-pages']._ltlsRefocus = true;
    renderAll();
    els['sheet-pages']._ltlsRefocus = false;
  }

  function renderTapHelp() {
    els['start-cell-help'].textContent = labtoolsSheetTapHelp(labtoolsSheetTapMode.get());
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
  // Preview and Download always rebuild the PDF from the current settings, so
  // what is shown or saved can never be stale (D-24).

  function markDirty() { clearOutput(); }

  function clearOutput() {
    if (state.output.url) URL.revokeObjectURL(state.output.url);
    state.output.url = '';
    state.output.bytes = null;
  }

  function incompleteGroups() {
    return state.groups.filter(function (g) { return !presetOf(g); });
  }

  /** Why export is blocked right now, or '' when it is ready. */
  function exportBlocker() {
    if (!state.hasPdfLib) return 'The PDF library did not load.';
    if (!state.groups.length) return 'Add thermal PDFs first.';
    var missing = incompleteGroups();
    if (missing.length) {
      return 'Choose a valid sheet for ' + missing.map(function (g) {
        return groupLabel(g, state.groups.indexOf(g)) + ' (' + groupSize(g) + ')';
      }).join(', ') + ' first.';
    }
    return '';
  }

  /** @returns {Promise<Uint8Array|null>} */
  function generateOutputPdf() {
    var blocked = exportBlocker();
    if (blocked) { labtoolsToast(blocked, { tone: 'warn', duration: 4000 }); return Promise.resolve(null); }
    clearOutput();
    state.output.generating = true;
    renderExportButtons();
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
      state.output.url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      state.output.summary = totalPages + ' page' + (totalPages === 1 ? '' : 's') +
        (state.groups.length > 1 ? ' (' + summaries.join('; ') + ')' : '') + '. Print at 100% (“Actual size”).';
      return bytes;
    }).catch(function (err) {
      labtoolsToast(err && err.message ? err.message : 'Failed to generate the output PDF.', { tone: 'danger', duration: 5000 });
      return null;
    }).then(function (result) {
      state.output.generating = false;
      renderExportButtons();
      return result;
    });
  }

  function buildSourceDocumentTitle() {
    if (!state.sourceDocuments.length) return 'labels';
    if (state.sourceDocuments.length === 1) return state.sourceDocuments[0].fileName;
    return state.sourceDocuments[0].fileName + ' + ' + (state.sourceDocuments.length - 1) + ' more';
  }

  function previewOutputPdf() {
    return generateOutputPdf().then(function (bytes) {
      if (!bytes) return;
      els['pdf-preview'].src = state.output.url;
      $('pdf-dialog-sub').textContent = state.output.summary;
      openDialog(els['pdf-dialog']);
    });
  }

  /** Save `bytes` (the PDF just previewed) or build a fresh one first. */
  function downloadOutputPdf(bytes) {
    return (bytes ? Promise.resolve(bytes) : generateOutputPdf()).then(function (out) {
      if (!out) return;
      return labtoolsSaveFile(OUTPUT_FILENAME, new Blob([out], { type: 'application/pdf' }), { description: 'PDF document' })
        .then(function (result) {
          if (result === 'cancelled') return;
          closeDialog(els['pdf-dialog']);
          labtoolsToast(result === 'saved' ? 'Output PDF saved.' : 'Output PDF downloaded.', { tone: 'success' });
          rememberAfterDownload();
        });
    }).catch(function () { labtoolsToast('The download failed.', { tone: 'danger' }); });
  }

  function startOver() {
    var go = function () {
      closeDialog(els['sheet-dialog']);
      closeDialog(els['pdf-dialog']);
      fileList.clear();
      startDropzone.reset();
      state.parsed = {};
      rebuildFromEntries([]);
      setSourceStatus('', 'info');
    };
    if (!state.entries.length) { go(); return; }
    labtoolsConfirmDialog({ title: 'Reset the workspace?', message: 'This removes the loaded PDFs and their placement. Your sheet presets are kept.', confirmText: 'Reset', danger: true })
      .then(function (ok) { if (ok) go(); });
  }

  // ─── Rendering ────────────────────────────────────────────────────────────

  function renderAll() {
    renderLayout();
    renderSourceSummary();
    renderGroupChooser();
    renderPicker();
    renderPresetSummary();
    renderPlacement();
    renderExportButtons();
  }

  function renderLayout() {
    var has = state.entries.length > 0 || fileList.files().length > 0;
    els['t2l-start'].hidden = has;
    els['t2l-workspace'].hidden = !has;
  }

  function renderSourceSummary() {
    var n = state.sourcePageCount;
    els['source-count'].textContent = n ? n + ' label' + (n === 1 ? '' : 's') : '';
    els['source-count'].hidden = !n;
    var summary = els['source-summary'];
    if (state.groups.length > 1) {
      summary.hidden = false;
      summary.textContent = state.groups.length + ' label sizes: each size gets its own sheet. Export runs from taller to shorter labels.';
    } else {
      summary.hidden = true;
      summary.textContent = '';
    }
  }

  function renderGroupChooser() {
    var el = els['placement-groups'];
    if (state.groups.length < 2) { el.innerHTML = ''; el._t2lHtml = ''; el.hidden = true; return; }
    el.hidden = false;
    var html = state.groups.map(function (g, i) {
      var ok = !!presetOf(g);
      return '<button type="button" class="lt-segmented-btn" data-value="' + i + '">' + groupLabel(g, i) + ' · ' +
        labtoolsEscapeHtml(groupSize(g)) + ' (' + g.sourcePageCount + ')' + (ok ? '' : ' · needs sheet') + '</button>';
    }).join('');
    if (el._t2lHtml !== html) { el.innerHTML = html; el._t2lHtml = html; }
    if (!groupSeg) {
      groupSeg = labtoolsSegmented(el, {
        value: String(state.activeGroup),
        onChange: function (v) {
          state.activeGroup = Number(v) || 0;
          seedEditor();
          renderAll();
        },
      });
    }
    groupSeg.set(String(state.activeGroup), { silent: true });
  }

  function renderPicker() {
    var h = activeHolder();
    var list = labtoolsFilterLabelPresets(state.catalog.all, state.query);
    picker.render({ presets: list, selectedId: h.presetId !== CUSTOM_ID ? h.presetId : '', matchIds: h.detectedPresetIds || [] });
    var errs = h.presetId === CUSTOM_ID ? labtoolsValidateLabelPreset(h.custom, { requireName: false }).errors : [];
    els['editor-errors'].hidden = !errs.length;
    els['editor-errors'].textContent = errs[0] || '';
    if (h.presetId === CUSTOM_ID) els['custom-details'].open = true;
    els['sheet-dialog-sub'].textContent = state.groups.length
      ? groupLabel(h, state.activeGroup) + ' · ' + groupSize(h) + ' labels · ' + h.sourcePageCount + ' label' + (h.sourcePageCount === 1 ? '' : 's')
      : '';
  }

  function renderPresetSummary() {
    var h = activeHolder();
    var p = h.presetId === CUSTOM_ID ? h.custom : findPreset(h.presetId);
    var valid = !!presetOf(h);
    var badge = els['preset-summary-badge'];
    var detected = h.detectedPresetIds || [];
    var groupPrefix = state.groups.length > 1 ? groupLabel(h, state.activeGroup) + ' · ' : '';
    els['preset-summary-title'].textContent = p && p.name ? p.name : (h.presetId === CUSTOM_ID ? 'Custom sheet' : 'No sheet chosen');
    var sub = groupPrefix;
    if (!h.presetId) {
      sub += detected.length > 1 ? 'Several presets match this label size. Pick one.' :
        (state.groups.length && !detected.length ? 'No preset matched this label size. Pick one or enter a custom sheet.' : 'Pick a preset or enter a custom sheet.');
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
        '<dt>Page</dt><dd>' + fi(p.pageWidth) + ' × ' + fi(p.pageHeight) + ' in</dd>';
      if (state.groups.length && valid && Math.abs(labtoolsLabelInToPt(p.labelWidth) / labtoolsLabelInToPt(p.labelHeight) - h.widthPts / h.heightPts) > 0.02) {
        kv += '<dt>Fit</dt><dd>source pages are letterboxed</dd>';
      }
    }
    els['preset-kv'].innerHTML = kv;
    var errors = h.presetId ? presetErrors(h) : [];
    els['preset-status'].hidden = !errors.length;
    els['preset-status'].textContent = errors[0] || '';
    els['change-sheet-btn'].textContent = h.presetId ? 'Change sheet…' : 'Choose sheet…';
    els['change-sheet-btn'].className = 'lt-btn lt-btn-sm ' + (valid ? 'lt-btn-secondary' : 'lt-btn-primary');
    els['alignment-btn'].disabled = !valid || !state.hasPdfLib;
    els['save-preset-btn'].disabled = h.presetId !== CUSTOM_ID || !labtoolsValidateLabelPreset(h.custom).valid;
  }

  function renderPlacement() {
    var h = activeHolder();
    var p = presetOf(h);
    var plan = planOf(h);
    var container = els['sheet-pages'];
    var summary = els['layout-summary'];
    if (!state.groups.length || !p || !plan) {
      container.innerHTML = state.groups.length
        ? '<div class="lt-alert lt-alert-info">' + labtoolsEscapeHtml(presetErrors(h)[0]) + '</div>' : '';
      summary.textContent = 'No labels to place yet.';
      summary.classList.add('is-muted');
      els['start-cell'].disabled = true;
      var disabledFld = els['start-cell'].closest('.lt-field');
      if (disabledFld) disabledFld.classList.remove('is-invalid');
      els['start-cell-msg'].textContent = '';
      els['clear-used-btn'].disabled = true;
      els['memory-note'].hidden = true;
      return;
    }
    labtoolsRenderSheetPreview(container, { preset: p, plan: plan, onCellClick: onSheetCellClick });
    sizePreview();
    summary.textContent = labtoolsPlacementSummary(plan);
    summary.classList.remove('is-muted');
    els['start-cell'].disabled = false;
    if (document.activeElement !== els['start-cell']) {
      els['start-cell'].value = String(h.startAt + 1);
      var fld = els['start-cell'].closest('.lt-field');
      if (fld) fld.classList.remove('is-invalid');
      els['start-cell-msg'].textContent = '';
    }
    els['start-cell'].title = 'Cells 1–' + (p.columns * p.rows) + ' on sheet 1. Cells before it count as already used.';
    els['clear-used-btn'].disabled = !h.used.length && !h.startAt;
    els['memory-note'].hidden = !h.memoryNote;
    els['memory-note'].textContent = h.memoryNote;
  }

  /**
   * Fit sheets to the viewport height so a 16:10 laptop shows the whole page,
   * sheet and footer without scrolling. The chrome around the sheet stage
   * (sheet head, rulers, legend, footer…) is measured, not guessed. Sheets
   * sit side by side and only the preview scrolls sideways. Narrow screens
   * stack and use the full width.
   */
  function sizePreview() {
    var c = els['sheet-pages'];
    var p = presetOf();
    if (!p || window.innerWidth < 960 || els['t2l-workspace'].hidden) { c.style.removeProperty('--t2l-page-w'); return; }
    var stage = c.querySelector('.lt-sheet-stage');
    var pageEl = c.querySelector('.lt-sheet-page');
    if (!stage || !pageEl) return;
    var stageRect = stage.getBoundingClientRect();
    var above = stageRect.top + window.scrollY;                                  // everything above the stage
    // Below the stage: the rest of the preview (page padding, legend), the
    // main padding and the footer. Measured from elements whose size does not
    // depend on the stage, so re-renders are stable (never from scrollHeight,
    // which includes the empty space when the content is short).
    var main = $('main');
    var footer = document.querySelector('.lt-footer');
    var below = (c.getBoundingClientRect().bottom - stageRect.bottom) +
      (main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0) +
      (footer ? footer.getBoundingClientRect().height : 0);
    var stageH = Math.max(260, window.innerHeight - above - below - 4);
    var gutter = pageEl.getBoundingClientRect().width - stageRect.width;          // ruler + page padding
    var w = stageH * (p.pageWidth / p.pageHeight) + gutter;
    c.style.setProperty('--t2l-page-w', Math.round(Math.min(640, Math.max(240, w))) + 'px');
  }

  function renderExportButtons() {
    var blocked = exportBlocker();
    var busy = state.output.generating;
    ['preview-pdf-btn', 'download-pdf-btn'].forEach(function (id) {
      els[id].disabled = !!blocked || busy;
      els[id].title = blocked || '';
    });
    els['download-pdf-btn'].textContent = busy ? 'Generating…' : 'Download PDF';
  }

  // ─── Test hooks ───────────────────────────────────────────────────────────

  function registerTestHooks() {
    labtoolsRegisterTestHooks(TOOL, {
      state: function () {
        return {
          notes: $('presetNotes').value,
          sourcePageCount: state.sourcePageCount,
          activeGroup: state.activeGroup,
          files: fileList.files().map(function (e) {
            var p = state.parsed[e.id];
            return { name: e.name, duplicate: e.duplicate, pages: p && p.pages ? p.pages.length : 0, error: p && p.error ? p.error : '' };
          }),
          groups: state.groups.map(function (g) {
            var plan = planOf(g);
            return { widthPts: g.widthPts, heightPts: g.heightPts, labels: g.sourcePageCount, presetId: g.presetId,
              detectedPresetIds: g.detectedPresetIds, valid: !!presetOf(g), startAt: g.startAt, used: g.used.slice(),
              labelCells: plan ? plan.labelCells.slice() : [], sheetCount: plan ? plan.sheetCount : 0 };
          }),
        };
      },
      /**
       * Append PDFs to the file list (like a drop). Resolves true when every
       * listed file is a readable PDF.
       * @param {Array<Uint8Array|number[]>} list @param {string[]} [names]
       */
      loadPdfBytes: function (list, names) {
        var files = (list || []).map(function (bytes, i) {
          return new File([bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)], (names && names[i]) || ('label-' + (i + 1) + '.pdf'), { type: 'application/pdf' });
        });
        fileList.add(files);
        return state.syncing;
      },
      removeFile: function (index) {
        var e = fileList.files()[index];
        if (e) fileList.remove(e.id);
        return state.syncing;
      },
      moveFile: function (from, to) {
        var e = fileList.files()[from];
        if (e) fileList.move(e.id, to);
        return state.syncing;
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

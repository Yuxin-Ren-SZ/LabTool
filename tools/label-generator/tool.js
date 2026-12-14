/**
 * tool.js — Label Generator
 *
 * Designs printable labels from CSV/TSV data or Workbench items (sample-list,
 * plate-layout) with optional barcodes (DataMatrix, QR code, Code 128 via
 * bwip-js), outputting 100% scale laser-sheet or one-label-per-page thermal
 * PDFs via pdf-lib.
 *
 * Shared code: labtools-labelsheet.js (presets, geometry, placement plan,
 * preview, used-cell memory, alignment test page), labtools-label-presets.js
 * (catalog), label-generator-core.js (pure CSV, grid, template, copies,
 * Workbench conversion, barcode validation).
 */
(function () {
  'use strict';

  var TOOL = 'label-generator';
  var SESSION_KEY = 'labtools:label-generator:session:v1';
  var TEMPLATES_KEY = 'labtools:label-generator:templates:v1';
  var LEGACY_TEMPLATE_KEY = 'labtools.labelGenerator.template.v1';
  var PRESETS_EXPORT_FILENAME = 'labtools-label-presets.json';
  var CUSTOM_LASER_ID = '__custom_laser__';
  var CUSTOM_THERMAL_ID = '__custom_thermal__';
  var DEFAULT_LASER_ID = 'labtools-9125-0170';
  var DEFAULT_THERMAL_ID = 'thermal-cryo-128x05';
  var MAX_AUTOSAVE_CSV = 200000;
  var MAX_SAMPLE_PREVIEW = 30;
  var MAX_BARCODE_CACHE = 250;

  var CUSTOM_FIELDS = {
    'cp-name': 'name',
    'cp-label-w': 'labelWidth',
    'cp-label-h': 'labelHeight',
    'cp-page-w': 'pageWidth',
    'cp-page-h': 'pageHeight',
    'cp-cols': 'columns',
    'cp-rows': 'rows',
    'cp-top-margin': 'topMargin',
    'cp-left-margin': 'leftMargin',
    'cp-h-pitch': 'horizontalPitch',
    'cp-v-pitch': 'verticalPitch',
  };

  labtoolsRegisterToolTypes('label-generator', [], ['plate-layout', 'sample-list']);

  var state = {
    hasPdfLib: false,
    hasBwip: false,
    catalog: { laser: { builtin: [], user: [], all: [] }, thermal: { builtin: [], user: [], all: [] } },
    query: '',

    csvText: '',
    csvHeaders: [],
    csvRows: [],
    csvDelimiter: 'auto',
    csvHeaderMode: 'auto', // 'auto' | true | false
    csvFirstRowHeader: true,
    fileName: '',
    copies: 1,
    copiesColumn: '',

    outputMode: 'laser-sheet',
    selectedLaserPresetId: DEFAULT_LASER_ID,
    selectedThermalPresetId: DEFAULT_THERMAL_ID,
    customLaser: defaultCustomLaser(),
    customThermal: defaultCustomThermal(),
    drawBorder: false,

    template: lgDefaultTemplate(),
    selectedFieldId: '',
    templates: [],
    selectedTemplateId: '',

    startAt: 0,
    used: [],
    memoryNote: '',

    output: { bytes: null, url: '', dirty: true, generating: false },
  };

  var els = {};
  var modeSeg = null;
  var picker = null;
  var dropzone = null;
  var saver = null;
  var dragState = null;
  var barcodeUrlCache = new Map();
  var barcodeCanvas = null;
  var barcodeExportCanvas = null;

  function $(id) { return document.getElementById(id); }

  function defaultCustomLaser() {
    return labtoolsSanitizeLabelPreset({
      name: 'Custom laser sheet', mode: 'laser-sheet',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.5, leftMargin: 0.19,
      horizontalPitch: 2.75, verticalPitch: 1, labelWidth: 2.625, labelHeight: 1,
      columns: 3, rows: 10,
    }, { origin: 'editor' });
  }

  function defaultCustomThermal() {
    return labtoolsSanitizeLabelPreset({
      name: 'Custom thermal label', mode: 'thermal',
      labelWidth: 1.28, labelHeight: 0.5,
    }, { origin: 'editor', mode: 'thermal' });
  }

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    [
      'wb-load-btn', 'reset-btn', 'lib-error',
      'csv-row-count', 'clear-csv-btn', 'csv-dropzone', 'csv-dropzone-title', 'csv-dropzone-sub',
      'csv-file-input', 'csv-columns', 'paste-details', 'paste-summary', 'csv-textarea',
      'delimiter-select', 'first-row-header', 'copies', 'copies-msg', 'copies-column',
      'mode-seg', 'preset-search', 'preset-picker', 'custom-details', 'custom-editor',
      'custom-errors', 'save-preset-btn', 'preset-kv', 'draw-border',
      'advanced-details', 'export-presets-btn', 'import-presets-btn', 'copy-snippet-btn',
      'clear-saved-presets-btn', 'import-presets-input', 'copy-fallback',
      'template-select', 'load-template-btn', 'save-template-btn', 'delete-template-btn',
      'canvas-title', 'canvas-dim-label', 'grid-cols-dec', 'grid-cols-val', 'grid-cols-inc',
      'grid-rows-dec', 'grid-rows-val', 'grid-rows-inc', 'grid-reset',
      'lg-stage', 'lg-stage-canvas', 'overlap-warning', 'barcode-warning',
      'samples-section', 'samples-sub', 'samples-row',
      'field-count-badge', 'add-barcode-btn', 'add-csv-btn', 'add-static-btn', 'field-list',
      'props-panel', 'remove-field-btn', 'field-label-input', 'symbology-row',
      'field-symbology-select', 'source-column-row', 'source-column-label', 'field-source-select',
      'static-text-row', 'field-static-input', 'text-style-row', 'field-align-select',
      'field-font-scale', 'props-geom',
      'placement-section', 'placement-grid-badge', 'placement-summary', 'start-cell', 'start-cell-msg',
      'sheet-preview', 'memory-note', 'remember-used', 'clear-used-btn', 'alignment-btn', 'tap-mode', 'tap-help',
      'bottom-info', 'export-status', 'preview-btn', 'generate-btn',
      'pdf-dialog', 'dialog-download-btn', 'pdf-dialog-close', 'pdf-preview',
    ].forEach(function (id) { els[id] = $(id); });

    state.hasPdfLib = labtoolsRequireGlobal('PDFLib', 'Label Generator: pdf-lib (assets/vendor/pdf-lib.min.js) did not load.');
    state.hasBwip = labtoolsRequireGlobal('bwipjs', 'Label Generator: bwip-js (assets/vendor/bwip-js.min.js) did not load.');
    updateLibError();

    reloadCatalog();
    ensureValidPresetSelections();
    var migratedLegacy = loadTemplateLibrary();

    modeSeg = labtoolsSegmented(els['mode-seg'], {
      value: state.outputMode,
      onChange: function (value) { setOutputMode(value === 'thermal' ? 'thermal' : 'laser-sheet'); },
    });
    picker = labtoolsPresetPicker(els['preset-picker'], {
      onSelect: onPresetPicked,
      label: 'Label presets',
    });
    dropzone = labtoolsDropzone(els['csv-dropzone'], {
      input: els['csv-file-input'],
      accept: '.csv,.tsv,.txt,text/csv,text/plain',
      multiple: false,
      onFiles: function (files) { if (files && files[0]) readCsvFile(files[0]); },
    });
    els['remember-used'].checked = labtoolsSheetMemory.remember();

    bindEvents();

    labtoolsWireWorkbench({
      tool: TOOL,
      loadButton: els['wb-load-btn'],
      apply: applyFromWorkbench,
      hasData: function () { return state.csvRows.length > 0; },
    });

    saver = labtoolsAutosave({
      key: SESSION_KEY,
      getState: getAutosaveState,
      applyState: applyAutosaveState,
    });
    var restored = saver.restore();
    if (restored.restored) {
      labtoolsRestoreNotice($('main'), {
        savedAt: restored.savedAt,
        message: 'Restored your previous label workspace.',
        onStartFresh: resetWorkspaceDirect,
      });
    } else if (migratedLegacy) {
      applyTemplateObject(migratedLegacy.template, false);
    }

    ensureValidPresetSelections();
    if (!state.selectedFieldId && state.template.fields.length) {
      state.selectedFieldId = state.template.fields[0].id;
    }
    if (!restored.restored) {
      if (!migratedLegacy) recomputeGrid(false);
      applySheetMemory();
    } else if (state.outputMode === 'laser-sheet' && labtoolsSheetMemory.remember()) {
      var restoredPreset = getValidActivePreset();
      var mem = restoredPreset ? labtoolsSheetMemory.get(labtoolsLabelPresetKey(restoredPreset)) : null;
      if (mem && mem.used.length && (!restored.savedAt || (mem.savedAt && mem.savedAt >= restored.savedAt))) {
        applySheetMemory();
      }
    }
    seedCustomEditor();
    syncControlsFromState();
    registerTestHooks();
    renderAll();
  }

  function updateLibError() {
    var msg = '';
    if (!state.hasPdfLib && !state.hasBwip) {
      msg = 'The PDF (pdf-lib) and barcode (bwip-js) libraries did not load. Reload the page to export PDFs.';
    } else if (!state.hasPdfLib) {
      msg = 'The PDF library (pdf-lib) did not load, so PDFs can’t be generated. Reload the page and try again.';
    } else if (!state.hasBwip) {
      msg = 'The barcode library (bwip-js) did not load. Text-only labels still export, but barcode fields cannot render.';
    }
    els['lib-error'].hidden = !msg;
    els['lib-error'].textContent = msg;
  }

  function bindEvents() {
    els['reset-btn'].addEventListener('click', startOver);
    els['clear-csv-btn'].addEventListener('click', clearCsvData);

    els['csv-textarea'].addEventListener('input', onCsvTextareaInput);
    els['delimiter-select'].addEventListener('change', onCsvOptionChange);
    els['first-row-header'].addEventListener('change', onHeaderToggleChange);
    els['copies'].addEventListener('input', onCopiesInput);
    els['copies-column'].addEventListener('change', function () {
      state.copiesColumn = els['copies-column'].value;
      markDirty();
      saver.schedule();
      renderAll();
    });

    els['preset-search'].addEventListener('input', function () {
      state.query = els['preset-search'].value;
      renderPresetPicker();
    });
    Object.keys(CUSTOM_FIELDS).forEach(function (id) {
      $(id).addEventListener('input', onCustomEditorInput);
    });
    if (typeof labtoolsEnterAdvances === 'function') labtoolsEnterAdvances(els['custom-editor']);
    els['save-preset-btn'].addEventListener('click', saveCurrentPreset);
    els['draw-border'].addEventListener('change', function () {
      state.drawBorder = els['draw-border'].checked;
      markDirty();
      saver.schedule();
      renderBottomBar();
    });

    els['export-presets-btn'].addEventListener('click', exportPresets);
    els['import-presets-btn'].addEventListener('click', function () { els['import-presets-input'].click(); });
    els['import-presets-input'].addEventListener('change', importPresets);
    els['copy-snippet-btn'].addEventListener('click', copySnippet);
    els['clear-saved-presets-btn'].addEventListener('click', clearUserPresets);

    els['template-select'].addEventListener('change', function () {
      state.selectedTemplateId = els['template-select'].value;
      renderTemplates();
    });
    els['load-template-btn'].addEventListener('click', loadSelectedTemplate);
    els['save-template-btn'].addEventListener('click', saveTemplateAs);
    els['delete-template-btn'].addEventListener('click', deleteSelectedTemplate);

    els['grid-cols-dec'].addEventListener('click', function () { adjustGrid(-1, 0); });
    els['grid-cols-inc'].addEventListener('click', function () { adjustGrid(1, 0); });
    els['grid-rows-dec'].addEventListener('click', function () { adjustGrid(0, -1); });
    els['grid-rows-inc'].addEventListener('click', function () { adjustGrid(0, 1); });
    els['grid-reset'].addEventListener('click', function () {
      recomputeGrid(true);
      markDirty();
      saver.schedule();
      renderAll();
    });

    els['lg-stage-canvas'].addEventListener('click', function (e) {
      if (!e.target.closest('[data-drag-field]')) {
        state.selectedFieldId = '';
        renderStage();
        renderFieldList();
        renderPropsPanel();
      }
    });
    els['lg-stage-canvas'].addEventListener('pointerdown', onStagePointerDown);
    els['lg-stage-canvas'].addEventListener('keydown', onStageKeyDown);
    window.addEventListener('keydown', onGlobalKeyDown);

    els['add-barcode-btn'].addEventListener('click', function () { addField('barcode'); });
    els['add-csv-btn'].addEventListener('click', function () { addField('csvText'); });
    els['add-static-btn'].addEventListener('click', function () { addField('staticText'); });

    els['field-list'].addEventListener('click', function (e) {
      var rm = e.target.closest('[data-remove-field]');
      if (rm) { removeFieldById(rm.getAttribute('data-remove-field')); return; }
      var pick = e.target.closest('[data-select-field]');
      if (pick) {
        state.selectedFieldId = pick.getAttribute('data-select-field');
        renderStage();
        renderFieldList();
        renderPropsPanel();
      }
    });

    els['remove-field-btn'].addEventListener('click', function () {
      if (state.selectedFieldId) removeFieldById(state.selectedFieldId);
    });
    els['field-label-input'].addEventListener('input', updateSelectedField);
    els['field-symbology-select'].addEventListener('change', updateSelectedField);
    els['field-source-select'].addEventListener('change', updateSelectedField);
    els['field-static-input'].addEventListener('input', updateSelectedField);
    els['field-align-select'].addEventListener('change', updateSelectedField);
    els['field-font-scale'].addEventListener('input', updateSelectedField);

    els['start-cell'].addEventListener('input', onStartCellInput);
    els['remember-used'].addEventListener('change', function () {
      labtoolsSheetMemory.setRemember(els['remember-used'].checked);
    });
    els['clear-used-btn'].addEventListener('click', clearUsedCells);
    els['alignment-btn'].addEventListener('click', downloadAlignmentPage);
    labtoolsSheetTapModeControl(els['tap-mode'], { onChange: renderTapHelp });
    renderTapHelp();

    els['preview-btn'].addEventListener('click', openPdfPreview);
    els['generate-btn'].addEventListener('click', generateAndDownload);
    els['dialog-download-btn'].addEventListener('click', downloadCurrentPdf);
    els['pdf-dialog-close'].addEventListener('click', closePdfDialog);
    els['pdf-dialog'].addEventListener('click', function (e) {
      if (e.target === els['pdf-dialog']) closePdfDialog();
    });
  }

  // ─── Presets & Catalog ────────────────────────────────────────────────────

  function reloadCatalog() {
    state.catalog.laser = labtoolsLabelPresetCatalog({ mode: 'laser-sheet' });
    state.catalog.thermal = labtoolsLabelPresetCatalog({ mode: 'thermal' });
  }

  function currentCatalog() {
    return state.outputMode === 'thermal' ? state.catalog.thermal : state.catalog.laser;
  }

  function findPreset(id, mode) {
    var cat = (mode || state.outputMode) === 'thermal' ? state.catalog.thermal : state.catalog.laser;
    for (var i = 0; i < cat.all.length; i++) if (cat.all[i].id === id) return cat.all[i];
    return null;
  }

  function activePresetId() {
    return state.outputMode === 'thermal' ? state.selectedThermalPresetId : state.selectedLaserPresetId;
  }

  function isCustomSelected() {
    return activePresetId() === (state.outputMode === 'thermal' ? CUSTOM_THERMAL_ID : CUSTOM_LASER_ID);
  }

  function getActivePresetRaw() {
    if (state.outputMode === 'thermal') {
      return state.selectedThermalPresetId === CUSTOM_THERMAL_ID
        ? state.customThermal
        : (findPreset(state.selectedThermalPresetId, 'thermal') || state.customThermal);
    }
    return state.selectedLaserPresetId === CUSTOM_LASER_ID
      ? state.customLaser
      : (findPreset(state.selectedLaserPresetId, 'laser-sheet') || state.customLaser);
  }

  function getValidActivePreset() {
    var p = getActivePresetRaw();
    if (!p) return null;
    return labtoolsValidateLabelPreset(p, { requireName: false }).valid ? p : null;
  }

  function ensureValidPresetSelections() {
    if (state.selectedLaserPresetId !== CUSTOM_LASER_ID && !findPreset(state.selectedLaserPresetId, 'laser-sheet')) {
      state.selectedLaserPresetId = state.catalog.laser.all[0] ? state.catalog.laser.all[0].id : CUSTOM_LASER_ID;
    }
    if (state.selectedThermalPresetId !== CUSTOM_THERMAL_ID && !findPreset(state.selectedThermalPresetId, 'thermal')) {
      state.selectedThermalPresetId = state.catalog.thermal.all[0] ? state.catalog.thermal.all[0].id : CUSTOM_THERMAL_ID;
    }
  }

  function setOutputMode(mode) {
    if (state.outputMode === mode) return;
    state.outputMode = mode;
    modeSeg.set(mode, { silent: true });
    recomputeGrid(true);
    seedCustomEditor();
    if (mode === 'laser-sheet') resetPlacementWithMemory();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function onPresetPicked(id) {
    var preset = findPreset(id, state.outputMode);
    if (!preset) return;
    if (state.outputMode === 'thermal') {
      state.selectedThermalPresetId = id;
      state.customThermal = labtoolsSanitizeLabelPreset(Object.assign({}, preset, { id: '' }), { origin: 'editor', mode: 'thermal' });
    } else {
      state.selectedLaserPresetId = id;
      state.customLaser = labtoolsSanitizeLabelPreset(Object.assign({}, preset, { id: '' }), { origin: 'editor', mode: 'laser-sheet' });
      resetPlacementWithMemory();
    }
    recomputeGrid(true);
    seedCustomEditor();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function onCustomEditorInput() {
    var mode = state.outputMode;
    var raw = { mode: mode };
    Object.keys(CUSTOM_FIELDS).forEach(function (id) {
      var key = CUSTOM_FIELDS[id];
      var val = $(id).value;
      raw[key] = key === 'name' ? val.trim() : labtoolsParseNumber(val);
    });
    var sanitized = labtoolsSanitizeLabelPreset(raw, { origin: 'editor', mode: mode });
    if (mode === 'thermal') {
      state.selectedThermalPresetId = CUSTOM_THERMAL_ID;
      state.customThermal = sanitized;
    } else {
      state.selectedLaserPresetId = CUSTOM_LASER_ID;
      state.customLaser = sanitized;
      resetPlacementWithMemory();
    }
    if (sanitized.labelWidth > 0 && sanitized.labelHeight > 0) recomputeGrid(true);
    markDirty();
    saver.schedule();
    renderAll();
  }

  function seedCustomEditor() {
    var p = getActivePresetRaw();
    if (!p) return;
    Object.keys(CUSTOM_FIELDS).forEach(function (id) {
      var el = $(id);
      if (!el || document.activeElement === el) return;
      var v = p[CUSTOM_FIELDS[id]];
      el.value = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : (v || '');
    });
  }

  function saveCurrentPreset() {
    var p = getActivePresetRaw();
    var check = p ? labtoolsValidateLabelPreset(p, { requireName: true }) : { valid: false, errors: ['Enter sheet geometry first.'] };
    if (!check.valid) { labtoolsToast(check.errors[0], { tone: 'danger' }); return; }
    var saved = labtoolsUpsertUserLabelPreset(Object.assign({}, p, {
      mode: state.outputMode,
      id: p._origin === 'user' ? p.id : '',
    }));
    reloadCatalog();
    if (state.outputMode === 'thermal') {
      state.selectedThermalPresetId = saved.id;
      state.customThermal = labtoolsSanitizeLabelPreset(Object.assign({}, saved, { id: '' }), { origin: 'editor', mode: 'thermal' });
    } else {
      state.selectedLaserPresetId = saved.id;
      state.customLaser = labtoolsSanitizeLabelPreset(Object.assign({}, saved, { id: '' }), { origin: 'editor', mode: 'laser-sheet' });
    }
    saver.schedule();
    labtoolsToast('Saved “' + saved.name + '” in this browser', { tone: 'success' });
    renderAll();
  }

  function exportPresets() {
    var allUser = state.catalog.laser.user.concat(state.catalog.thermal.user);
    var list = allUser.slice();
    var active = getActivePresetRaw();
    if (isCustomSelected() && labtoolsValidateLabelPreset(active, { requireName: true }).valid) list.push(active);
    if (!list.length) list = currentCatalog().builtin;
    labtoolsDownloadText(PRESETS_EXPORT_FILENAME, labtoolsLabelPresetsToJson(list), 'application/json;charset=utf-8');
    labtoolsToast('Exported ' + list.length + ' preset(s)', { tone: 'success' });
  }

  function importPresets(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    labtoolsReadFileAsArrayBuffer(file).then(function (buf) {
      var res = labtoolsParseLabelPresetsJson(labtoolsDecodeText(buf));
      res.presets.forEach(function (p) { labtoolsUpsertUserLabelPreset(p); });
      reloadCatalog();
      renderAll();
      var msg = 'Imported ' + res.presets.length + ' preset(s)' +
        (res.errors.length ? '; skipped ' + res.errors.length + ' (' + res.errors[0] + ')' : '');
      labtoolsToast(msg, { tone: res.errors.length ? 'warn' : 'success', duration: 5000 });
    }).catch(function () {
      labtoolsToast('Could not read that preset file.', { tone: 'danger' });
    });
  }

  function copySnippet() {
    var p = getValidActivePreset();
    if (!p) { labtoolsToast('Choose a valid preset first.', { tone: 'warn' }); return; }
    var snippet = labtoolsLabelPresetSnippet(Object.assign({}, p, {
      id: p.id && p.id.charAt(0) !== '_' ? p.id : 'custom-' + (labtoolsSlugify(p.name) || 'sheet'),
    }));
    labtoolsCopyText(snippet).then(function () {
      els['copy-fallback'].hidden = true;
      labtoolsToast('Copied — paste into assets/js/labtools-label-presets.js', { tone: 'success', duration: 4000 });
    }).catch(function () {
      els['copy-fallback'].value = snippet;
      els['copy-fallback'].hidden = false;
      els['copy-fallback'].focus();
      els['copy-fallback'].select();
    });
  }

  function clearUserPresets() {
    var count = state.catalog.laser.user.length + state.catalog.thermal.user.length;
    if (!count) { labtoolsToast('No browser-saved presets to clear.'); return; }
    labtoolsConfirmDialog({
      title: 'Clear saved presets?',
      message: 'This removes ' + count + ' browser-saved preset(s). Shipped presets are not affected.',
      confirmText: 'Clear presets', danger: true,
    }).then(function (ok) {
      if (!ok) return;
      labtoolsClearUserLabelPresets();
      reloadCatalog();
      ensureValidPresetSelections();
      saver.schedule();
      labtoolsToast('Cleared browser-saved presets', { tone: 'success' });
      renderAll();
    });
  }

  // ─── CSV & Workbench Data ─────────────────────────────────────────────────

  function readCsvFile(file) {
    labtoolsReadFileAsArrayBuffer(file).then(function (buf) {
      state.fileName = file.name;
      state.csvText = labtoolsDecodeText(buf);
      state.csvHeaderMode = 'auto';
      els['csv-textarea'].value = state.csvText;
      parseCurrentCsv();
      markDirty();
      saver.schedule();
      renderAll();
    }).catch(function () {
      labtoolsToast('Could not read “' + file.name + '”.', { tone: 'danger' });
    });
  }

  function onCsvTextareaInput() {
    state.csvText = els['csv-textarea'].value;
    state.fileName = state.csvText.trim() ? 'Pasted CSV' : '';
    state.csvHeaderMode = 'auto';
    parseCurrentCsv();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function onCsvOptionChange() {
    state.csvDelimiter = els['delimiter-select'].value;
    parseCurrentCsv();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function onHeaderToggleChange() {
    state.csvHeaderMode = els['first-row-header'].checked;
    parseCurrentCsv();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function parseCurrentCsv() {
    var parsed = lgParseCsv(state.csvText, {
      delimiter: state.csvDelimiter,
      header: state.csvHeaderMode,
    });
    state.csvHeaders = parsed.headers;
    state.csvRows = parsed.rows;
    state.csvFirstRowHeader = parsed.header;
    els['first-row-header'].checked = state.csvFirstRowHeader;
    clampFieldSourceColumns();
    if (state.copiesColumn !== '' && Number(state.copiesColumn) >= state.csvHeaders.length) {
      state.copiesColumn = '';
    }
  }

  function clampFieldSourceColumns() {
    var maxCol = Math.max(0, state.csvHeaders.length - 1);
    state.template.fields.forEach(function (f) {
      f.sourceColumn = lgClamp(f.sourceColumn, 0, maxCol);
    });
  }

  function clearCsvData() {
    state.csvText = '';
    state.csvHeaders = [];
    state.csvRows = [];
    state.fileName = '';
    state.copiesColumn = '';
    els['csv-textarea'].value = '';
    dropzone.reset();
    markDirty();
    saver.schedule();
    renderAll();
  }

  function onCopiesInput() {
    var n = labtoolsParseNumber(els['copies'].value);
    var field = els['copies'].closest('.lt-field');
    var raw = els['copies'].value.trim();
    var ok = Number.isInteger(n) && n >= 1 && n <= 500;
    var bad = raw !== '' && !ok;
    if (field) field.classList.toggle('is-invalid', bad);
    if (els['copies-msg']) {
      els['copies-msg'].textContent = bad ? 'Enter a whole number from 1 to 500.' : '';
    }
    if (!ok) return;
    state.copies = n;
    markDirty();
    saver.schedule();
    renderAll();
  }

  function expandedData() {
    return lgExpandCopies(state.csvRows, state.copies, state.copiesColumn);
  }

  function applyFromWorkbench(data, type, item) {
    var converted;
    if (type === 'sample-list') converted = lgRowsFromSampleList(data);
    else if (type === 'plate-layout') converted = lgRowsFromPlateLayout(data);
    else throw new Error('Unsupported Workbench type: ' + type);

    if (!converted.rows.length) {
      throw new Error('This item does not contain any ' + (type === 'plate-layout' ? 'assigned wells' : 'samples') + '.');
    }
    state.csvHeaders = converted.headers;
    state.csvRows = converted.rows;
    state.csvFirstRowHeader = true;
    state.csvHeaderMode = true;
    state.csvDelimiter = ',';
    state.fileName = (item && item.label) ? item.label : (type === 'plate-layout' ? 'Plate layout' : 'Sample list');
    state.csvText = labtoolsToCsv([converted.headers].concat(converted.rows), { eol: '\n', guard: false });
    state.copiesColumn = '';

    els['csv-textarea'].value = state.csvText;
    els['delimiter-select'].value = ',';
    els['first-row-header'].checked = true;
    clampFieldSourceColumns();
    markDirty();
    saver.schedule();
    renderAll();
  }

  // ─── Templates Library (with legacy v1 migration) ─────────────────────────

  function loadTemplateLibrary() {
    var list = labtoolsStore.get(TEMPLATES_KEY, null);
    var templates = [];
    if (Array.isArray(list)) {
      list.forEach(function (entry) {
        if (!entry || typeof entry !== 'object' || !entry.name) return;
        var clean = lgSanitizeTemplate(entry.template);
        if (!clean) return;
        templates.push({
          id: String(entry.id || ('tmpl-' + Date.now().toString(36) + '-' + templates.length)),
          name: String(entry.name),
          savedAt: entry.savedAt || null,
          migratedFromLegacy: !!entry.migratedFromLegacy,
          template: lgSerializeTemplate(clean),
        });
      });
    }
    var migrated = null;
    if (list === null) {
      var legacyRaw = null;
      try { legacyRaw = window.localStorage && window.localStorage.getItem(LEGACY_TEMPLATE_KEY); } catch (_) { /* ignore */ }
      if (legacyRaw) {
        var cleanLegacy = lgSanitizeTemplate(legacyRaw);
        if (cleanLegacy) {
          migrated = {
            id: 'legacy-v1',
            name: 'Saved template (v1)',
            savedAt: Date.now(),
            migratedFromLegacy: true,
            template: lgSerializeTemplate(cleanLegacy),
          };
          templates.unshift(migrated);
          labtoolsStore.set(TEMPLATES_KEY, templates);
        }
      }
    }
    state.templates = templates;
    state.selectedTemplateId = templates[0] ? templates[0].id : '';
    return migrated;
  }

  function persistTemplates() {
    labtoolsStore.set(TEMPLATES_KEY, state.templates);
  }

  function applyTemplateObject(rawTemplate, announce) {
    var clean = lgSanitizeTemplate(rawTemplate);
    if (!clean) return false;
    state.template = clean;
    state.selectedFieldId = clean.fields[0] ? clean.fields[0].id : '';
    clampFieldSourceColumns();
    markDirty();
    if (saver) saver.schedule();
    if (announce) labtoolsToast('Loaded template', { tone: 'success' });
    return true;
  }

  function loadSelectedTemplate() {
    var entry = state.templates.filter(function (t) { return t.id === state.selectedTemplateId; })[0];
    if (!entry) { labtoolsToast('Choose a saved template first.'); return; }
    if (!applyTemplateObject(entry.template, false)) {
      labtoolsToast('Could not load that template.', { tone: 'danger' });
      return;
    }
    labtoolsToast('Loaded template “' + entry.name + '”', { tone: 'success' });
    renderAll();
  }

  function saveTemplateAs() {
    if (!state.template.fields.length) {
      labtoolsToast('Add at least one field before saving a template.', { tone: 'warn' });
      return;
    }
    var current = state.templates.filter(function (t) { return t.id === state.selectedTemplateId; })[0];
    var preset = getActivePresetRaw();
    var suggested = current ? current.name : (preset && preset.name ? preset.name + ' layout' : 'My label template');
    labtoolsPromptDialog({
      title: 'Save template',
      label: 'Template name',
      value: suggested,
      confirmText: 'Save',
      placeholder: 'e.g. Cryo vial with QR',
    }).then(function (name) {
      if (!name) return;
      var trimmed = name.trim();
      if (!trimmed) return;
      var existing = state.templates.filter(function (t) { return t.name.toLowerCase() === trimmed.toLowerCase(); })[0];
      var gate = existing ? labtoolsConfirmDialog({
        title: 'Replace template?',
        message: 'A template named “' + existing.name + '” already exists. Replace it?',
        confirmText: 'Replace', danger: true,
      }) : Promise.resolve(true);
      gate.then(function (ok) {
        if (!ok) return;
        var payload = lgSerializeTemplate(state.template);
        if (existing) {
          existing.name = trimmed;
          existing.savedAt = Date.now();
          existing.template = payload;
          state.selectedTemplateId = existing.id;
        } else {
          var id = 'tmpl-' + (labtoolsSlugify(trimmed) || 'layout') + '-' + Date.now().toString(36);
          state.templates.unshift({ id: id, name: trimmed, savedAt: Date.now(), template: payload });
          state.selectedTemplateId = id;
        }
        persistTemplates();
        renderTemplates();
        labtoolsToast('Saved template “' + trimmed + '”', { tone: 'success' });
      });
    });
  }

  function deleteSelectedTemplate() {
    var entry = state.templates.filter(function (t) { return t.id === state.selectedTemplateId; })[0];
    if (!entry) return;
    labtoolsConfirmDialog({
      title: 'Delete template?',
      message: 'Remove “' + entry.name + '” from this browser?',
      confirmText: 'Delete', danger: true,
    }).then(function (ok) {
      if (!ok) return;
      state.templates = state.templates.filter(function (t) { return t.id !== entry.id; });
      state.selectedTemplateId = state.templates[0] ? state.templates[0].id : '';
      persistTemplates();
      renderTemplates();
      labtoolsToast('Deleted template “' + entry.name + '”');
    });
  }

  // ─── Grid & Fields ────────────────────────────────────────────────────────

  function recomputeGrid(remap) {
    var preset = getActivePresetRaw();
    if (!preset || !(preset.labelWidth > 0) || !(preset.labelHeight > 0)) return;
    var oldGrid = { cols: state.template.grid.cols, rows: state.template.grid.rows };
    var nextGrid = lgGridForLabel(preset.labelWidth, preset.labelHeight);
    state.template.grid = nextGrid;
    if (remap) lgRemapFields(state.template.fields, oldGrid, nextGrid);
    else state.template.fields.forEach(function (f) { lgClampField(f, nextGrid); });
  }

  function adjustGrid(dCols, dRows) {
    var oldGrid = { cols: state.template.grid.cols, rows: state.template.grid.rows };
    var nextGrid = {
      cols: lgClamp(oldGrid.cols + dCols, 2, 20),
      rows: lgClamp(oldGrid.rows + dRows, 1, 10),
    };
    if (nextGrid.cols === oldGrid.cols && nextGrid.rows === oldGrid.rows) return;
    lgRemapFields(state.template.fields, oldGrid, nextGrid);
    state.template.grid = nextGrid;
    markDirty();
    saver.schedule();
    renderAll();
  }

  function findField(id) {
    for (var i = 0; i < state.template.fields.length; i++) {
      if (state.template.fields[i].id === id) return state.template.fields[i];
    }
    return null;
  }

  function addField(type) {
    var g = state.template.grid;
    var field;
    if (type === 'barcode') {
      field = {
        id: lgFieldId(), type: 'barcode', symbology: 'datamatrix', label: 'DataMatrix',
        sourceColumn: 0, staticText: '',
        colStart: 1, rowStart: 1, colEnd: Math.min(3, g.cols) + 1, rowEnd: Math.min(3, g.rows) + 1,
        align: 'center', fontScale: 1,
      };
    } else if (type === 'csvText') {
      var nextIdx = state.csvHeaders.length
        ? Math.min(state.template.fields.filter(function (f) { return f.type === 'csvText'; }).length, state.csvHeaders.length - 1)
        : 0;
      field = {
        id: lgFieldId(), type: 'csvText',
        label: state.csvHeaders[nextIdx] || 'CSV Field',
        sourceColumn: nextIdx, staticText: '',
        colStart: Math.min(4, Math.max(1, g.cols - 1)), rowStart: 1, colEnd: g.cols + 1, rowEnd: 2,
        align: 'left', fontScale: 1,
      };
    } else {
      field = {
        id: lgFieldId(), type: 'staticText', label: 'Static text',
        sourceColumn: 0, staticText: 'LabTools',
        colStart: Math.min(4, Math.max(1, g.cols - 1)), rowStart: Math.max(1, g.rows), colEnd: g.cols + 1, rowEnd: g.rows + 1,
        align: 'left', fontScale: 0.9,
      };
    }
    lgClampField(field, g);
    state.template.fields.push(field);
    state.selectedFieldId = field.id;
    markDirty();
    saver.schedule();
    renderAll();
  }

  function removeFieldById(id) {
    var idx = -1;
    for (var i = 0; i < state.template.fields.length; i++) {
      if (state.template.fields[i].id === id) { idx = i; break; }
    }
    if (idx === -1) return;
    var removed = state.template.fields[idx];
    state.template.fields.splice(idx, 1);
    if (state.selectedFieldId === id) {
      state.selectedFieldId = state.template.fields[0] ? state.template.fields[0].id : '';
    }
    markDirty();
    saver.schedule();
    renderAll();
    labtoolsToast('Removed “' + removed.label + '”', {
      action: {
        label: 'Undo',
        onAction: function () {
          state.template.fields.splice(Math.min(idx, state.template.fields.length), 0, removed);
          state.selectedFieldId = removed.id;
          markDirty();
          saver.schedule();
          renderAll();
        },
      },
    });
  }

  function updateSelectedField() {
    var field = findField(state.selectedFieldId);
    if (!field) return;
    var oldSym = field.symbology;
    if (field.type === 'barcode') {
      var nextSym = els['field-symbology-select'].value;
      if (LG_SYMBOLOGIES[nextSym]) {
        var oldDefault = LG_SYMBOLOGIES[oldSym] ? LG_SYMBOLOGIES[oldSym].name : '';
        field.symbology = nextSym;
        if (!els['field-label-input'].value.trim() || els['field-label-input'].value.trim() === oldDefault) {
          field.label = LG_SYMBOLOGIES[nextSym].name;
          els['field-label-input'].value = field.label;
        }
      }
    }
    var labelVal = els['field-label-input'].value.trim();
    field.label = labelVal || lgFieldTypeName(field);
    if (field.type !== 'staticText') {
      field.sourceColumn = Math.max(0, Number(els['field-source-select'].value || 0));
    } else {
      field.staticText = els['field-static-input'].value;
    }
    field.align = els['field-align-select'].value || 'left';
    var fs = labtoolsParseNumber(els['field-font-scale'].value);
    if (Number.isFinite(fs)) field.fontScale = lgClamp(fs, 0.6, 2);
    markDirty();
    saver.schedule();
    renderCanvasHeader();
    renderStage();
    renderSamples();
    renderFieldList();
    renderPropsGeom();
    renderBottomBar();
  }

  // ─── Stage Drag, Resize & Keyboard Nudge ──────────────────────────────────

  function onStagePointerDown(event) {
    var handle = event.target.closest('[data-resize-field]');
    var block = event.target.closest('[data-drag-field]');
    if (!block) return;
    var fieldId = handle ? handle.getAttribute('data-resize-field') : block.getAttribute('data-drag-field');
    var field = findField(fieldId);
    if (!field) return;
    state.selectedFieldId = field.id;
    dragState = {
      type: handle ? 'resize' : 'move',
      pointerId: event.pointerId,
      fieldId: field.id,
      startX: event.clientX,
      startY: event.clientY,
      startField: Object.assign({}, field),
      stageRect: els['lg-stage-canvas'].getBoundingClientRect(),
    };
    document.addEventListener('pointermove', onFieldDragMove);
    document.addEventListener('pointerup', endFieldDrag);
    document.addEventListener('pointercancel', endFieldDrag);
    event.preventDefault();
    renderStage();
    renderFieldList();
    renderPropsPanel();
  }

  function onFieldDragMove(event) {
    if (!dragState) return;
    if (dragState.pointerId != null && event.pointerId !== dragState.pointerId) return;
    var field = findField(dragState.fieldId);
    if (!field || !dragState.stageRect.width || !dragState.stageRect.height) return;
    var grid = state.template.grid;
    var dx = Math.round(((event.clientX - dragState.startX) / dragState.stageRect.width) * grid.cols);
    var dy = Math.round(((event.clientY - dragState.startY) / dragState.stageRect.height) * grid.rows);
    var w = dragState.startField.colEnd - dragState.startField.colStart;
    var h = dragState.startField.rowEnd - dragState.startField.rowStart;
    if (dragState.type === 'move') {
      field.colStart = dragState.startField.colStart + dx;
      field.rowStart = dragState.startField.rowStart + dy;
      field.colEnd = field.colStart + w;
      field.rowEnd = field.rowStart + h;
    } else {
      field.colEnd = Math.max(field.colStart + 1, dragState.startField.colEnd + dx);
      field.rowEnd = Math.max(field.rowStart + 1, dragState.startField.rowEnd + dy);
    }
    lgClampField(field, grid);
    markDirty();
    renderStage();
    renderPropsGeom();
  }

  function endFieldDrag() {
    if (!dragState) return;
    dragState = null;
    document.removeEventListener('pointermove', onFieldDragMove);
    document.removeEventListener('pointerup', endFieldDrag);
    document.removeEventListener('pointercancel', endFieldDrag);
    saver.schedule();
    renderAll();
  }

  function onStageKeyDown(event) {
    var block = event.target.closest('[data-drag-field]');
    if (!block) return;
    var id = block.getAttribute('data-drag-field');
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      state.selectedFieldId = id;
      renderStage();
      renderFieldList();
      renderPropsPanel();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeFieldById(id);
    }
  }

  function onGlobalKeyDown(event) {
    if (event.defaultPrevented || !state.selectedFieldId) return;
    if (document.querySelector('dialog[open]') || els['pdf-dialog'].open) return;
    var inCanvas = els['lg-stage-canvas'].contains(event.target);
    var inFieldList = els['field-list'].contains(event.target);
    if (!inCanvas && !inFieldList) return;
    var tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    var field = findField(state.selectedFieldId);
    if (!field) return;
    var resize = event.shiftKey;
    var step = event.altKey ? 2 : 1;
    var dx = 0, dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;
    event.preventDefault();
    if (resize) {
      field.colEnd = Math.max(field.colStart + 1, field.colEnd + dx);
      field.rowEnd = Math.max(field.rowStart + 1, field.rowEnd + dy);
    } else {
      var w = field.colEnd - field.colStart;
      var h = field.rowEnd - field.rowStart;
      field.colStart += dx;
      field.rowStart += dy;
      field.colEnd = field.colStart + w;
      field.rowEnd = field.rowStart + h;
    }
    lgClampField(field, state.template.grid);
    markDirty();
    saver.schedule();
    renderAll();
    var focused = inFieldList
      ? els['field-list'].querySelector('[data-select-field="' + field.id + '"]')
      : els['lg-stage-canvas'].querySelector('[data-drag-field="' + field.id + '"]');
    if (focused) focused.focus();
  }

  // ─── Placement & Sheet Memory ─────────────────────────────────────────────

  function currentPlan() {
    if (state.outputMode !== 'laser-sheet') return null;
    var p = getValidActivePreset();
    if (!p) return null;
    return labtoolsPlacementPlan({
      cellsPerSheet: p.columns * p.rows,
      labelCount: expandedData().rows.length,
      startAt: state.startAt,
      used: state.used,
    });
  }

  function resetPlacementWithMemory() {
    state.startAt = 0;
    state.used = [];
    state.memoryNote = '';
    applySheetMemory();
  }

  function applySheetMemory() {
    state.memoryNote = '';
    if (state.outputMode !== 'laser-sheet') return;
    var p = getValidActivePreset();
    if (!p || !labtoolsSheetMemory.remember()) return;
    var mem = labtoolsSheetMemory.get(labtoolsLabelPresetKey(p));
    if (!mem || !mem.used.length) return;
    state.used = mem.used.filter(function (i) { return i < p.columns * p.rows; });
    state.startAt = 0;
    state.memoryNote = 'Marked ' + state.used.length + ' cell' + (state.used.length === 1 ? '' : 's') +
      ' used from your last print on this sheet' + (mem.savedAt ? ' (' + labtoolsRelativeTime(mem.savedAt) + ')' : '') + '.';
  }

  function onSheetCellClick(index, event) {
    var plan = currentPlan();
    if (!plan) return;
    // The tap mode (default: set the start cell) applies to a plain click; Shift reverses it.
    var action = labtoolsSheetCellAction(labtoolsSheetTapMode.get(), !!(event && event.shiftKey));
    var next = labtoolsApplySheetCellClick(state, plan, index, action);
    if (next.error) { labtoolsToast(next.error, { tone: 'info' }); return; }
    state.startAt = next.startAt;
    state.used = next.used;
    markDirty();
    saver.schedule();
    els['sheet-preview']._ltlsRefocus = true;
    renderPlacement();
    renderSamples();
    renderBottomBar();
    els['sheet-preview']._ltlsRefocus = false;
  }

  function renderTapHelp() {
    els['tap-help'].textContent = labtoolsSheetTapHelp(labtoolsSheetTapMode.get());
  }

  function onStartCellInput() {
    var p = getValidActivePreset();
    var max = p ? p.columns * p.rows : 1;
    var raw = els['start-cell'].value.trim();
    var n = labtoolsParseNumber(raw);
    var field = els['start-cell'].closest('.lt-field');
    var ok = Number.isInteger(n) && n >= 1 && n <= max;
    var bad = raw !== '' && !ok;
    if (field) field.classList.toggle('is-invalid', bad);
    if (els['start-cell-msg']) {
      els['start-cell-msg'].textContent = bad ? 'Enter a whole number from 1 to ' + max + '.' : '';
    }
    if (!ok) return;
    state.startAt = n - 1;
    markDirty();
    saver.schedule();
    renderPlacement();
    renderSamples();
    renderBottomBar();
  }

  function clearUsedCells() {
    var p = getValidActivePreset();
    var key = p ? labtoolsLabelPresetKey(p) : '';
    var prev = { used: state.used.slice(), startAt: state.startAt, mem: key ? labtoolsSheetMemory.get(key) : null };
    state.used = [];
    state.startAt = 0;
    state.memoryNote = '';
    if (key) labtoolsSheetMemory.clear(key);
    markDirty();
    saver.schedule();
    renderPlacement();
    renderSamples();
    renderBottomBar();
    labtoolsToast('Cleared used cells', {
      action: {
        label: 'Undo',
        onAction: function () {
          state.used = prev.used;
          state.startAt = prev.startAt;
          if (key && prev.mem) labtoolsSheetMemory.set(key, prev.mem.used);
          markDirty();
          saver.schedule();
          renderPlacement();
          renderSamples();
          renderBottomBar();
        },
      },
    });
  }

  function rememberUsedAfterPrint() {
    if (state.outputMode !== 'laser-sheet' || !labtoolsSheetMemory.remember()) return;
    var p = getValidActivePreset();
    var plan = currentPlan();
    if (!p || !plan || !plan.labelCells.length) return;
    var key = labtoolsLabelPresetKey(p);
    var prev = labtoolsSheetMemory.get(key);
    var nextUsed = labtoolsUsedCellsAfterPrint(plan);
    labtoolsSheetMemory.set(key, nextUsed);
    labtoolsToast('Remembered used cells for your next print on this sheet', {
      tone: 'success', duration: 5000,
      action: {
        label: 'Undo',
        onAction: function () {
          labtoolsSheetMemory.set(key, prev ? prev.used : []);
        },
      },
    });
  }

  function downloadAlignmentPage() {
    var p = getValidActivePreset();
    if (!p) { labtoolsToast('Choose a valid sheet first.', { tone: 'warn' }); return; }
    if (!state.hasPdfLib) { labtoolsToast('The PDF library did not load.', { tone: 'danger' }); return; }
    labtoolsAlignmentTestPdf(p).then(function (bytes) {
      var name = 'label-alignment-' + (labtoolsSlugify(p.sku || p.name) || 'sheet') + '.pdf';
      return labtoolsSaveFile(name, new Blob([bytes], { type: 'application/pdf' }), { description: 'PDF document' });
    }).catch(function (err) {
      labtoolsToast(err && err.message ? err.message : 'Could not build the alignment page.', { tone: 'danger' });
    });
  }

  // ─── Barcode & PDF Generation ─────────────────────────────────────────────

  function getBarcodeCanvas() {
    if (!barcodeCanvas) barcodeCanvas = document.createElement('canvas');
    return barcodeCanvas;
  }

  function getBarcodeExportCanvas() {
    if (!barcodeExportCanvas) barcodeExportCanvas = document.createElement('canvas');
    return barcodeExportCanvas;
  }

  function barcodeDataUrl(symbology, text) {
    if (!state.hasBwip || !text) return '';
    var sym = LG_SYMBOLOGIES[symbology] || LG_SYMBOLOGIES.datamatrix;
    var key = sym.bcid + '\0' + text;
    if (barcodeUrlCache.has(key)) return barcodeUrlCache.get(key);
    try {
      var c = getBarcodeCanvas();
      bwipjs.toCanvas(c, { bcid: sym.bcid, text: String(text), scale: 3, includetext: false, paddingwidth: 0, paddingheight: 0 });
      var url = c.toDataURL('image/png');
      if (barcodeUrlCache.size >= MAX_BARCODE_CACHE) barcodeUrlCache.clear();
      barcodeUrlCache.set(key, url);
      return url;
    } catch (_) {
      return '';
    }
  }

  function renderBarcodePngBytes(symbology, text) {
    return new Promise(function (resolve) {
      if (!state.hasBwip) { resolve(null); return; }
      var sym = LG_SYMBOLOGIES[symbology] || LG_SYMBOLOGIES.datamatrix;
      var canvas = getBarcodeExportCanvas();
      try {
        bwipjs.toCanvas(canvas, { bcid: sym.bcid, text: String(text), scale: 4, includetext: false, paddingwidth: 0, paddingheight: 0 });
      } catch (_) {
        resolve(null);
        return;
      }
      if (canvas.toBlob) {
        canvas.toBlob(function (blob) {
          if (!blob) { resolve(null); return; }
          labtoolsReadFileAsArrayBuffer(blob).then(function (buf) { resolve(new Uint8Array(buf)); }, function () { resolve(null); });
        }, 'image/png');
      } else {
        try {
          var b64 = canvas.toDataURL('image/png').split(',')[1];
          var bin = atob(b64);
          var out = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          resolve(out);
        } catch (_) { resolve(null); }
      }
    });
  }

  function canGeneratePdf() {
    if (!state.hasPdfLib || state.output.generating) return false;
    var exp = expandedData();
    if (!exp.rows.length || !state.template.fields.length) return false;
    if (!getValidActivePreset()) return false;
    var hasBarcode = state.template.fields.some(function (f) { return f.type === 'barcode'; });
    if (hasBarcode && !state.hasBwip) return false;
    var issues = lgBarcodeIssues(state.template.fields, exp.rows);
    if (issues.some(function (i) { return i.severity === 'danger'; })) return false;
    return true;
  }

  function fieldToPdfRect(field, grid, labelRect) {
    var x = labelRect.x + ((field.colStart - 1) / grid.cols) * labelRect.width;
    var top = ((field.rowStart - 1) / grid.rows) * labelRect.height;
    var width = ((field.colEnd - field.colStart) / grid.cols) * labelRect.width;
    var height = ((field.rowEnd - field.rowStart) / grid.rows) * labelRect.height;
    return {
      x: x + 2,
      y: labelRect.y + labelRect.height - top - height + 2,
      width: Math.max(1, width - 4),
      height: Math.max(1, height - 4),
    };
  }

  function truncateToWidth(text, font, fontSize, maxWidth) {
    if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
    var suffix = '...';
    var out = text;
    while (out.length > 0 && font.widthOfTextAtSize(out + suffix, fontSize) > maxWidth) {
      out = out.slice(0, -1);
    }
    return out ? out + suffix : '';
  }

  function drawTextField(page, font, row, field, rect) {
    var raw = lgFieldValue(field, row);
    if (!raw) return;
    var text = labtoolsPdfSafeText(raw);
    if (!text) return;
    var fontSize = lgClamp(Math.min(rect.height * 0.48, (rect.width / Math.max(2, text.length)) * 1.6) * (field.fontScale || 1), 4, 18);
    var truncated = truncateToWidth(text, font, fontSize, rect.width);
    if (!truncated) return;
    var textWidth = font.widthOfTextAtSize(truncated, fontSize);
    var x = rect.x;
    if (field.align === 'center') x = rect.x + Math.max(0, (rect.width - textWidth) / 2);
    else if (field.align === 'right') x = rect.x + Math.max(0, rect.width - textWidth);
    page.drawText(truncated, {
      x: x,
      y: rect.y + Math.max(1, (rect.height - fontSize) / 2),
      size: fontSize,
      font: font,
      color: PDFLib.rgb(0, 0, 0),
      maxWidth: rect.width,
    });
  }

  async function drawLabel(doc, page, font, boldFont, row, labelRect, rowIndex, embeddedPngs) {
    if (state.drawBorder) {
      page.drawRectangle({
        x: labelRect.x, y: labelRect.y, width: labelRect.width, height: labelRect.height,
        borderColor: PDFLib.rgb(0.65, 0.65, 0.65), borderWidth: 0.5,
      });
    }
    var grid = state.template.grid;
    for (var i = 0; i < state.template.fields.length; i++) {
      var field = state.template.fields[i];
      var rect = fieldToPdfRect(field, grid, labelRect);
      if (field.type === 'barcode') {
        var text = lgFieldValue(field, row);
        if (!text) throw new Error('Row ' + (rowIndex + 1) + ': blank barcode value in ' + field.label + '.');
        var symKey = (field.symbology || 'datamatrix') + '\0' + text;
        var png = embeddedPngs.get(symKey);
        if (!png) {
          var pngBytes = await renderBarcodePngBytes(field.symbology, text);
          if (!pngBytes) throw new Error('Barcode render failed for row ' + (rowIndex + 1) + ' in ' + field.label + '.');
          png = await doc.embedPng(pngBytes);
          embeddedPngs.set(symKey, png);
        }
        var sym = LG_SYMBOLOGIES[field.symbology] || LG_SYMBOLOGIES.datamatrix;
        var box;
        if (sym.square) {
          var side = Math.min(rect.width, rect.height);
          box = { x: rect.x + (rect.width - side) / 2, y: rect.y + (rect.height - side) / 2, width: side, height: side };
        } else {
          box = labtoolsLetterbox(png.width, png.height, rect);
        }
        page.drawImage(png, box);
      } else {
        drawTextField(page, field.type === 'staticText' ? boldFont : font, row, field, rect);
      }
    }
  }

  /** @returns {Promise<Uint8Array|null>} */
  async function generatePdfBytes() {
    if (!state.hasPdfLib) {
      labtoolsSetStatus(els['export-status'], 'The PDF library did not load.', 'danger');
      return null;
    }
    var exp = expandedData();
    if (!exp.rows.length) {
      labtoolsSetStatus(els['export-status'], 'Load CSV or Workbench data first.', 'warn');
      return null;
    }
    if (!state.template.fields.length) {
      labtoolsSetStatus(els['export-status'], 'Add at least one label field first.', 'warn');
      return null;
    }
    var preset = getValidActivePreset();
    if (!preset) {
      var errs = labtoolsValidateLabelPreset(getActivePresetRaw(), { requireName: false }).errors;
      labtoolsSetStatus(els['export-status'], errs[0] || 'Fix sheet geometry before exporting.', 'warn');
      return null;
    }
    var issues = lgBarcodeIssues(state.template.fields, exp.rows);
    if (issues.some(function (i) { return i.severity === 'danger'; })) {
      labtoolsSetStatus(els['export-status'], lgIssueSummary(issues), 'danger');
      return null;
    }
    if (state.template.fields.some(function (f) { return f.type === 'barcode'; }) && !state.hasBwip) {
      labtoolsSetStatus(els['export-status'], 'The barcode library did not load.', 'danger');
      return null;
    }

    state.output.generating = true;
    clearOutput();
    labtoolsSetStatus(els['export-status'], 'Generating PDF…', 'info');
    renderBottomBar();
    try {
      var doc = await PDFLib.PDFDocument.create();
      var font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
      var boldFont = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
      var embeddedPngs = new Map();

      if (state.outputMode === 'thermal') {
        var pw = labtoolsLabelInToPt(preset.labelWidth);
        var ph = labtoolsLabelInToPt(preset.labelHeight);
        for (var i = 0; i < exp.rows.length; i++) {
          var tPage = doc.addPage([pw, ph]);
          await drawLabel(doc, tPage, font, boldFont, exp.rows[i], { x: 0, y: 0, width: pw, height: ph }, exp.sourceIndex[i], embeddedPngs);
        }
      } else {
        var geometry = labtoolsBuildSheetGeometry(preset);
        var plan = currentPlan();
        var cps = geometry.cellsPerSheet;
        var lastCell = plan.labelCells[plan.labelCells.length - 1];
        var sheetCount = Math.floor(lastCell / cps) + 1;
        var pages = [];
        for (var s = 0; s < sheetCount; s++) {
          pages.push(doc.addPage([geometry.pageWidthPt, geometry.pageHeightPt]));
        }
        for (var li = 0; li < plan.labelCells.length; li++) {
          var globalCell = plan.labelCells[li];
          var sheetIdx = Math.floor(globalCell / cps);
          var localCell = globalCell % cps;
          var cellRect = labtoolsSheetRectToPdf(geometry.cells[localCell], preset.pageHeight);
          await drawLabel(doc, pages[sheetIdx], font, boldFont, exp.rows[li], cellRect, exp.sourceIndex[li], embeddedPngs);
        }
      }

      doc.setTitle('LabTools Labels');
      doc.setProducer('LabTools');
      doc.setCreator('LabTools label-generator');
      var bytes = await doc.save();
      state.output.bytes = bytes;
      state.output.dirty = false;
      state.output.url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      var warnMsg = issues.length ? 'PDF ready — ' + lgIssueSummary(issues) : 'PDF ready · ' + exp.rows.length + ' label' + (exp.rows.length === 1 ? '' : 's') + '.';
      labtoolsSetStatus(els['export-status'], warnMsg, issues.length ? 'warn' : 'success');
      return bytes;
    } catch (err) {
      labtoolsSetStatus(els['export-status'], err && err.message ? err.message : 'Failed to generate PDF.', 'danger');
      return null;
    } finally {
      state.output.generating = false;
      renderBottomBar();
    }
  }

  function outputFilename() {
    return 'labtools-labels-' + state.outputMode + '.pdf';
  }

  async function openPdfPreview() {
    var bytes = state.output.dirty || !state.output.bytes ? await generatePdfBytes() : state.output.bytes;
    if (!bytes || !state.output.url) return;
    els['pdf-preview'].src = state.output.url;
    var dlg = els['pdf-dialog'];
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute('open', '');
    }
  }

  function closePdfDialog() {
    var dlg = els['pdf-dialog'];
    if (typeof dlg.close === 'function' && dlg.open) dlg.close();
    else dlg.removeAttribute('open');
  }

  async function downloadCurrentPdf() {
    if (!state.output.bytes || state.output.dirty) return;
    var result = await labtoolsSaveFile(outputFilename(), new Blob([state.output.bytes], { type: 'application/pdf' }), { description: 'PDF document' });
    if (result === 'cancelled') return;
    labtoolsSetStatus(els['export-status'], result === 'saved' ? 'PDF saved.' : 'PDF downloaded.', 'success');
    rememberUsedAfterPrint();
  }

  async function generateAndDownload() {
    var bytes = state.output.dirty || !state.output.bytes ? await generatePdfBytes() : state.output.bytes;
    if (!bytes) return;
    await downloadCurrentPdf();
  }

  function markDirty() {
    state.output.dirty = true;
    clearOutput();
  }

  function clearOutput() {
    if (state.output.url) URL.revokeObjectURL(state.output.url);
    state.output.url = '';
    state.output.bytes = null;
  }

  // ─── Autosave & Reset ─────────────────────────────────────────────────────

  function getAutosaveState() {
    return {
      outputMode: state.outputMode,
      selectedLaserPresetId: state.selectedLaserPresetId,
      selectedThermalPresetId: state.selectedThermalPresetId,
      customLaser: labtoolsNormalizeLabelPreset(state.customLaser),
      customThermal: labtoolsNormalizeLabelPreset(state.customThermal),
      drawBorder: state.drawBorder,
      template: lgSerializeTemplate(state.template),
      copies: state.copies,
      copiesColumn: state.copiesColumn,
      startAt: state.startAt,
      used: state.used.slice(),
      csvDelimiter: state.csvDelimiter,
      csvHeaderMode: state.csvHeaderMode,
      fileName: state.fileName,
      csvText: state.csvText.length <= MAX_AUTOSAVE_CSV ? state.csvText : '',
    };
  }

  function applyAutosaveState(saved) {
    if (!saved || typeof saved !== 'object') return;
    if (saved.outputMode === 'thermal' || saved.outputMode === 'laser-sheet') state.outputMode = saved.outputMode;
    if (saved.selectedLaserPresetId) state.selectedLaserPresetId = String(saved.selectedLaserPresetId);
    if (saved.selectedThermalPresetId) state.selectedThermalPresetId = String(saved.selectedThermalPresetId);
    if (saved.customLaser) state.customLaser = labtoolsSanitizeLabelPreset(saved.customLaser, { origin: 'editor', mode: 'laser-sheet' });
    if (saved.customThermal) state.customThermal = labtoolsSanitizeLabelPreset(saved.customThermal, { origin: 'editor', mode: 'thermal' });
    state.drawBorder = !!saved.drawBorder;
    if (saved.template) {
      var clean = lgSanitizeTemplate(saved.template);
      if (clean) state.template = clean;
    }
    state.copies = lgClamp(Math.round(lgNum(saved.copies, 1)), 1, 500);
    state.copiesColumn = saved.copiesColumn !== undefined && saved.copiesColumn !== null ? String(saved.copiesColumn) : '';
    state.startAt = Math.max(0, Math.trunc(lgNum(saved.startAt, 0)));
    state.used = Array.isArray(saved.used) ? saved.used.map(Number).filter(function (n) { return Number.isInteger(n) && n >= 0; }) : [];
    state.csvDelimiter = saved.csvDelimiter || 'auto';
    state.csvHeaderMode = saved.csvHeaderMode !== undefined ? saved.csvHeaderMode : 'auto';
    state.fileName = saved.fileName ? String(saved.fileName) : '';
    if (saved.csvText) {
      state.csvText = String(saved.csvText);
      parseCurrentCsv();
    }
  }

  function syncControlsFromState() {
    modeSeg.set(state.outputMode, { silent: true });
    els['csv-textarea'].value = state.csvText;
    els['delimiter-select'].value = state.csvDelimiter;
    els['first-row-header'].checked = state.csvFirstRowHeader;
    els['copies'].value = String(state.copies);
    var copiesField = els['copies'].closest('.lt-field');
    if (copiesField) copiesField.classList.remove('is-invalid');
    if (els['copies-msg']) els['copies-msg'].textContent = '';
    els['draw-border'].checked = state.drawBorder;
  }

  function resetWorkspaceDirect() {
    clearOutput();
    state.csvText = '';
    state.csvHeaders = [];
    state.csvRows = [];
    state.csvDelimiter = 'auto';
    state.csvHeaderMode = 'auto';
    state.csvFirstRowHeader = true;
    state.fileName = '';
    state.copies = 1;
    state.copiesColumn = '';
    state.outputMode = 'laser-sheet';
    state.selectedLaserPresetId = DEFAULT_LASER_ID;
    state.selectedThermalPresetId = DEFAULT_THERMAL_ID;
    state.customLaser = defaultCustomLaser();
    state.customThermal = defaultCustomThermal();
    state.drawBorder = false;
    state.template = lgDefaultTemplate();
    state.selectedFieldId = state.template.fields[0].id;
    state.startAt = 0;
    state.used = [];
    state.memoryNote = '';
    ensureValidPresetSelections();
    recomputeGrid(false);
    applySheetMemory();
    dropzone.reset();
    seedCustomEditor();
    syncControlsFromState();
    if (saver) saver.clear();
    labtoolsSetStatus(els['export-status'], '');
    renderAll();
  }

  function startOver() {
    if (!state.csvRows.length && state.template.fields.length === 3 && !state.used.length && !state.startAt) {
      resetWorkspaceDirect();
      return;
    }
    labtoolsConfirmDialog({
      title: 'Reset the labels?',
      message: 'This clears the current data, placement, and layout edits. Your saved templates and browser presets are kept.',
      confirmText: 'Reset', danger: true,
    }).then(function (ok) { if (ok) resetWorkspaceDirect(); });
  }

  // ─── Rendering ────────────────────────────────────────────────────────────

  function renderAll() {
    renderDataCard();
    renderOutputCard();
    renderTemplates();
    renderCanvasHeader();
    renderStage();
    renderSamples();
    renderFieldList();
    renderPropsPanel();
    renderPlacement();
    renderBottomBar();
  }

  function renderDataCard() {
    var count = state.csvRows.length;
    els['csv-row-count'].hidden = !count;
    els['csv-row-count'].textContent = count + ' row' + (count === 1 ? '' : 's');
    els['clear-csv-btn'].hidden = !count;

    if (count) {
      dropzone.setLoaded(state.fileName || 'CSV data');
      els['csv-dropzone-sub'].textContent = count + ' row' + (count === 1 ? '' : 's') + ' · ' + state.csvHeaders.length + ' col' + (state.csvHeaders.length === 1 ? '' : 's') + ' · click to replace';
    } else {
      dropzone.reset();
      els['csv-dropzone-sub'].textContent = 'Comma, tab or semicolon separated';
    }

    var maxChips = 8;
    var chips = state.csvHeaders.slice(0, maxChips).map(function (h) {
      return '<span class="lg-chip">' + labtoolsEscapeHtml(h) + '</span>';
    }).join('');
    if (state.csvHeaders.length > maxChips) {
      chips += '<span class="lg-chip">+' + (state.csvHeaders.length - maxChips) + ' more</span>';
    }
    els['csv-columns'].innerHTML = chips;
    els['paste-summary'].textContent = count ? 'Edit CSV text' : 'Paste CSV instead';

    var colSel = els['copies-column'];
    var prev = state.copiesColumn;
    var opts = '<option value="">—</option>' + state.csvHeaders.map(function (h, i) {
      return '<option value="' + i + '">' + labtoolsEscapeHtml(h) + '</option>';
    }).join('');
    if (colSel._lgHtml !== opts) {
      colSel.innerHTML = opts;
      colSel._lgHtml = opts;
    }
    colSel.value = prev;
  }

  function renderOutputCard() {
    var isThermal = state.outputMode === 'thermal';
    els['custom-editor'].classList.toggle('lg-is-thermal', isThermal);
    renderPresetPicker();

    var p = getActivePresetRaw();
    var valid = !!getValidActivePreset();
    var errs = isCustomSelected() ? labtoolsValidateLabelPreset(p, { requireName: false }).errors : [];
    els['custom-errors'].hidden = !errs.length;
    els['custom-errors'].textContent = errs[0] || '';
    if (isCustomSelected()) els['custom-details'].open = true;
    els['save-preset-btn'].disabled = !isCustomSelected() || !labtoolsValidateLabelPreset(p, { requireName: true }).valid;

    var kv = '';
    if (p) {
      var fi = labtoolsFormatInches;
      kv = '<dt>Label</dt><dd>' + fi(p.labelWidth) + ' × ' + fi(p.labelHeight) + ' in</dd>';
      if (!isThermal) {
        kv += '<dt>Grid</dt><dd>' + (Number.isFinite(p.columns) ? p.columns : '—') + ' × ' + (Number.isFinite(p.rows) ? p.rows : '—') +
          (valid ? ' = ' + (p.columns * p.rows) + '/sheet' : '') + '</dd>' +
          '<dt>Pitch</dt><dd>' + fi(p.horizontalPitch) + ' × ' + fi(p.verticalPitch) + ' in</dd>' +
          '<dt>Margins</dt><dd>' + fi(p.topMargin) + ' top · ' + fi(p.leftMargin) + ' left</dd>' +
          '<dt>Page</dt><dd>' + fi(p.pageWidth) + ' × ' + fi(p.pageHeight) + ' in</dd>';
      } else {
        kv += '<dt>Output</dt><dd>1 label per page</dd>';
      }
      if (p.vendor) kv += '<dt>Vendor</dt><dd>' + labtoolsEscapeHtml(p.vendor) + '</dd>';
    }
    els['preset-kv'].innerHTML = kv;
  }

  function renderPresetPicker() {
    var list = labtoolsFilterLabelPresets(currentCatalog().all, state.query);
    picker.render({
      presets: list,
      selectedId: isCustomSelected() ? '' : activePresetId(),
    });
  }

  function renderTemplates() {
    var sel = els['template-select'];
    if (!state.templates.length) {
      sel.innerHTML = '<option value="">No saved templates yet</option>';
      sel.disabled = true;
      els['load-template-btn'].disabled = true;
      els['delete-template-btn'].disabled = true;
      return;
    }
    sel.disabled = false;
    sel.innerHTML = state.templates.map(function (t) {
      return '<option value="' + labtoolsEscapeHtml(t.id) + '">' + labtoolsEscapeHtml(t.name) + '</option>';
    }).join('');
    if (!state.templates.some(function (t) { return t.id === state.selectedTemplateId; })) {
      state.selectedTemplateId = state.templates[0].id;
    }
    sel.value = state.selectedTemplateId;
    els['load-template-btn'].disabled = false;
    els['delete-template-btn'].disabled = false;
  }

  function renderCanvasHeader() {
    var p = getActivePresetRaw();
    els['canvas-title'].textContent = (p && p.name) || (state.outputMode === 'thermal' ? 'Custom thermal label' : 'Custom laser sheet');
    els['canvas-dim-label'].textContent = labtoolsLabelPresetSize(p);
    var g = state.template.grid;
    els['grid-cols-val'].textContent = String(g.cols);
    els['grid-rows-val'].textContent = String(g.rows);
    els['grid-cols-dec'].disabled = g.cols <= 2;
    els['grid-cols-inc'].disabled = g.cols >= 20;
    els['grid-rows-dec'].disabled = g.rows <= 1;
    els['grid-rows-inc'].disabled = g.rows >= 10;
  }

  function renderStage() {
    var canvas = els['lg-stage-canvas'];
    var p = getActivePresetRaw();
    var g = state.template.grid;
    var w = p && p.labelWidth > 0 ? p.labelWidth : 1.28;
    var h = p && p.labelHeight > 0 ? p.labelHeight : 0.5;
    canvas.style.setProperty('--label-aspect', w + ' / ' + h);
    canvas.style.setProperty('--grid-cols', String(g.cols));
    canvas.style.setProperty('--grid-rows', String(g.rows));

    var overlaps = lgOverlapIds(state.template.fields);
    var overlapSet = {};
    overlaps.forEach(function (id) { overlapSet[id] = true; });
    var sampleRow = state.csvRows[0] || null;

    canvas.innerHTML = state.template.fields.map(function (field) {
      var left = ((field.colStart - 1) / g.cols) * 100;
      var top = ((field.rowStart - 1) / g.rows) * 100;
      var width = ((field.colEnd - field.colStart) / g.cols) * 100;
      var height = ((field.rowEnd - field.rowStart) / g.rows) * 100;
      var cls = 'lg-field lg-field--' + field.type +
        (field.id === state.selectedFieldId ? ' is-selected' : '') +
        (overlapSet[field.id] ? ' is-overlap' : '');
      var stamp = (field.colEnd - field.colStart) + '×' + (field.rowEnd - field.rowStart);
      var inner;
      if (field.type === 'barcode') {
        var previewVal = (sampleRow && lgFieldValue(field, sampleRow)) || 'SAMPLE-001';
        var imgUrl = barcodeDataUrl(field.symbology, previewVal);
        inner = imgUrl
          ? '<img src="' + imgUrl + '" alt="' + labtoolsEscapeHtml(lgFieldTypeName(field)) + ' preview" />'
          : '<span class="lg-field-name">' + labtoolsEscapeHtml(field.label) + '</span>';
      } else {
        inner = '<span class="lg-field-name">' + labtoolsEscapeHtml(field.label) + '</span>';
      }
      var aria = field.label + ' (' + lgFieldTypeName(field) + ', ' + stamp + ')';
      return '<div class="' + cls + '" data-drag-field="' + labtoolsEscapeHtml(field.id) + '" tabindex="0" role="button" aria-label="' + labtoolsEscapeHtml(aria) +
        '" style="left:' + left + '%;top:' + top + '%;width:' + width + '%;height:' + height + '%;">' +
        inner +
        '<span class="lg-field-stamp" aria-hidden="true">' + stamp + '</span>' +
        '<span class="lg-field-handle" data-resize-field="' + labtoolsEscapeHtml(field.id) + '" aria-hidden="true"></span>' +
        '</div>';
    }).join('');

    els['overlap-warning'].hidden = overlaps.length === 0;

    var exp = expandedData();
    var issues = exp.rows.length ? lgBarcodeIssues(state.template.fields, exp.rows) : [];
    var warnEl = els['barcode-warning'];
    if (issues.length) {
      var hasDanger = issues.some(function (i) { return i.severity === 'danger'; });
      warnEl.className = 'lt-alert ' + (hasDanger ? 'lt-alert-danger' : 'lt-alert-warn');
      warnEl.textContent = lgIssueSummary(issues);
      warnEl.hidden = false;
    } else {
      warnEl.hidden = true;
      warnEl.textContent = '';
    }
  }

  function renderSamples() {
    var exp = expandedData();
    var section = els['samples-section'];
    if (!exp.rows.length) {
      section.hidden = true;
      els['samples-row'].innerHTML = '';
      return;
    }
    section.hidden = false;
    var shown = Math.min(exp.rows.length, MAX_SAMPLE_PREVIEW);
    els['samples-sub'].textContent = 'Showing ' + shown + ' of ' + exp.rows.length + ' label' + (exp.rows.length === 1 ? '' : 's') +
      (state.outputMode === 'laser-sheet' ? ' · starts at cell ' + (state.startAt + 1) : '');

    var p = getActivePresetRaw();
    var w = p && p.labelWidth > 0 ? p.labelWidth : 1.28;
    var h = p && p.labelHeight > 0 ? p.labelHeight : 0.5;
    var aspect = w + ' / ' + h;
    var g = state.template.grid;

    var cards = [];
    for (var i = 0; i < shown; i++) {
      var row = exp.rows[i];
      var zones = state.template.fields.map(function (field) {
        var left = ((field.colStart - 1) / g.cols) * 100;
        var top = ((field.rowStart - 1) / g.rows) * 100;
        var width = ((field.colEnd - field.colStart) / g.cols) * 100;
        var height = ((field.rowEnd - field.rowStart) / g.rows) * 100;
        var style = 'left:' + left + '%;top:' + top + '%;width:' + width + '%;height:' + height + '%;';
        if (field.type === 'barcode') {
          var val = lgFieldValue(field, row);
          var url = val ? barcodeDataUrl(field.symbology, val) : '';
          return '<div class="lg-sample-zone" style="' + style + '">' +
            (url ? '<img src="' + url + '" alt="" />' : '<span class="lg-sample-text">!</span>') +
            '</div>';
        }
        var txt = labtoolsEscapeHtml(lgFieldValue(field, row));
        var tCls = 'lg-sample-text' +
          (field.type === 'staticText' ? ' is-bold' : '') +
          (field.align === 'center' ? ' is-center' : field.align === 'right' ? ' is-right' : '');
        return '<div class="lg-sample-zone" style="' + style + '"><span class="' + tCls + '">' + txt + '</span></div>';
      }).join('');
      cards.push('<div class="lg-sample" style="--label-aspect:' + aspect + ';">' + zones + '<span class="lg-sample-counter">' + (i + 1) + '</span></div>');
    }
    els['samples-row'].innerHTML = cards.join('');
  }

  function renderFieldList() {
    var fields = state.template.fields;
    els['field-count-badge'].textContent = String(fields.length);
    var list = els['field-list'];
    if (!fields.length) {
      list.innerHTML = '<li class="lg-empty-fields">No fields yet — add a field above.</li>';
      return;
    }
    list.innerHTML = fields.map(function (f) {
      var dotCls = 'lg-field-dot' + (f.type === 'barcode' ? ' lg-field-dot--barcode' : f.type === 'staticText' ? ' lg-field-dot--staticText' : '');
      var sub;
      if (f.type === 'barcode') {
        sub = lgFieldTypeName(f) + ' · ' + (state.csvHeaders[f.sourceColumn] || 'col ' + (f.sourceColumn + 1));
      } else if (f.type === 'csvText') {
        sub = 'csv · ' + (state.csvHeaders[f.sourceColumn] || 'col ' + (f.sourceColumn + 1));
      } else {
        sub = 'static · “' + f.staticText + '”';
      }
      var size = (f.colEnd - f.colStart) + '×' + (f.rowEnd - f.rowStart);
      var selected = f.id === state.selectedFieldId;
      return '<li class="lg-field-item">' +
        '<button type="button" class="lg-field-pick" data-select-field="' + labtoolsEscapeHtml(f.id) + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
          '<span class="' + dotCls + '" aria-hidden="true"></span>' +
          '<span class="lg-field-text"><b>' + labtoolsEscapeHtml(f.label) + '</b><span>' + labtoolsEscapeHtml(sub) + '</span></span>' +
          '<span class="lg-field-size">' + size + '</span>' +
        '</button>' +
        '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon" data-remove-field="' + labtoolsEscapeHtml(f.id) + '" aria-label="Remove ' + labtoolsEscapeHtml(f.label) + '">×</button>' +
      '</li>';
    }).join('');
  }

  function renderPropsPanel() {
    var field = findField(state.selectedFieldId);
    els['props-panel'].hidden = !field;
    if (!field) return;

    if (document.activeElement !== els['field-label-input']) els['field-label-input'].value = field.label;
    var isBarcode = field.type === 'barcode';
    var isStatic = field.type === 'staticText';
    els['symbology-row'].hidden = !isBarcode;
    if (isBarcode) els['field-symbology-select'].value = field.symbology || 'datamatrix';

    els['source-column-row'].hidden = isStatic;
    els['static-text-row'].hidden = !isStatic;
    els['text-style-row'].hidden = isBarcode;

    if (isStatic) {
      if (document.activeElement !== els['field-static-input']) els['field-static-input'].value = field.staticText || '';
    } else {
      els['source-column-label'].textContent = isBarcode ? 'Encodes column' : 'CSV column';
      var sel = els['field-source-select'];
      var opts = state.csvHeaders.length
        ? state.csvHeaders.map(function (h, i) { return '<option value="' + i + '">' + labtoolsEscapeHtml(h) + '</option>'; }).join('')
        : '<option value="0">Column 1 (no data loaded)</option>';
      if (sel._lgHtml !== opts) { sel.innerHTML = opts; sel._lgHtml = opts; }
      sel.value = String(field.sourceColumn);
    }

    els['field-align-select'].value = field.align || 'left';
    if (document.activeElement !== els['field-font-scale']) els['field-font-scale'].value = String(field.fontScale || 1);
    renderPropsGeom();
  }

  function renderPropsGeom() {
    var field = findField(state.selectedFieldId);
    if (!field) return;
    els['props-geom'].textContent = 'Col ' + field.colStart + '–' + (field.colEnd - 1) +
      ' · Row ' + field.rowStart + '–' + (field.rowEnd - 1) +
      ' (' + (field.colEnd - field.colStart) + '×' + (field.rowEnd - field.rowStart) + ')';
  }

  function renderPlacement() {
    var isLaser = state.outputMode === 'laser-sheet';
    els['placement-section'].hidden = !isLaser;
    if (!isLaser) return;

    var p = getValidActivePreset();
    var plan = currentPlan();
    var summary = els['placement-summary'];
    if (!p || !plan) {
      els['placement-grid-badge'].textContent = '';
      summary.textContent = 'Fix the custom sheet geometry to preview placement.';
      summary.classList.add('is-muted');
      els['sheet-preview'].innerHTML = '';
      els['start-cell'].disabled = true;
      var disabledFld = els['start-cell'].closest('.lt-field');
      if (disabledFld) disabledFld.classList.remove('is-invalid');
      if (els['start-cell-msg']) els['start-cell-msg'].textContent = '';
      els['clear-used-btn'].disabled = true;
      els['alignment-btn'].disabled = true;
      els['memory-note'].hidden = true;
      return;
    }

    els['placement-grid-badge'].textContent = p.columns + ' × ' + p.rows;
    summary.textContent = labtoolsPlacementSummary(plan);
    summary.classList.toggle('is-muted', !plan.labelCount);

    labtoolsRenderSheetPreview(els['sheet-preview'], {
      preset: p,
      plan: plan,
      compact: true,
      maxSheets: 6,
      onCellClick: onSheetCellClick,
    });

    els['start-cell'].disabled = false;
    if (document.activeElement !== els['start-cell']) {
      els['start-cell'].value = String(state.startAt + 1);
      var fld = els['start-cell'].closest('.lt-field');
      if (fld) fld.classList.remove('is-invalid');
      if (els['start-cell-msg']) els['start-cell-msg'].textContent = '';
    }
    els['clear-used-btn'].disabled = !state.used.length && !state.startAt;
    els['alignment-btn'].disabled = !state.hasPdfLib;
    els['memory-note'].hidden = !state.memoryNote;
    els['memory-note'].textContent = state.memoryNote;
  }

  function renderBottomBar() {
    var exp = expandedData();
    var n = exp.rows.length;
    var isLaser = state.outputMode === 'laser-sheet';
    var plan = currentPlan();
    var sheets = isLaser ? (plan && n ? plan.sheetCount : 0) : n;

    els['bottom-info'].innerHTML =
      '<div class="lg-stat"><b>' + n + '</b><span>label' + (n === 1 ? '' : 's') + ' to print</span></div>' +
      '<div class="lg-stat"><b>' + sheets + '</b><span>' + (isLaser ? 'laser sheet' : 'thermal page') + (sheets === 1 ? '' : 's') + '</span></div>';

    var ready = canGeneratePdf();
    els['preview-btn'].disabled = !ready;
    els['generate-btn'].disabled = !ready;
    els['generate-btn'].textContent = state.output.generating ? 'Generating…' : 'Generate PDF';
  }

  // ─── Test Hooks ───────────────────────────────────────────────────────────

  function registerTestHooks() {
    labtoolsRegisterTestHooks(TOOL, {
      apply: function (data, type, item) {
        applyFromWorkbench(data, type, item);
      },
      state: function () {
        var p = getActivePresetRaw();
        var exp = expandedData();
        var plan = currentPlan();
        var issues = exp.rows.length ? lgBarcodeIssues(state.template.fields, exp.rows) : [];
        return {
          outputMode: state.outputMode,
          presetId: activePresetId(),
          presetName: p ? p.name : '',
          rowCount: state.csvRows.length,
          expandedCount: exp.rows.length,
          headers: state.csvHeaders.slice(),
          fieldCount: state.template.fields.length,
          fields: state.template.fields.map(function (f) {
            return {
              id: f.id, type: f.type, symbology: f.symbology || null, label: f.label,
              sourceColumn: f.sourceColumn, staticText: f.staticText,
              colStart: f.colStart, rowStart: f.rowStart, colEnd: f.colEnd, rowEnd: f.rowEnd,
            };
          }),
          grid: { cols: state.template.grid.cols, rows: state.template.grid.rows },
          copies: state.copies,
          copiesColumn: state.copiesColumn,
          drawBorder: state.drawBorder,
          startAt: state.startAt,
          used: state.used.slice(),
          labelCells: plan ? plan.labelCells.slice() : [],
          sheetCount: state.outputMode === 'thermal' ? exp.rows.length : (plan ? plan.sheetCount : 0),
          placementSummary: plan ? labtoolsPlacementSummary(plan) : '',
          templates: state.templates.map(function (t) { return { id: t.id, name: t.name }; }),
          overlapCount: lgOverlapIds(state.template.fields).length,
          barcodeIssueCount: issues.length,
          canGenerate: canGeneratePdf(),
        };
      },
      generatePdfBytes: function () {
        return generatePdfBytes();
      },
      alignmentPdf: function () {
        var p = getValidActivePreset();
        return p ? labtoolsAlignmentTestPdf(p) : Promise.resolve(null);
      },
    });
  }
}());

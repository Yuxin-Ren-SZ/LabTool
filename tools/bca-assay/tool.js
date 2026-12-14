(function () {
  'use strict';

  var C = window.BcaCore;
  if (!C) {
    console.error('BCA Assay: BcaCore failed to load.');
    return;
  }

  // Literal type declaration (scanned by tests/unit/types.test.mjs).
  labtoolsRegisterToolTypes('bca-assay', ['conc-data'], ['plate-layout']);

  // ── Constants ──────────────────────────────────────────────────────────────

  var PLATE_STORAGE_KEY = 'bca-plate-state';
  var MANUAL_STORAGE_KEY = 'bca-manual-state';
  var EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
  var MAX_REPS = 6;

  var MODE_DESCS = {
    raw: 'Plate-format .txt export from SoftMax Pro / SpectraMax (OD 562 nm).',
    grid: 'Paste an 8 × 12 block of OD values from Excel, CSV or TSV.',
    manual: 'Type or paste standard and sample ODs directly (skips the plate layout step).',
  };

  var FLAG_BADGE = {
    extrap: { cls: 'lt-badge-yellow', text: 'Extrapolated' },
    'below-det': { cls: 'lt-badge-red', text: 'Below detection' },
    'above-curve': { cls: 'lt-badge-red', text: 'Above curve' },
  };

  var SVG_NS = 'http://www.w3.org/2000/svg';

  // ── State ──────────────────────────────────────────────────────────────────

  var rowIdSeq = 0;
  function nextRowId() {
    rowIdSeq += 1;
    return 'r' + rowIdSeq;
  }

  function blankOds(n) {
    var arr = [];
    for (var i = 0; i < n; i++) arr.push('');
    return arr;
  }

  function makeDefaultStdRows(presetKey, reps) {
    var preset = C.PRESETS[presetKey] || C.PRESETS.pierce;
    var concs = preset.concs.length ? preset.concs : [1000, 500, 250, 125, 0];
    return concs.map(function (c) {
      return { id: nextRowId(), conc: String(c), ods: blankOds(reps), excl: false };
    });
  }

  function makeDefaultSmpRows(reps) {
    return [1, 2, 3].map(function (n) {
      return { id: nextRowId(), name: 'Sample ' + n, ods: blankOds(reps), df: '1' };
    });
  }

  var currentMode = 'raw';           // 'raw' | 'grid' | 'manual'
  var fitModel = 'linear';           // 'linear' | 'quadratic'
  var concUnit = 'µg/mL';            // 'µg/mL' | 'mg/mL' | 'µg/µL'
  var qcCvThr = 15;

  // Manual-mode state (default: Pierce 9-point standards + 3 samples)
  var currentPreset = 'pierce';
  var manualStdUnit = 'µg/mL';       // 'µg/mL' | 'µg/well' (preserved on Custom / manual edits)
  var numReps = 1;
  var wellVolUL = 200;
  var stdRows = makeDefaultStdRows('pierce', 1);
  var smpRows = makeDefaultSmpRows(1);

  // Plate-mode state
  var plateFormat = labtoolsPlateFormat('96');
  var plateMatrix = null;            // 8×12 number[][] | null
  var plateAssigns = {};             // wellId → { type:'std', conc } | { type:'smp', name, df }
  var plateExcl = new Set();         // String(conc) for excluded plate standard groups
  var plateTplId = 'basic';          // 'basic' | 'pierce'
  var plateWellVolUL = 200;
  var plateSourceLabel = '';
  var tplStepIdx = 0;
  var plateBuilt = false;
  var plateOutlierWells = new Set();

  // Analysis output
  var lastAnalyze = null;            // raw BcaCore.analyze output
  var lastResult = null;             // non-null only when status === 'ok'
  var activeSampleMeta = [];         // tracks source row/wells per sampleResult for inline rename
  var restoreNoticeHandle = null;
  var restoring = false;

  // ── DOM references ─────────────────────────────────────────────────────────

  var el = {
    restoreSlot: document.getElementById('bca-restore-slot'),
    resetBtn: document.getElementById('bca-reset-btn'),
    stepsNav: document.getElementById('bca-steps'),

    // Data step
    modeDesc: document.getElementById('bca-mode-desc'),
    modeSeg: document.getElementById('bca-mode'),
    importWrap: document.getElementById('bca-import'),
    plateError: document.getElementById('plate-error'),
    loadedBar: document.getElementById('bca-loaded'),
    loadedText: document.getElementById('paste-summary-text'),
    changeDataBtn: document.getElementById('bca-change-btn'),
    toLayoutBtn: document.getElementById('bca-to-layout-btn'),
    importForm: document.getElementById('bca-import-form'),
    dropzone: document.getElementById('bca-dropzone'),
    filePicker: document.getElementById('file-picker'),
    pasteDetails: document.getElementById('bca-paste-details'),
    pasteSummary: document.getElementById('bca-paste-summary'),
    pasteLabel: document.getElementById('bca-paste-label'),
    plateTextarea: document.getElementById('plate-textarea'),
    pasteHelp: document.getElementById('bca-paste-help'),
    parseBtn: document.getElementById('bca-parse-btn'),

    // Manual entry
    manualWrap: document.getElementById('bca-manual'),
    presetSeg: document.getElementById('bca-preset'),
    repsInput: document.getElementById('bca-reps'),
    wellVolField: document.getElementById('bca-wellvol-field'),
    wellVolInput: document.getElementById('wellVolInput'),
    stdThead: document.getElementById('std-thead'),
    stdTbody: document.getElementById('std-tbody'),
    addStdBtn: document.getElementById('bca-add-std'),
    smpThead: document.getElementById('smp-thead'),
    smpTbody: document.getElementById('smp-tbody'),
    addSmpBtn: document.getElementById('bca-add-smp'),
    livebarData: document.getElementById('bca-livebar-data'),
    calcStatus: document.getElementById('calc-status'),

    // Layout step
    layoutEmpty: document.getElementById('bca-layout-empty'),
    plateGridSection: document.getElementById('plate-grid-section'),
    plateSelCount: document.getElementById('plate-sel-count'),
    selAllBtn: document.getElementById('bca-sel-all'),
    selClearBtn: document.getElementById('bca-sel-clear'),
    unassignBtn: document.getElementById('bca-unassign'),
    plateGrid: document.getElementById('plate-grid'),
    odMin: document.getElementById('bca-od-min'),
    odMax: document.getElementById('bca-od-max'),
    multiCheck: document.getElementById('bca-multi'),
    tplResetBtn: document.getElementById('bca-tpl-reset'),
    tplSeg: document.getElementById('bca-tpl'),
    tplNav: document.getElementById('tpl-plate-nav'),
    tplNavStep: document.getElementById('tpl-plate-nav-step'),
    tplStepActions: document.getElementById('bca-step-actions'),
    tplNavBtn: document.getElementById('tpl-plate-nav-btn'),
    tplSkipBtn: document.getElementById('bca-step-skip'),
    tplList: document.getElementById('tpl-list'),
    stdConcLabel: document.getElementById('std-conc-label'),
    assignStdConc: document.getElementById('assign-std-conc'),
    assignStdMsg: document.getElementById('assign-std-msg'),
    assignStdBtn: document.getElementById('bca-assign-std'),
    plateWellVolField: document.getElementById('bca-plate-wellvol-field'),
    plateWellVolInput: document.getElementById('bca-plate-wellvol'),
    assignSmpName: document.getElementById('assign-smp-name'),
    assignSmpMsg: document.getElementById('assign-smp-msg'),
    assignSmpDf: document.getElementById('assign-smp-df'),
    assignSmpBtn: document.getElementById('bca-assign-smp'),
    sumStdGroups: document.getElementById('sum-std-groups'),
    sumStdWells: document.getElementById('sum-std-wells'),
    sumSmpGroups: document.getElementById('sum-smp-groups'),
    sumSmpWells: document.getElementById('sum-smp-wells'),
    sumUnassigned: document.getElementById('sum-unassigned'),
    layoutStatus: document.getElementById('bca-layout-status'),
    layoutResultsBtn: document.getElementById('bca-layout-results-btn'),

    // Results step
    resultsEmpty: document.getElementById('results-empty'),
    resultsEmptyText: document.getElementById('results-empty-text'),
    resultsContent: document.getElementById('results-content'),
    resultsStatus: document.getElementById('bca-results-status'),
    fitSeg: document.getElementById('bca-fit'),
    qcCvInput: document.getElementById('qcCvInput'),
    qcGrid: document.getElementById('bca-qc'),
    exportSvgBtn: document.getElementById('bca-export-svg'),
    exportPngBtn: document.getElementById('bca-export-png'),
    chartWrap: document.getElementById('chart-wrap'),
    chartSvg: document.getElementById('bca-chart'),
    chartNote: document.getElementById('bca-chart-note'),
    stdPtsConcHdr: document.getElementById('std-pts-conc-hdr'),
    stdPointsTbody: document.getElementById('std-points-tbody'),
    concUnitSeg: document.getElementById('concUnitSeg'),
    resConcHeader: document.getElementById('res-conc-header'),
    resultsTbody: document.getElementById('results-tbody'),
    exportCsvBtn: document.getElementById('bca-export-csv'),
    copyBtn: document.getElementById('bca-copy'),
    printBtn: document.getElementById('bca-print-btn'),
    loadTargetMass: document.getElementById('loadTargetMass'),
    loadTargetVol: document.getElementById('loadTargetVol'),
    loadWarn: document.getElementById('bca-load-warn'),
    loadingResults: document.getElementById('loading-results'),
    printSheet: document.getElementById('bca-print-sheet'),
  };

  // ── Shared UI widgets ──────────────────────────────────────────────────────

  var steps = labtoolsTabs(el.stepsNav, {
    initial: 'data',
    onChange: function (id) {
      if (id === 'layout') {
        renderLayoutView();
      } else if (id === 'results') {
        renderResults();
      }
    },
  });

  var modeSeg = labtoolsSegmented(el.modeSeg, {
    value: currentMode,
    onChange: function (val) { switchMode(val); },
  });

  var presetSeg = labtoolsSegmented(el.presetSeg, {
    value: currentPreset,
    onChange: function (val) { applyPreset(val); },
  });

  var tplSeg = labtoolsSegmented(el.tplSeg, {
    value: plateTplId,
    onChange: function (val) { selectPlateTemplate(val); },
  });

  var fitSeg = labtoolsSegmented(el.fitSeg, {
    value: fitModel,
    onChange: function (val) {
      var next = val === 'quadratic' ? 'quadratic' : 'linear';
      if (next === 'quadratic' && lastResult && lastResult.pts.length < 3) {
        fitSeg.set('linear', { silent: true });
        labtoolsToast('Quadratic fit requires at least 3 included standards', { tone: 'warn' });
        return;
      }
      fitModel = next;
      runAnalysis();
      renderResults();
      scheduleSave();
    },
  });

  var concUnitSeg = labtoolsSegmented(el.concUnitSeg, {
    value: concUnit,
    onChange: function (val) {
      concUnit = C.displayUnit(val);
      updateManualComputedCells();
      renderResults();
      scheduleSave();
    },
  });

  var dropzone = labtoolsDropzone(el.dropzone, {
    input: el.filePicker,
    accept: '.txt,.tsv,.csv,text/plain',
    onFiles: handleImportedFiles,
  });

  labtoolsNumberSteppers(el.manualWrap);

  var plateSelection = labtoolsWellSelection({
    format: '96',
    onChange: function () { updateSelectionUI(); },
  });

  var plateBinder = labtoolsBindPlateSelection(el.plateGrid, {
    selection: plateSelection,
    wellLabel: wellAccessibleLabel,
    onActivate: function (wellId) {
      if (!plateSelection.has(wellId)) plateSelection.set([wellId]);
      el.assignSmpName.focus();
    },
    dragMode: 'rect',
    touchDrag: 'longpress',
    touchTapMode: 'replace',
  });

  // ── Small helpers ──────────────────────────────────────────────────────────

  function esc(v) {
    return labtoolsEscapeHtml(v);
  }

  function activeTemplate() {
    for (var i = 0; i < C.PLATE_TEMPLATES.length; i++) {
      if (C.PLATE_TEMPLATES[i].id === plateTplId) return C.PLATE_TEMPLATES[i];
    }
    return C.PLATE_TEMPLATES[0];
  }

  function activeNativeUnit() {
    if (currentMode === 'manual') {
      return manualStdUnit;
    }
    return activeTemplate().unit;
  }

  function activeWellVolumeML() {
    var ul = currentMode === 'manual' ? wellVolUL : plateWellVolUL;
    return ul > 0 ? ul / 1000 : 0.2;
  }

  function isBasicCurve() {
    return activeNativeUnit() === 'µg/well';
  }

  function formatConcNative(val, unit) {
    if (val === null || val === undefined || !isFinite(val)) return '—';
    return String(val) + (unit === 'µg/well' ? ' µg/w' : '');
  }

  function cvBadgeHtml(cv) {
    if (cv == null || !isFinite(cv)) return '—';
    var tone = C.cvTone(cv, qcCvThr);
    var txt = cv.toFixed(1) + '%';
    if (tone === 'bad') return '<span class="lt-badge lt-badge-red">' + txt + '</span>';
    if (tone === 'warn') return '<span class="lt-badge lt-badge-yellow">' + txt + '</span>';
    return txt;
  }

  function setFieldError(inputEl, msgEl, message) {
    var field = inputEl ? inputEl.closest('.lt-field') : null;
    if (field) field.classList.toggle('is-invalid', !!message);
    if (inputEl) {
      if (message) inputEl.setAttribute('aria-invalid', 'true');
      else inputEl.removeAttribute('aria-invalid');
    }
    if (msgEl) msgEl.textContent = message || '';
  }

  function hasManualUserData() {
    for (var i = 0; i < stdRows.length; i++) {
      if (C.replicateValues(stdRows[i]).length > 0) return true;
    }
    for (var j = 0; j < smpRows.length; j++) {
      if (C.replicateValues(smpRows[j]).length > 0) return true;
    }
    return false;
  }

  function hasAnyData() {
    return !!plateMatrix || Object.keys(plateAssigns).length > 0 || hasManualUserData();
  }

  // ── Persistence (bca-plate-state & bca-manual-state, 7-day expiry) ────────

  function writePlateStateNow() {
    if (restoring) return;
    if (!plateMatrix && !Object.keys(plateAssigns).length) {
      labtoolsStore.remove(PLATE_STORAGE_KEY);
      return;
    }
    labtoolsStore.set(PLATE_STORAGE_KEY, {
      v: 2,
      savedAt: Date.now(),
      mode: currentMode === 'grid' ? 'grid' : 'raw',
      plateMatrix: plateMatrix,
      plateAssigns: plateAssigns,
      plateExcl: Array.from(plateExcl),
      plateTplId: plateTplId,
      plateWellVolUL: plateWellVolUL,
      plateSourceLabel: plateSourceLabel,
      fitModel: fitModel,
      concUnit: concUnit,
      qcCvThr: qcCvThr,
      loadMass: el.loadTargetMass.value,
      loadVol: el.loadTargetVol.value,
    });
  }

  function writeManualStateNow() {
    if (restoring) return;
    if (!hasManualUserData()) {
      labtoolsStore.remove(MANUAL_STORAGE_KEY);
      return;
    }
    labtoolsStore.set(MANUAL_STORAGE_KEY, {
      v: 2,
      savedAt: Date.now(),
      currentPreset: currentPreset,
      manualStdUnit: manualStdUnit,
      numReps: numReps,
      wellVolUL: wellVolUL,
      stdRows: stdRows.map(function (r) {
        return { conc: r.conc, ods: r.ods.slice(0, numReps), excl: !!r.excl };
      }),
      smpRows: smpRows.map(function (r) {
        return { name: r.name, ods: r.ods.slice(0, numReps), df: r.df };
      }),
      fitModel: fitModel,
      concUnit: concUnit,
      qcCvThr: qcCvThr,
      loadMass: el.loadTargetMass.value,
      loadVol: el.loadTargetVol.value,
    });
  }

  function saveActiveStateNow() {
    if (currentMode === 'manual') writeManualStateNow();
    else writePlateStateNow();
  }

  var scheduleSave = labtoolsDebounce(saveActiveStateNow, 350);

  function readFreshState(key) {
    var raw = labtoolsStore.get(key, null);
    if (!raw || typeof raw !== 'object') return null;
    var ts = Number(raw.savedAt || raw.timestamp || raw.ts || 0);
    if (ts > 0 && Date.now() - ts > EXPIRY_MS) {
      labtoolsStore.remove(key);
      return null;
    }
    return { data: raw, savedAt: ts || null };
  }

  function extractOdsFromRow(row, reps) {
    var out = [];
    if (Array.isArray(row && row.ods)) {
      for (var i = 0; i < reps; i++) {
        var v = row.ods[i];
        out.push(v === null || v === undefined || (typeof v === 'number' && isNaN(v)) ? '' : String(v));
      }
      return out;
    }
    for (var k = 1; k <= reps; k++) {
      var lv = row ? row['od' + k] : undefined;
      out.push(lv === null || lv === undefined || (typeof lv === 'number' && isNaN(lv)) ? '' : String(lv));
    }
    return out;
  }

  function inferRepsFromRows(stdList, smpList) {
    var max = 1;
    var check = function (list) {
      (list || []).forEach(function (r) {
        if (!r) return;
        if (Array.isArray(r.ods)) {
          max = Math.max(max, r.ods.length);
        } else {
          for (var k = MAX_REPS; k >= 2; k--) {
            var v = r['od' + k];
            if (v !== undefined && v !== null && v !== '') {
              max = Math.max(max, k);
              break;
            }
          }
        }
      });
    };
    check(stdList);
    check(smpList);
    return labtoolsClamp(max, 1, MAX_REPS);
  }

  function restoreSavedStates() {
    var savedPlate = readFreshState(PLATE_STORAGE_KEY);
    var savedManual = readFreshState(MANUAL_STORAGE_KEY);
    var hasPlate = !!(savedPlate && savedPlate.data &&
      (Array.isArray(savedPlate.data.plateMatrix) ||
       (savedPlate.data.plateAssigns && Object.keys(savedPlate.data.plateAssigns).length > 0)));
    var hasManual = !!(savedManual && savedManual.data &&
      Array.isArray(savedManual.data.stdRows) && savedManual.data.stdRows.length > 0);

    if (!hasPlate && !hasManual) return false;

    restoring = true;
    try {
      if (hasManual) {
        var md = savedManual.data;
        currentPreset = md.currentPreset && C.PRESETS[md.currentPreset] ? md.currentPreset : 'pierce';
        if (md.manualStdUnit === 'µg/well' || md.manualStdUnit === 'µg/mL') {
          manualStdUnit = md.manualStdUnit;
        } else {
          manualStdUnit = (C.PRESETS[currentPreset] && C.PRESETS[currentPreset].unit) || 'µg/mL';
        }
        numReps = labtoolsClamp(Number(md.numReps) || inferRepsFromRows(md.stdRows, md.smpRows), 1, MAX_REPS);
        wellVolUL = Number(md.wellVolUL) > 0 ? Number(md.wellVolUL) : 200;
        stdRows = md.stdRows.map(function (r) {
          return {
            id: nextRowId(),
            conc: r && r.conc != null ? String(r.conc) : '',
            ods: extractOdsFromRow(r, numReps),
            excl: !!(r && r.excl),
          };
        });
        if (Array.isArray(md.smpRows) && md.smpRows.length) {
          smpRows = md.smpRows.map(function (r) {
            return {
              id: nextRowId(),
              name: r && r.name != null ? String(r.name) : '',
              ods: extractOdsFromRow(r, numReps),
              df: r && r.df != null ? String(r.df) : '1',
            };
          });
        }
      }

      if (hasPlate) {
        var pd = savedPlate.data;
        if (Array.isArray(pd.plateMatrix) && pd.plateMatrix.length === C.PLATE_ROWS) {
          plateMatrix = pd.plateMatrix;
        }
        if (pd.plateAssigns && typeof pd.plateAssigns === 'object') {
          plateAssigns = Object.assign({}, pd.plateAssigns);
        }
        plateExcl = new Set(Array.isArray(pd.plateExcl) ? pd.plateExcl.map(String) : []);
        if (pd.plateTplId === 'pierce' || pd.plateTplId === 'basic') plateTplId = pd.plateTplId;
        if (Number(pd.plateWellVolUL) > 0) plateWellVolUL = Number(pd.plateWellVolUL);
        plateSourceLabel = pd.plateSourceLabel || 'Restored plate';
      }

      var pickManual = hasManual && (!hasPlate || (savedManual.savedAt || 0) >= (savedPlate.savedAt || 0));
      var primary = pickManual ? savedManual.data : savedPlate.data;
      var latestSavedAt = pickManual ? savedManual.savedAt : savedPlate.savedAt;

      if (primary.fitModel === 'quadratic' || primary.fitModel === 'linear') fitModel = primary.fitModel;
      if (primary.concUnit) concUnit = C.displayUnit(primary.concUnit);
      if (Number(primary.qcCvThr) > 0) qcCvThr = Number(primary.qcCvThr);
      if (primary.loadMass != null && primary.loadMass !== '') el.loadTargetMass.value = String(primary.loadMass);
      if (primary.loadVol != null && primary.loadVol !== '') el.loadTargetVol.value = String(primary.loadVol);

      el.qcCvInput.value = String(qcCvThr);
      el.wellVolInput.value = String(wellVolUL);
      el.plateWellVolInput.value = String(plateWellVolUL);
      el.repsInput.value = String(numReps);
      fitSeg.set(fitModel, { silent: true });
      concUnitSeg.set(concUnit, { silent: true });
      presetSeg.set(currentPreset, { silent: true });
      tplSeg.set(plateTplId, { silent: true });

      if (pickManual) {
        switchMode('manual');
      } else {
        switchMode(primary.mode === 'grid' ? 'grid' : 'raw');
        if (plateMatrix) {
          updateLoadedBar();
          buildPlateGridIfNeeded();
          syncTplStepToNextUnassigned();
          renderLayoutView();
        }
      }

      restoreNoticeHandle = labtoolsRestoreNotice(el.restoreSlot, {
        savedAt: latestSavedAt,
        onStartFresh: function () { resetAll(true); },
      });
    } finally {
      restoring = false;
    }
    return true;
  }

  // ── Mode switching (test contract: window.switchMode) ─────────────────────

  function updateImportUIForMode() {
    el.modeDesc.textContent = MODE_DESCS[currentMode] || MODE_DESCS.raw;
    var isManual = currentMode === 'manual';
    el.importWrap.hidden = isManual;
    el.manualWrap.hidden = !isManual;
    el.livebarData.hidden = !isManual;

    if (!isManual) {
      var isGrid = currentMode === 'grid';
      el.dropzone.hidden = isGrid;
      el.pasteDetails.open = isGrid;
      el.pasteSummary.textContent = isGrid ? 'Paste 8 × 12 OD grid' : 'Paste the file contents instead';
      el.pasteLabel.textContent = isGrid ? 'OD 562 nm grid (8 rows × 12 columns)' : 'Plate reader text';
      el.plateTextarea.placeholder = isGrid
        ? '1.660\t1.253\t0.864\t… (12 columns × 8 rows)'
        : '##BLOCKS= 1\nPlate:\t…';
      el.pasteHelp.textContent = isGrid
        ? 'Tab- or comma-separated numbers; header rows and extra columns are ignored.'
        : 'The 8 × 12 block after the “Temperature” line is read; other lines are ignored.';
      el.plateError.hidden = true;
      updateLoadedBar();
    }
  }

  function updateLoadedBar() {
    if (plateMatrix && currentMode !== 'manual') {
      var range = C.matrixRange(plateMatrix);
      el.loadedText.textContent = (plateSourceLabel || 'Plate loaded') +
        ' · 8 × 12 plate · OD ' + range.min.toFixed(3) + '–' + range.max.toFixed(3);
      el.loadedBar.hidden = false;
      el.importForm.hidden = true;
    } else {
      el.loadedBar.hidden = true;
      el.importForm.hidden = false;
    }
  }

  function switchMode(mode) {
    if (mode !== 'raw' && mode !== 'grid' && mode !== 'manual') return;
    currentMode = mode;
    modeSeg.set(mode, { silent: true });
    updateImportUIForMode();

    if (mode === 'manual') {
      steps.setDisabled('layout', true);
      if (steps.current() === 'layout') steps.select('data');
      el.wellVolField.hidden = manualStdUnit !== 'µg/well';
      renderManualTables();
    } else {
      steps.setDisabled('layout', !plateMatrix);
      if (plateMatrix) {
        buildPlateGridIfNeeded();
        renderLayoutView();
      }
    }

    runAnalysis();
    updateStepStates();
    if (steps.current() === 'results') renderResults();
  }

  // ── Plate import & parsing (test contract: window.parsePlate) ─────────────

  function showPlateError(message) {
    el.plateError.textContent = message;
    el.plateError.hidden = false;
  }

  function clearPlateError() {
    el.plateError.textContent = '';
    el.plateError.hidden = true;
  }

  function parsePlate(textOverride, sourceLabel) {
    clearPlateError();
    var text = textOverride !== undefined ? String(textOverride) : el.plateTextarea.value;
    var matrix;
    try {
      matrix = C.parsePlateText(text, currentMode);
    } catch (err) {
      showPlateError(err && err.message ? err.message : 'Could not parse plate data.');
      return false;
    }
    plateMatrix = matrix;
    plateSourceLabel = sourceLabel || (currentMode === 'raw' ? 'SoftMax Pro export' : 'Pasted 8 × 12 grid');
    updateLoadedBar();
    buildPlateGridIfNeeded();
    syncTplStepToNextUnassigned();
    renderLayoutView();
    runAnalysis();
    updateStepStates();
    scheduleSave();
    return true;
  }

  function handleImportedFiles(files) {
    var file = files && files[0];
    if (!file) return;
    clearPlateError();
    labtoolsReadFileAsArrayBuffer(file).then(function (buf) {
      var text = labtoolsDecodeText(buf);
      el.plateTextarea.value = text;
      if (parsePlate(text, file.name)) {
        dropzone.setLoaded(file.name);
        steps.select('layout');
      } else {
        dropzone.reset();
      }
    }).catch(function (err) {
      showPlateError('Could not read file: ' + (err && err.message ? err.message : err));
      dropzone.reset();
    });
  }

  // ── Analysis pipeline ─────────────────────────────────────────────────────

  function runAnalysis() {
    var stdInput;
    var smpInput;
    activeSampleMeta = [];
    plateOutlierWells = new Set();

    if (currentMode === 'manual') {
      stdInput = stdRows.map(function (r) {
        return { key: r.id, conc: r.conc, ods: r.ods.slice(0, numReps), excl: !!r.excl };
      });
      smpInput = smpRows.map(function (r, idx) {
        return { name: r.name, ods: r.ods.slice(0, numReps), df: r.df, _srcIdx: idx };
      });
    } else if (plateMatrix) {
      var grouped = C.groupPlate(plateMatrix, plateAssigns);
      stdInput = grouped.standards.map(function (g) {
        var key = String(g.conc);
        return { key: key, conc: g.conc, ods: g.ods, wells: g.wells, excl: plateExcl.has(key) };
      });
      smpInput = grouped.samples.map(function (g) {
        return { name: g.name, ods: g.ods, df: g.df, wells: g.wells };
      });
      // Flag replicate outlier wells on the plate (n ≥ 3 and group CV > qcCvThr)
      var markOutlierGroup = function (g) {
        var cv = C.cvPct(g);
        if (cv != null && cv > qcCvThr && g.wells && g.wells.length >= 3) {
          var oi = C.outlierIndex(g);
          if (oi != null && g.wells[oi]) plateOutlierWells.add(g.wells[oi]);
        }
      };
      grouped.standards.forEach(markOutlierGroup);
      grouped.samples.forEach(markOutlierGroup);
    } else {
      stdInput = [];
      smpInput = [];
    }

    var res = C.analyze({
      standards: stdInput,
      samples: smpInput,
      fitModel: fitModel,
      unit: activeNativeUnit(),
      wellVolume: activeWellVolumeML(),
    });

    if (fitModel === 'quadratic' && res && res.status === 'insufficient' && res.n >= 2) {
      fitModel = 'linear';
      fitSeg.set('linear', { silent: true });
      if (!restoring) {
        labtoolsToast('Fewer than 3 standards — switched to linear fit', { tone: 'warn' });
      }
      res = C.analyze({
        standards: stdInput,
        samples: smpInput,
        fitModel: fitModel,
        unit: activeNativeUnit(),
        wellVolume: activeWellVolumeML(),
      });
    }

    lastAnalyze = res;
    lastResult = res && res.status === 'ok' ? res : null;

    if (lastResult) {
      if (currentMode === 'manual') {
        // Match sampleResults back to manual rows in order (skipping unnamed empty rows)
        var kept = smpInput.filter(function (r) {
          return (r.name || '—') !== '—' || !isNaN(C.avgOD(r));
        });
        activeSampleMeta = kept.map(function (r) { return { kind: 'manual', rowIdx: r._srcIdx }; });
      } else {
        activeSampleMeta = lastResult.sampleResults.map(function (r) {
          return { kind: 'plate', wells: r.wells ? r.wells.slice() : [] };
        });
      }
    }

    updateLiveStatuses();
    if (currentMode === 'manual') {
      updateManualComputedCells();
    } else if (plateMatrix) {
      updatePlateCells();
    }
    updateStepStates();
  }

  function updateStepStates() {
    var hasDataReady = currentMode === 'manual' ? hasManualUserData() : !!plateMatrix;
    steps.setDone('data', hasDataReady);
    steps.setDisabled('layout', currentMode === 'manual' || !plateMatrix);
    steps.setDone('layout', currentMode !== 'manual' && !!lastResult);
    steps.setDisabled('results', !lastResult);
  }

  function updateLiveStatuses() {
    var msg = '';
    var tone = 'info';
    if (lastResult) {
      var fq = C.fitQuality(lastResult.model.r2, isBasicCurve());
      var nSmp = lastResult.sampleResults.length;
      msg = (lastResult.fitModel === 'quadratic' ? 'Quadratic' : 'Linear') +
        ' fit · R² = ' + lastResult.model.r2.toFixed(5) +
        ' · ' + nSmp + ' sample' + (nSmp === 1 ? '' : 's');
      tone = fq.tone === 'good' ? 'success' : (fq.tone === 'warn' ? 'warn' : 'danger');
    } else if (lastAnalyze && lastAnalyze.status === 'nofit') {
      msg = 'Could not fit curve — check standard concentrations.';
      tone = 'danger';
    } else {
      var need = fitModel === 'quadratic' ? 3 : 2;
      var have = lastAnalyze ? lastAnalyze.n : 0;
      msg = 'Need at least ' + need + ' standards with ODs (' + have + ' ready).';
      tone = 'info';
    }

    if (currentMode === 'manual') {
      labtoolsSetStatus(el.calcStatus, msg, tone);
      var gotoBtn = el.livebarData.querySelector('[data-goto="results"]');
      if (gotoBtn) gotoBtn.disabled = !lastResult;
    } else {
      labtoolsSetStatus(el.layoutStatus, msg, tone);
      el.layoutResultsBtn.hidden = !lastResult;
    }
  }

  // ── Manual mode: tables, live in-place updates, Excel paste, Enter-down ───

  function applyPreset(presetKey) {
    currentPreset = C.PRESETS[presetKey] ? presetKey : 'custom';
    presetSeg.set(currentPreset, { silent: true });
    if (currentPreset === 'pierce' || currentPreset === 'basic') {
      manualStdUnit = C.PRESETS[currentPreset].unit;
      stdRows = makeDefaultStdRows(currentPreset, numReps);
    }
    el.wellVolField.hidden = manualStdUnit !== 'µg/well';
    renderManualTables();
    runAnalysis();
    scheduleSave();
  }

  function setReplicateCount(n) {
    var clamped = labtoolsClamp(Math.round(n) || 1, 1, MAX_REPS);
    if (clamped === numReps && el.repsInput.value === String(clamped)) return;
    numReps = clamped;
    el.repsInput.value = String(numReps);
    var resize = function (row) {
      while (row.ods.length < numReps) row.ods.push('');
      if (row.ods.length > numReps) row.ods.length = numReps;
    };
    stdRows.forEach(resize);
    smpRows.forEach(resize);
    renderManualTables();
    runAnalysis();
    scheduleSave();
  }

  function renderManualTables() {
    var stdUnit = activeNativeUnit();

    // Standards thead
    var stdHdr = '<tr><th scope="col" class="num bca-col-conc">Conc (' + esc(stdUnit) + ')</th>';
    for (var i = 0; i < numReps; i++) {
      stdHdr += '<th scope="col" class="num bca-col-od">OD ' + (i + 1) + '</th>';
    }
    stdHdr += '<th scope="col" class="num">Mean OD</th><th scope="col" class="num">CV</th><th scope="col" class="bca-col-act"><span class="lt-sr-only">Remove</span></th></tr>';
    el.stdThead.innerHTML = stdHdr;

    // Standards tbody
    el.stdTbody.innerHTML = stdRows.map(function (row, ri) {
      var cells = '<td class="num bca-col-conc"><input class="lt-table-input" type="text" inputmode="decimal" ' +
        'data-row-id="' + row.id + '" data-field="conc" data-col-key="conc" aria-label="Standard ' + (ri + 1) + ' concentration" value="' + esc(row.conc) + '" /></td>';
      for (var k = 0; k < numReps; k++) {
        cells += '<td class="num bca-col-od" data-rep-cell="' + k + '"><input class="lt-table-input" type="text" inputmode="decimal" ' +
          'data-row-id="' + row.id + '" data-rep="' + k + '" data-col-key="od-' + k + '" aria-label="Standard ' + (ri + 1) + ' OD ' + (k + 1) + '" value="' + esc(row.ods[k] || '') + '" /></td>';
      }
      cells += '<td class="num" data-cell="mean">—</td>' +
        '<td class="num" data-cell="cv">—</td>' +
        '<td class="bca-col-act"><button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon bca-del" data-del-std="' + row.id + '" aria-label="Remove standard ' + (ri + 1) + '">×</button></td>';
      return '<tr data-row-id="' + row.id + '"' + (row.excl ? ' class="is-excluded"' : '') + '>' + cells + '</tr>';
    }).join('');

    // Samples thead
    var smpHdr = '<tr><th scope="col" class="bca-col-name">Sample</th>';
    for (var j = 0; j < numReps; j++) {
      smpHdr += '<th scope="col" class="num bca-col-od">OD ' + (j + 1) + '</th>';
    }
    smpHdr += '<th scope="col" class="num bca-col-df">DF</th><th scope="col" class="num">Mean OD</th>' +
      '<th scope="col" class="num" id="bca-smp-conc-hdr">Conc (' + esc(concUnit) + ')</th>' +
      '<th scope="col" class="bca-col-act"><span class="lt-sr-only">Remove</span></th></tr>';
    el.smpThead.innerHTML = smpHdr;

    // Samples tbody
    el.smpTbody.innerHTML = smpRows.map(function (row, ri) {
      var cells = '<td class="bca-col-name"><input class="lt-table-input" type="text" ' +
        'data-row-id="' + row.id + '" data-field="name" data-col-key="name" aria-label="Sample ' + (ri + 1) + ' name" value="' + esc(row.name) + '" /></td>';
      for (var k = 0; k < numReps; k++) {
        cells += '<td class="num bca-col-od" data-rep-cell="' + k + '"><input class="lt-table-input" type="text" inputmode="decimal" ' +
          'data-row-id="' + row.id + '" data-rep="' + k + '" data-col-key="od-' + k + '" aria-label="Sample ' + (ri + 1) + ' OD ' + (k + 1) + '" value="' + esc(row.ods[k] || '') + '" /></td>';
      }
      cells += '<td class="num bca-col-df"><input class="lt-table-input" type="text" inputmode="decimal" ' +
        'data-row-id="' + row.id + '" data-field="df" data-col-key="df" aria-label="Sample ' + (ri + 1) + ' dilution factor" value="' + esc(row.df) + '" /></td>' +
        '<td class="num" data-cell="mean">—</td>' +
        '<td class="num" data-cell="conc">—</td>' +
        '<td class="bca-col-act"><button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon bca-del" data-del-smp="' + row.id + '" aria-label="Remove sample ' + (ri + 1) + '">×</button></td>';
      return '<tr data-row-id="' + row.id + '">' + cells + '</tr>';
    }).join('');

    updateManualComputedCells();
  }

  function updateManualComputedCells() {
    if (currentMode !== 'manual') return;
    var concHdr = document.getElementById('bca-smp-conc-hdr');
    if (concHdr) concHdr.textContent = 'Conc (' + concUnit + ')';

    // Update standards rows in place
    stdRows.forEach(function (row) {
      var tr = el.stdTbody.querySelector('tr[data-row-id="' + row.id + '"]');
      if (!tr) return;
      tr.classList.toggle('is-excluded', !!row.excl);
      var m = C.avgOD(row);
      var cv = C.cvPct(row);
      var meanCell = tr.querySelector('[data-cell="mean"]');
      var cvCell = tr.querySelector('[data-cell="cv"]');
      if (meanCell) meanCell.textContent = isNaN(m) ? '—' : m.toFixed(4);
      if (cvCell) cvCell.innerHTML = cvBadgeHtml(cv);
      var oi = (cv != null && cv > qcCvThr) ? C.outlierIndex(row) : null;
      for (var k = 0; k < numReps; k++) {
        var td = tr.querySelector('[data-rep-cell="' + k + '"]');
        if (td) td.classList.toggle('bca-cell-outlier', oi === k);
      }
    });

    // Update sample rows in place
    smpRows.forEach(function (row) {
      var tr = el.smpTbody.querySelector('tr[data-row-id="' + row.id + '"]');
      if (!tr) return;
      var m = C.avgOD(row);
      var cv = C.cvPct(row);
      var dfRaw = C.toNum(row.df);
      var df = (Number.isFinite(dfRaw) && dfRaw > 0) ? dfRaw : 1;
      var meanCell = tr.querySelector('[data-cell="mean"]');
      var concCell = tr.querySelector('[data-cell="conc"]');
      if (meanCell) meanCell.textContent = isNaN(m) ? '—' : m.toFixed(4);
      if (concCell) {
        if (lastResult && !isNaN(m)) {
          var raw = C.interpolate(m, lastResult.model);
          var act = raw * df;
          var disp = C.toDisplayConc(act, concUnit);
          concCell.textContent = isNaN(disp) ? '—' : C.fmtConc(disp);
        } else {
          concCell.textContent = '—';
        }
      }
      var oi = (cv != null && cv > qcCvThr) ? C.outlierIndex(row) : null;
      for (var k = 0; k < numReps; k++) {
        var td = tr.querySelector('[data-rep-cell="' + k + '"]');
        if (td) td.classList.toggle('bca-cell-outlier', oi === k);
      }
    });
  }

  function findRowById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return { row: list[i], idx: i };
    }
    return null;
  }

  function handleManualInput(e, isStd) {
    var input = e.target.closest('input.lt-table-input');
    if (!input) return;
    var hit = findRowById(isStd ? stdRows : smpRows, input.getAttribute('data-row-id'));
    if (!hit) return;
    var row = hit.row;
    var field = input.getAttribute('data-field');
    var rep = input.getAttribute('data-rep');
    if (field === 'conc') {
      row.conc = input.value;
      if (currentPreset !== 'custom') {
        currentPreset = 'custom';
        presetSeg.set('custom', { silent: true });
      }
    } else if (field === 'name') {
      row.name = input.value;
    } else if (field === 'df') {
      row.df = input.value;
    } else if (rep !== null) {
      row.ods[Number(rep)] = input.value;
    }
    runAnalysis();
    scheduleSave();
  }

  function handleManualKeydown(e, isStd) {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    var input = e.target.closest('input.lt-table-input');
    if (!input) return;
    e.preventDefault();
    var tr = input.closest('tr');
    var colKey = input.getAttribute('data-col-key');
    var nextTr = tr ? tr.nextElementSibling : null;
    if (!nextTr && !isStd) {
      addSampleRow(true);
      return;
    }
    if (nextTr) {
      var target = nextTr.querySelector('[data-col-key="' + colKey + '"]') || nextTr.querySelector('input');
      if (target) {
        target.focus();
        try { target.select(); } catch (_) { /* ignore */ }
      }
    }
  }

  function handleManualPaste(e, isStd) {
    var input = e.target.closest('input.lt-table-input');
    if (!input) return;
    var text = (e.clipboardData || window.clipboardData).getData('text');
    if (!text || (text.indexOf('\n') === -1 && text.indexOf('\t') === -1)) return;
    e.preventDefault();
    var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length) return;

    var list = isStd ? stdRows : smpRows;
    var hit = findRowById(list, input.getAttribute('data-row-id'));
    if (!hit) return;

    var colOrder = isStd ? ['conc'] : ['name'];
    for (var k = 0; k < numReps; k++) colOrder.push('od-' + k);
    if (!isStd) colOrder.push('df');
    var startCol = colOrder.indexOf(input.getAttribute('data-col-key'));
    if (startCol < 0) startCol = 0;

    var touchedConc = false;
    lines.forEach(function (line, dr) {
      var rIdx = hit.idx + dr;
      while (list.length <= rIdx) {
        if (isStd) {
          list.push({ id: nextRowId(), conc: '', ods: blankOds(numReps), excl: false });
        } else {
          list.push({ id: nextRowId(), name: 'Sample ' + (list.length + 1), ods: blankOds(numReps), df: '1' });
        }
      }
      var row = list[rIdx];
      var cols = line.split('\t');
      cols.forEach(function (val, dc) {
        var key = colOrder[startCol + dc];
        if (!key) return;
        var clean = val.trim();
        if (key === 'conc') { row.conc = clean; touchedConc = true; }
        else if (key === 'name') row.name = clean;
        else if (key === 'df') row.df = clean || '1';
        else if (key.indexOf('od-') === 0) row.ods[Number(key.slice(3))] = clean;
      });
    });

    if (isStd && touchedConc && currentPreset !== 'custom') {
      currentPreset = 'custom';
      presetSeg.set('custom', { silent: true });
    }

    renderManualTables();
    runAnalysis();
    scheduleSave();
  }

  function addStandardRow() {
    var row = { id: nextRowId(), conc: '', ods: blankOds(numReps), excl: false };
    stdRows.push(row);
    renderManualTables();
    var input = el.stdTbody.querySelector('tr[data-row-id="' + row.id + '"] input');
    if (input) input.focus();
    scheduleSave();
  }

  function addSampleRow(focusFirst) {
    var prevName = smpRows.length ? smpRows[smpRows.length - 1].name : '';
    var nextName = prevName ? C.nextSampleName(prevName) : ('Sample ' + (smpRows.length + 1));
    var row = { id: nextRowId(), name: nextName, ods: blankOds(numReps), df: '1' };
    smpRows.push(row);
    renderManualTables();
    if (focusFirst) {
      var input = el.smpTbody.querySelector('tr[data-row-id="' + row.id + '"] input');
      if (input) {
        input.focus();
        try { input.select(); } catch (_) { /* ignore */ }
      }
    }
    scheduleSave();
  }

  // ── Layout step: 96-well plate grid, selection, template stepper ──────────

  function wellAccessibleLabel(wellId) {
    var pos = labtoolsParseWellId(wellId, plateFormat);
    var od = pos && plateMatrix && plateMatrix[pos.row] ? plateMatrix[pos.row][pos.col] : NaN;
    var parts = [wellId];
    if (!isNaN(od)) parts.push('OD ' + od.toFixed(3));
    var a = plateAssigns[wellId];
    if (a) {
      if (a.type === 'std') parts.push('Standard ' + a.conc + ' ' + activeNativeUnit());
      else parts.push('Sample ' + a.name + (a.df !== 1 ? ' (DF ' + a.df + ')' : ''));
    } else {
      parts.push('unassigned');
    }
    if (plateOutlierWells.has(wellId)) parts.push('replicate outlier');
    return parts.join(', ');
  }

  function buildPlateGridIfNeeded() {
    if (plateBuilt) return;
    var frag = document.createDocumentFragment();

    // Header row
    var hdrRow = document.createElement('div');
    hdrRow.setAttribute('role', 'row');
    hdrRow.className = 'bca-plate-row';
    var corner = document.createElement('span');
    corner.setAttribute('role', 'presentation');
    corner.className = 'bca-plate-corner';
    hdrRow.appendChild(corner);
    for (var c = 0; c < C.PLATE_COLS; c++) {
      var ch = document.createElement('div');
      ch.setAttribute('role', 'columnheader');
      ch.setAttribute('data-col-header', String(c));
      ch.className = 'bca-plate-hdr';
      var cb = document.createElement('button');
      cb.type = 'button';
      cb.tabIndex = -1;
      cb.textContent = String(c + 1);
      ch.appendChild(cb);
      hdrRow.appendChild(ch);
    }
    frag.appendChild(hdrRow);

    // 8 well rows
    for (var r = 0; r < C.PLATE_ROWS; r++) {
      var rowEl = document.createElement('div');
      rowEl.setAttribute('role', 'row');
      rowEl.className = 'bca-plate-row';

      var rh = document.createElement('div');
      rh.setAttribute('role', 'rowheader');
      rh.setAttribute('data-row-header', String(r));
      rh.className = 'bca-plate-hdr';
      var rb = document.createElement('button');
      rb.type = 'button';
      rb.tabIndex = -1;
      rb.textContent = C.ROW_LABELS[r];
      rh.appendChild(rb);
      rowEl.appendChild(rh);

      for (var ci = 0; ci < C.PLATE_COLS; ci++) {
        var id = C.wellKey(r, ci);
        var cell = document.createElement('div');
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('data-well', id);
        cell.className = 'bca-well';

        var tag = document.createElement('span');
        tag.className = 'bca-well-tag';
        var odSpan = document.createElement('span');
        odSpan.className = 'bca-well-od';
        cell.appendChild(tag);
        cell.appendChild(odSpan);
        rowEl.appendChild(cell);
      }
      frag.appendChild(rowEl);
    }

    el.plateGrid.innerHTML = '';
    el.plateGrid.appendChild(frag);
    plateBuilt = true;
    plateBinder.refresh();
  }

  function updatePlateCells() {
    if (!plateBuilt || !plateMatrix) return;
    var range = C.matrixRange(plateMatrix);
    var span = range.max - range.min;
    el.odMin.textContent = range.min.toFixed(3);
    el.odMax.textContent = range.max.toFixed(3);
    var stdUnit = activeTemplate().unit;

    for (var r = 0; r < C.PLATE_ROWS; r++) {
      for (var c = 0; c < C.PLATE_COLS; c++) {
        var id = C.wellKey(r, c);
        var cell = el.plateGrid.querySelector('[data-well="' + id + '"]');
        if (!cell) continue;
        var od = plateMatrix[r][c];
        var heat = span > 0 ? labtoolsClamp((od - range.min) / span, 0, 1) : 0;
        var a = plateAssigns[id];
        var isOut = plateOutlierWells.has(id);

        cell.classList.toggle('is-std', !!(a && a.type === 'std'));
        cell.classList.toggle('is-smp', !!(a && a.type === 'smp'));
        cell.classList.toggle('is-outlier', isOut);
        cell.style.setProperty('--od-heat', heat.toFixed(3));

        var tag = cell.querySelector('.bca-well-tag');
        var odSpan = cell.querySelector('.bca-well-od');
        if (tag) {
          if (a && a.type === 'std') {
            tag.textContent = formatConcNative(a.conc, stdUnit);
          } else if (a && a.type === 'smp') {
            tag.textContent = a.name;
          } else {
            tag.textContent = id;
          }
        }
        if (odSpan) odSpan.textContent = isNaN(od) ? '—' : od.toFixed(3);
        cell.title = wellAccessibleLabel(id);
      }
    }
    plateBinder.refresh();
  }

  function renderLayoutView() {
    var ready = !!plateMatrix && currentMode !== 'manual';
    el.layoutEmpty.hidden = ready;
    el.plateGridSection.hidden = !ready;
    if (!ready) return;

    buildPlateGridIfNeeded();
    updatePlateCells();
    renderTemplateUI();
    updateLayoutSummary();
    updateSelectionUI();
  }

  function selectPlateTemplate(id) {
    plateTplId = id === 'pierce' ? 'pierce' : 'basic';
    tplSeg.set(plateTplId, { silent: true });
    tplStepIdx = 0;
    syncTplStepToNextUnassigned();
    renderTemplateUI();
    updatePlateCells();
    runAnalysis();
    scheduleSave();
  }

  function assignedWellsForConc(conc) {
    var wells = [];
    Object.keys(plateAssigns).forEach(function (k) {
      var a = plateAssigns[k];
      if (a && a.type === 'std' && a.conc === conc) wells.push(k);
    });
    return wells;
  }

  function syncTplStepToNextUnassigned() {
    var tpl = activeTemplate();
    for (var i = 0; i < tpl.concs.length; i++) {
      var idx = (tplStepIdx + i) % tpl.concs.length;
      if (assignedWellsForConc(tpl.concs[idx]).length === 0) {
        tplStepIdx = idx;
        return;
      }
    }
    tplStepIdx = tpl.concs.length; // all assigned
  }

  function renderTemplateUI() {
    var tpl = activeTemplate();
    el.stdConcLabel.textContent = 'Concentration (' + tpl.unit + ')';
    el.plateWellVolField.hidden = tpl.unit !== 'µg/well';

    var doneCount = 0;
    el.tplList.innerHTML = tpl.concs.map(function (c, i) {
      var wells = assignedWellsForConc(c);
      var isDone = wells.length > 0;
      if (isDone) doneCount++;
      var isCur = i === tplStepIdx;
      var cls = 'bca-tpl-item' + (isCur ? ' is-current' : '') + (isDone ? ' is-done' : '');
      var meta = isDone ? (wells.length + ' well' + (wells.length === 1 ? '' : 's')) : 'Unassigned';
      return '<li><button type="button" class="' + cls + '" data-tpl-idx="' + i + '">' +
        '<span class="bca-tpl-conc">' + esc(c) + ' ' + esc(tpl.unit) + '</span>' +
        '<span class="bca-tpl-meta">' + esc(meta) + '</span></button></li>';
    }).join('');

    var allDone = tplStepIdx >= tpl.concs.length || doneCount === tpl.concs.length;
    el.tplNav.classList.toggle('is-good', allDone);
    if (allDone && tplStepIdx >= tpl.concs.length) {
      el.tplNavStep.textContent = 'All ' + tpl.concs.length + ' template standards assigned';
      el.tplStepActions.hidden = true;
    } else {
      var curConc = tpl.concs[tplStepIdx];
      el.tplNavStep.textContent = 'Step ' + (tplStepIdx + 1) + ' of ' + tpl.concs.length +
        ' · ' + curConc + ' ' + tpl.unit;
      el.tplStepActions.hidden = false;
    }
    updateSelectionUI();
  }

  function updateLayoutSummary() {
    if (!plateMatrix) return;
    var g = C.groupPlate(plateMatrix, plateAssigns);
    var stdWells = g.standards.reduce(function (s, x) { return s + x.wells.length; }, 0);
    var smpWells = g.samples.reduce(function (s, x) { return s + x.wells.length; }, 0);
    el.sumStdGroups.textContent = String(g.standards.length);
    el.sumStdWells.textContent = stdWells + ' well' + (stdWells === 1 ? '' : 's');
    el.sumSmpGroups.textContent = String(g.samples.length);
    el.sumSmpWells.textContent = smpWells + ' well' + (smpWells === 1 ? '' : 's');
    el.sumUnassigned.textContent = String(g.unassigned);
  }

  function updateSelectionUI() {
    var sel = plateSelection.values();
    var n = sel.length;
    if (n === 0) {
      el.plateSelCount.textContent = 'No wells selected';
    } else if (n <= 4) {
      el.plateSelCount.textContent = n + ' well' + (n === 1 ? '' : 's') + ' selected: ' + sel.join(', ');
    } else {
      el.plateSelCount.textContent = n + ' wells selected (' + sel[0] + ' … ' + sel[n - 1] + ')';
    }

    el.selClearBtn.disabled = n === 0;
    el.unassignBtn.disabled = n === 0;

    var tpl = activeTemplate();
    if (tplStepIdx < tpl.concs.length) {
      var conc = tpl.concs[tplStepIdx];
      el.tplNavBtn.disabled = n === 0;
      el.tplNavBtn.textContent = n > 0
        ? 'Assign ' + conc + ' ' + tpl.unit + ' (' + n + ')'
        : 'Select wells for ' + conc + ' ' + tpl.unit;
    }

    var smpName = el.assignSmpName.value.trim();
    el.assignSmpBtn.disabled = n === 0;
    el.assignSmpBtn.textContent = n > 0
      ? 'Assign ' + (smpName || 'sample') + ' (' + n + ' well' + (n === 1 ? '' : 's') + ')'
      : 'Select wells to assign';
  }

  function pruneOrphanedPlateExcl() {
    var removed = [];
    if (plateExcl.size === 0) return removed;
    var activeConcs = new Set();
    Object.keys(plateAssigns).forEach(function (id) {
      var a = plateAssigns[id];
      if (a && a.type === 'std') activeConcs.add(String(a.conc));
    });
    Array.from(plateExcl).forEach(function (k) {
      if (!activeConcs.has(k)) {
        plateExcl.delete(k);
        removed.push(k);
      }
    });
    return removed;
  }

  function assignSelectedAsStandard(conc) {
    var sel = plateSelection.values();
    if (!sel.length) return false;
    sel.forEach(function (id) {
      plateAssigns[id] = { type: 'std', conc: conc };
    });
    plateExcl.delete(String(conc));
    pruneOrphanedPlateExcl();
    plateSelection.clear();
    syncTplStepToNextUnassigned();
    renderTemplateUI();
    updateLayoutSummary();
    runAnalysis();
    scheduleSave();
    return true;
  }

  function assignSelectedAsSample() {
    var sel = plateSelection.values();
    if (!sel.length) return;
    var name = el.assignSmpName.value.trim();
    if (!name) {
      setFieldError(el.assignSmpName, el.assignSmpMsg, 'Enter a sample name.');
      el.assignSmpName.focus();
      return;
    }
    var dfRaw = el.assignSmpDf.value.trim();
    var df = dfRaw === '' ? 1 : labtoolsParseNumber(dfRaw);
    if (!Number.isFinite(df) || df <= 0) {
      setFieldError(el.assignSmpDf, el.assignSmpMsg, 'Dilution factor must be greater than 0.');
      el.assignSmpDf.focus();
      return;
    }
    setFieldError(el.assignSmpName, el.assignSmpMsg, '');
    setFieldError(el.assignSmpDf, el.assignSmpMsg, '');

    sel.forEach(function (id) {
      plateAssigns[id] = { type: 'smp', name: name, df: df };
    });
    pruneOrphanedPlateExcl();
    el.assignSmpName.value = C.nextSampleName(name);
    plateSelection.clear();
    renderTemplateUI();
    updateLayoutSummary();
    runAnalysis();
    scheduleSave();
  }

  function clearSelectedWellsWithUndo() {
    var sel = plateSelection.values();
    if (!sel.length) return;
    var prev = {};
    var removed = 0;
    sel.forEach(function (id) {
      if (plateAssigns[id]) {
        prev[id] = plateAssigns[id];
        delete plateAssigns[id];
        removed++;
      }
    });
    if (!removed) {
      plateSelection.clear();
      return;
    }
    var prunedExcl = pruneOrphanedPlateExcl();
    plateSelection.clear();
    syncTplStepToNextUnassigned();
    renderTemplateUI();
    updateLayoutSummary();
    runAnalysis();
    scheduleSave();

    labtoolsToast('Cleared ' + removed + ' well' + (removed === 1 ? '' : 's'), {
      tone: 'info',
      action: {
        label: 'Undo',
        onAction: function () {
          Object.keys(prev).forEach(function (id) { plateAssigns[id] = prev[id]; });
          prunedExcl.forEach(function (k) { plateExcl.add(k); });
          syncTplStepToNextUnassigned();
          renderTemplateUI();
          updateLayoutSummary();
          runAnalysis();
          scheduleSave();
        },
      },
    });
  }

  function clearAllStandardsWithUndo() {
    var prev = {};
    var count = 0;
    Object.keys(plateAssigns).forEach(function (id) {
      if (plateAssigns[id] && plateAssigns[id].type === 'std') {
        prev[id] = plateAssigns[id];
        delete plateAssigns[id];
        count++;
      }
    });
    if (!count) {
      labtoolsToast('No standard wells assigned yet', { tone: 'info' });
      return;
    }
    var prevExcl = new Set(plateExcl);
    plateExcl.clear();
    tplStepIdx = 0;
    renderTemplateUI();
    updateLayoutSummary();
    runAnalysis();
    scheduleSave();

    labtoolsToast('Cleared ' + count + ' standard well' + (count === 1 ? '' : 's'), {
      tone: 'info',
      action: {
        label: 'Undo',
        onAction: function () {
          Object.keys(prev).forEach(function (id) { plateAssigns[id] = prev[id]; });
          plateExcl = prevExcl;
          syncTplStepToNextUnassigned();
          renderTemplateUI();
          updateLayoutSummary();
          runAnalysis();
          scheduleSave();
        },
      },
    });
  }

  // ── Results step: single unified render ───────────────────────────────────

  function renderResults() {
    if (!lastResult) {
      el.resultsEmpty.hidden = false;
      el.resultsContent.hidden = true;
      if (lastAnalyze && lastAnalyze.status === 'nofit') {
        el.resultsEmptyText.textContent = 'Could not fit a curve — check that standard concentrations are not all identical.';
      } else {
        var need = fitModel === 'quadratic' ? 3 : 2;
        el.resultsEmptyText.textContent = 'Enter or assign at least ' + need + ' standards with ODs to fit a ' + fitModel + ' curve.';
      }
      el.printSheet.innerHTML = '';
      return;
    }

    el.resultsEmpty.hidden = true;
    el.resultsContent.hidden = false;

    var res = lastResult;
    var model = res.model;
    var div = C.unitDivisor(concUnit);
    var eq = C.equationText(model, div);
    var fq = C.fitQuality(model.r2, isBasicCurve());
    var statusTone = fq.tone === 'good' ? 'success' : (fq.tone === 'warn' ? 'warn' : 'danger');
    labtoolsSetStatus(el.resultsStatus, eq + ' · R² = ' + model.r2.toFixed(5), statusTone);

    renderQcStrip(res, fq);
    renderStandardCurveSvg(res);
    renderStandardsTable(res);
    renderSamplesTable(res);
    renderLoadingCalculator(res);
  }

  function renderQcStrip(res, fq) {
    var excludedCount = res.allPts.filter(function (p) { return p.excl; }).length;
    var residOutliers = res.allPts.filter(function (p) { return !p.excl && p.outlier; }).length;
    var highCv = 0;
    var severeCv = 0;
    var countCv = function (cv) {
      var t = C.cvTone(cv, qcCvThr);
      if (t === 'bad') { highCv++; severeCv++; }
      else if (t === 'warn') highCv++;
    };
    res.allPts.forEach(function (p) { if (!p.excl) countCv(p.cv); });
    res.sampleResults.forEach(function (s) { countCv(s.cv); });

    var flaggedSamples = res.sampleResults.filter(function (s) { return !!s.flag; }).length;
    var r2Tone = fq.tone === 'good' ? 'is-good' : (fq.tone === 'warn' ? 'is-warn' : 'is-bad');
    var stdTone = excludedCount > 0 ? 'is-warn' : 'is-good';
    var resTone = residOutliers > 0 ? 'is-warn' : 'is-good';
    var cvToneCls = severeCv > 0 ? 'is-bad' : (highCv > 0 ? 'is-warn' : 'is-good');
    var flagTone = flaggedSamples > 0 ? 'is-warn' : 'is-good';

    el.qcGrid.innerHTML =
      '<div class="lt-stat ' + r2Tone + '">' +
        '<div class="lt-stat-label">Fit R²</div>' +
        '<div class="lt-stat-value">' + res.model.r2.toFixed(5) + '</div>' +
        '<div class="lt-stat-sub">' + esc(fq.message) + '</div>' +
      '</div>' +
      '<div class="lt-stat ' + stdTone + '">' +
        '<div class="lt-stat-label">Standards used</div>' +
        '<div class="lt-stat-value">' + res.pts.length + '<span class="lt-stat-unit">/ ' + res.allPts.length + '</span></div>' +
        '<div class="lt-stat-sub">' + (excludedCount ? excludedCount + ' excluded' : 'All included') + '</div>' +
      '</div>' +
      '<div class="lt-stat ' + resTone + '">' +
        '<div class="lt-stat-label">Residual outliers</div>' +
        '<div class="lt-stat-value">' + residOutliers + '</div>' +
        '<div class="lt-stat-sub">RMS ' + res.rms.toFixed(4) + ' OD</div>' +
      '</div>' +
      '<div class="lt-stat ' + cvToneCls + '">' +
        '<div class="lt-stat-label">High CV (&gt;' + esc(qcCvThr) + '%)</div>' +
        '<div class="lt-stat-value">' + highCv + '</div>' +
        '<div class="lt-stat-sub">' + (highCv ? 'Check replicate spread' : 'All replicates within limit') + '</div>' +
      '</div>' +
      '<div class="lt-stat ' + flagTone + '">' +
        '<div class="lt-stat-label">Flagged samples</div>' +
        '<div class="lt-stat-value">' + flaggedSamples + '<span class="lt-stat-unit">/ ' + res.sampleResults.length + '</span></div>' +
        '<div class="lt-stat-sub">' + (flaggedSamples ? 'Outside standard range' : 'All in standard range') + '</div>' +
      '</div>';
  }

  function svgEl(tag, attrs, text) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) { node.setAttribute(k, String(attrs[k])); });
    }
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function renderStandardCurveSvg(res) {
    var svg = el.chartSvg;
    var W = 640;
    var H = 380;
    var pad = { left: 64, right: 24, top: 24, bottom: 52 };
    var div = C.unitDivisor(concUnit);
    var model = res.model;

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = '';
    svg.appendChild(svgEl('title', { id: 'bca-chart-title' }, 'BCA standard curve (' + concUnit + ')'));

    var stdXs = res.allPts.map(function (p) { return p.x / div; });
    var stdYs = res.allPts.map(function (p) { return p.y; });
    var maxStdX = Math.max.apply(null, stdXs.concat([0]));
    var minStdX = Math.min.apply(null, stdXs.concat([0]));

    var plotSamples = [];
    var omittedSamples = 0;
    res.sampleResults.forEach(function (s) {
      if (isNaN(s.od)) return;
      if (isNaN(s.rawConc) || s.rawConc < -0.15 * res.maxX || s.rawConc > 1.45 * res.maxX) {
        omittedSamples++;
        return;
      }
      plotSamples.push({ name: s.name, x: s.rawConc / div, y: s.od, flag: s.flag });
    });

    var allX = stdXs.concat(plotSamples.map(function (s) { return s.x; })).concat([0]);
    var allY = stdYs.concat(plotSamples.map(function (s) { return s.y; })).concat([0]);
    var xRawMin = Math.min(0, Math.min.apply(null, allX));
    var xRawMax = Math.max(maxStdX * 1.04, Math.max.apply(null, allX));
    var yRawMin = Math.min(0, Math.min.apply(null, allY));
    var yRawMax = Math.max.apply(null, allY) * 1.06;
    if (yRawMax <= yRawMin) yRawMax = yRawMin + 1;
    if (xRawMax <= xRawMin) xRawMax = xRawMin + 1;

    var xt = labtoolsNiceTicks(xRawMin, xRawMax, 5);
    var yt = labtoolsNiceTicks(yRawMin, yRawMax, 5);
    var sx = labtoolsScaleLinear([xt.min, xt.max], [pad.left, W - pad.right]);
    var sy = labtoolsScaleLinear([yt.min, yt.max], [H - pad.bottom, pad.top]);

    // Clean background for export
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: 'var(--surface)' }));

    // Gridlines + axis ticks
    var gridG = svgEl('g');
    xt.ticks.forEach(function (t) {
      var x = sx(t);
      gridG.appendChild(svgEl('line', {
        x1: x, y1: pad.top, x2: x, y2: H - pad.bottom,
        stroke: 'var(--border-subtle)', 'stroke-width': 1,
      }));
      gridG.appendChild(svgEl('text', {
        x: x, y: H - pad.bottom + 18,
        'text-anchor': 'middle', 'font-size': 11, fill: 'var(--text-secondary)',
      }, labtoolsFormatTick(t, xt.step)));
    });
    yt.ticks.forEach(function (t) {
      var y = sy(t);
      gridG.appendChild(svgEl('line', {
        x1: pad.left, y1: y, x2: W - pad.right, y2: y,
        stroke: 'var(--border-subtle)', 'stroke-width': 1,
      }));
      gridG.appendChild(svgEl('text', {
        x: pad.left - 8, y: y + 4,
        'text-anchor': 'end', 'font-size': 11, fill: 'var(--text-secondary)',
      }, labtoolsFormatTick(t, yt.step)));
    });
    svg.appendChild(gridG);

    // Axes
    svg.appendChild(svgEl('line', {
      x1: pad.left, y1: H - pad.bottom, x2: W - pad.right, y2: H - pad.bottom,
      stroke: 'var(--border-strong)', 'stroke-width': 1.25,
    }));
    svg.appendChild(svgEl('line', {
      x1: pad.left, y1: pad.top, x2: pad.left, y2: H - pad.bottom,
      stroke: 'var(--border-strong)', 'stroke-width': 1.25,
    }));

    // Axis titles
    svg.appendChild(svgEl('text', {
      x: (pad.left + W - pad.right) / 2, y: H - 12,
      'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: 'var(--text)',
    }, 'Concentration (' + concUnit + ')'));
    svg.appendChild(svgEl('text', {
      x: 18, y: (pad.top + H - pad.bottom) / 2,
      'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: 'var(--text)',
      transform: 'rotate(-90 18 ' + ((pad.top + H - pad.bottom) / 2) + ')',
    }, 'Absorbance (OD 562 nm)'));

    // Optional apex dashed line if concave-down quadratic has apex inside Y domain
    if (res.apexOD != null && res.apexOD >= yt.min && res.apexOD <= yt.max) {
      var ay = sy(res.apexOD);
      svg.appendChild(svgEl('line', {
        x1: pad.left, y1: ay, x2: W - pad.right, y2: ay,
        stroke: 'var(--viz-4)', 'stroke-width': 1, 'stroke-dasharray': '4 3', opacity: 0.7,
      }));
      svg.appendChild(svgEl('text', {
        x: W - pad.right - 4, y: ay - 4,
        'text-anchor': 'end', 'font-size': 10, fill: 'var(--viz-4)',
      }, 'Apex OD ' + res.apexOD.toFixed(3)));
    }

    // Fitted curve polyline
    var curvePts = [];
    var stepsCount = 80;
    var cStart = Math.max(xt.min, minStdX);
    var cEnd = Math.min(xt.max, Math.max(maxStdX, xRawMax));
    for (var i = 0; i <= stepsCount; i++) {
      var xd = cStart + (cEnd - cStart) * (i / stepsCount);
      var yp = C.predictOD(xd * div, model);
      if (isFinite(yp) && yp >= yt.min && yp <= yt.max) {
        curvePts.push(sx(xd).toFixed(2) + ',' + sy(yp).toFixed(2));
      }
    }
    if (curvePts.length >= 2) {
      svg.appendChild(svgEl('polyline', {
        points: curvePts.join(' '),
        fill: 'none', stroke: 'var(--viz-1)', 'stroke-width': 2.25, 'stroke-linejoin': 'round',
      }));
    }

    // Standards (error bars + points)
    var hasExcluded = false;
    var ptsG = svgEl('g');
    res.allPts.forEach(function (p) {
      var px = sx(p.x / div);
      var py = sy(p.y);
      if (p.excl) {
        hasExcluded = true;
        ptsG.appendChild(svgEl('circle', {
          cx: px, cy: py, r: 5,
          fill: 'var(--surface)', stroke: 'var(--text-muted)', 'stroke-width': 1.5, 'stroke-dasharray': '2 2',
        }));
      } else {
        if (p.sd && p.sd > 0) {
          var yHi = sy(Math.min(yt.max, p.y + p.sd));
          var yLo = sy(Math.max(yt.min, p.y - p.sd));
          ptsG.appendChild(svgEl('line', {
            x1: px, y1: yHi, x2: px, y2: yLo,
            stroke: 'var(--viz-1)', 'stroke-width': 1.25, opacity: 0.75,
          }));
        }
        var circle = svgEl('circle', {
          cx: px, cy: py, r: p.outlier ? 6 : 4.5,
          fill: 'var(--viz-1)',
          stroke: p.outlier ? 'var(--viz-4)' : 'var(--surface)',
          'stroke-width': p.outlier ? 2.25 : 1.5,
        });
        circle.appendChild(svgEl('title', null,
          'Std ' + C.fmtConc(p.x / div) + ' ' + concUnit + ' · OD ' + p.y.toFixed(4) +
          (p.outlier ? ' (residual outlier)' : '')));
        ptsG.appendChild(circle);
      }
    });
    svg.appendChild(ptsG);

    // Samples (diamonds along curve)
    if (plotSamples.length) {
      var smpG = svgEl('g');
      plotSamples.forEach(function (s) {
        var px = sx(s.x);
        var py = sy(s.y);
        var r = 4.8;
        var poly = svgEl('polygon', {
          points: px + ',' + (py - r) + ' ' + (px + r) + ',' + py + ' ' + px + ',' + (py + r) + ' ' + (px - r) + ',' + py,
          fill: s.flag ? 'var(--viz-4)' : 'var(--viz-2)',
          stroke: 'var(--surface)', 'stroke-width': 1.2,
        });
        poly.appendChild(svgEl('title', null, s.name + ' · OD ' + s.y.toFixed(4) + (s.flag ? ' (' + (C.FLAG_LABELS[s.flag] || s.flag) + ')' : '')));
        smpG.appendChild(poly);
      });
      svg.appendChild(smpG);
    }

    // Equation & R² annotation box (top-left of plot area)
    var eqText = C.equationText(model, div);
    var r2Text = 'R² = ' + model.r2.toFixed(5) + ' · ' + (model.type === 'quadratic' ? 'Quadratic' : 'Linear');
    var boxW = Math.max(195, Math.min(340, Math.max(eqText.length, r2Text.length) * 6.8 + 20));
    var annoG = svgEl('g');
    annoG.appendChild(svgEl('rect', {
      x: pad.left + 10, y: pad.top + 8, width: boxW, height: 42, rx: 6,
      fill: 'var(--surface)', 'fill-opacity': 0.92, stroke: 'var(--border)', 'stroke-width': 1,
    }));
    annoG.appendChild(svgEl('text', {
      x: pad.left + 18, y: pad.top + 25,
      'font-size': 11.5, 'font-weight': 600, fill: 'var(--text)',
    }, eqText));
    annoG.appendChild(svgEl('text', {
      x: pad.left + 18, y: pad.top + 41,
      'font-size': 11, fill: 'var(--text-secondary)',
    }, r2Text));
    svg.appendChild(annoG);

    // Compact legend (bottom-right of plot area)
    var legItems = [{ kind: 'std', label: 'Standard' }];
    if (hasExcluded) legItems.push({ kind: 'excl', label: 'Excluded' });
    if (plotSamples.length) legItems.push({ kind: 'smp', label: 'Sample' });
    var legW = legItems.length * 76 + 10;
    var lx0 = W - pad.right - legW - 6;
    var ly0 = H - pad.bottom - 26;
    var legG = svgEl('g');
    legG.appendChild(svgEl('rect', {
      x: lx0, y: ly0, width: legW, height: 22, rx: 5,
      fill: 'var(--surface)', 'fill-opacity': 0.92, stroke: 'var(--border)', 'stroke-width': 1,
    }));
    legItems.forEach(function (it, idx) {
      var ix = lx0 + 14 + idx * 76;
      var iy = ly0 + 11;
      if (it.kind === 'std') {
        legG.appendChild(svgEl('circle', { cx: ix, cy: iy, r: 4, fill: 'var(--viz-1)' }));
      } else if (it.kind === 'excl') {
        legG.appendChild(svgEl('circle', { cx: ix, cy: iy, r: 4, fill: 'var(--surface)', stroke: 'var(--text-muted)', 'stroke-dasharray': '2 2' }));
      } else {
        legG.appendChild(svgEl('polygon', {
          points: ix + ',' + (iy - 4) + ' ' + (ix + 4) + ',' + iy + ' ' + ix + ',' + (iy + 4) + ' ' + (ix - 4) + ',' + iy,
          fill: 'var(--viz-2)',
        }));
      }
      legG.appendChild(svgEl('text', { x: ix + 8, y: iy + 3.5, 'font-size': 10.5, fill: 'var(--text-secondary)' }, it.label));
    });
    svg.appendChild(legG);

    // Chart note
    var notes = ['Standard range: ' + C.fmtConc(res.minX / div) + '–' + C.fmtConc(res.maxX / div) + ' ' + concUnit + ' · RMS residual ' + res.rms.toFixed(4) + ' OD.'];
    if (omittedSamples > 0) {
      notes.push(omittedSamples + ' sample' + (omittedSamples === 1 ? ' is' : 's are') + ' outside the plotted axis range (see table below).');
    }
    el.chartNote.textContent = notes.join(' ');
  }

  function renderStandardsTable(res) {
    el.stdPtsConcHdr.textContent = 'Conc (' + concUnit + ')';
    var div = C.unitDivisor(concUnit);
    var nativeUnit = activeNativeUnit();

    el.stdPointsTbody.innerHTML = res.allPts.map(function (p) {
      var rowCls = p.excl ? ' class="is-excluded"' : (p.outlier ? ' class="is-warn"' : '');
      var concText = C.fmtConc(p.x / div);
      if (nativeUnit === 'µg/well') {
        concText += '<span class="bca-std-sub">' + esc(p.native) + ' µg/well</span>';
      }
      var residHtml = p.resid == null
        ? '—'
        : ((p.resid >= 0 ? '+' : '−') + Math.abs(p.resid).toFixed(4) +
           (p.outlier ? ' <span class="lt-badge lt-badge-yellow">Outlier</span>' : ''));
      return '<tr' + rowCls + '>' +
        '<td class="bca-check-cell"><input type="checkbox" data-std-key="' + esc(p.key) + '"' +
          (p.excl ? '' : ' checked') + ' aria-label="Include standard ' + esc(C.fmtConc(p.x / div)) + ' ' + esc(concUnit) + '" /></td>' +
        '<td class="num">' + concText + '</td>' +
        '<td class="num">' + p.n + '</td>' +
        '<td class="num">' + p.y.toFixed(4) + '</td>' +
        '<td class="num">' + cvBadgeHtml(p.cv) + '</td>' +
        '<td class="num">' + residHtml + '</td>' +
      '</tr>';
    }).join('');
  }

  function renderSamplesTable(res) {
    el.resConcHeader.textContent = 'Conc (' + concUnit + ')';
    if (!res.sampleResults.length) {
      el.resultsTbody.innerHTML = '<tr><td colspan="7" class="lt-help">No samples entered or assigned yet.</td></tr>';
      return;
    }

    el.resultsTbody.innerHTML = res.sampleResults.map(function (r, idx) {
      var disp = C.toDisplayConc(r.conc, concUnit);
      var flagInfo = FLAG_BADGE[r.flag];
      var flagHtml = flagInfo
        ? '<span class="lt-badge ' + flagInfo.cls + '">' + flagInfo.text + '</span>'
        : (isNaN(r.od) ? '<span class="lt-badge lt-badge-default">No OD</span>' : '<span class="lt-badge lt-badge-green">OK</span>');
      var trCls = r.flag === 'below-det' || r.flag === 'above-curve' ? ' class="is-bad"'
        : (r.flag === 'extrap' ? ' class="is-warn"' : '');
      var wellsTitle = r.wells && r.wells.length ? ' title="Wells: ' + esc(r.wells.join(', ')) + '"' : '';
      return '<tr' + trCls + '>' +
        '<td class="bca-res-name"' + wellsTitle + '><input class="lt-table-input" type="text" data-res-idx="' + idx + '" aria-label="Sample ' + (idx + 1) + ' name" value="' + esc(r.name) + '" /></td>' +
        '<td class="num"><strong>' + (isNaN(disp) ? '—' : C.fmtConc(disp)) + '</strong></td>' +
        '<td>' + flagHtml + '</td>' +
        '<td class="num">' + cvBadgeHtml(r.cv) + '</td>' +
        '<td class="num">' + (isNaN(r.od) ? '—' : r.od.toFixed(4)) + '</td>' +
        '<td class="num">' + (r.n != null ? r.n : 0) + '</td>' +
        '<td class="num">' + esc(r.df) + '</td>' +
      '</tr>';
    }).join('');
  }

  function renderLoadingCalculator(res) {
    var mass = labtoolsParseNumber(el.loadTargetMass.value);
    var vol = labtoolsParseNumber(el.loadTargetVol.value);
    var plan = C.loadingPlan(res.sampleResults, mass, vol);

    if (!plan.ok) {
      el.loadWarn.textContent = 'Enter positive numbers for both protein per lane (µg) and final volume (µL).';
      el.loadWarn.hidden = false;
      el.loadingResults.innerHTML = '';
      el.printSheet.innerHTML = '';
      return;
    }

    var tooDilute = plan.rows.filter(function (r) { return r.status === 'too-dilute'; });
    if (tooDilute.length) {
      el.loadWarn.textContent = tooDilute.length + ' sample' + (tooDilute.length === 1 ? ' is' : 's are') +
        ' too dilute to load ' + plan.mass + ' µg in ' + plan.volume + ' µL — lower the protein target or increase final volume.';
      el.loadWarn.hidden = false;
    } else {
      el.loadWarn.hidden = true;
    }

    if (!plan.rows.length) {
      el.loadingResults.innerHTML = '<p class="lt-help bca-load-empty">Add or assign samples to calculate loading volumes.</p>';
      el.printSheet.innerHTML = '';
      return;
    }

    var bodyHtml = plan.rows.map(function (r) {
      var dispConc = C.toDisplayConc(r.conc, concUnit);
      var trCls = r.status === 'too-dilute' ? ' class="is-warn"' : '';
      var statusHtml = r.status === 'ok'
        ? '<span class="lt-badge lt-badge-green">Ready</span>'
        : (r.status === 'too-dilute'
          ? '<span class="lt-badge lt-badge-yellow">Too dilute</span> <span class="lt-help">needs ' + r.sampleVol.toFixed(1) + ' µL</span>'
          : '<span class="lt-badge lt-badge-default">No conc.</span>');
      return '<tr' + trCls + '>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td class="num">' + (isNaN(dispConc) ? '—' : C.fmtConc(dispConc)) + '</td>' +
        '<td class="num">' + (r.status === 'ok' ? '<strong>' + r.sampleVol.toFixed(2) + '</strong>' : '—') + '</td>' +
        '<td class="num">' + (r.status === 'ok' ? r.diluentVol.toFixed(2) : '—') + '</td>' +
        '<td class="num">' + (r.status === 'ok' ? r.total.toFixed(2) : '—') + '</td>' +
        '<td>' + statusHtml + '</td>' +
      '</tr>';
    }).join('');

    el.loadingResults.innerHTML =
      '<table class="lt-table lt-table--compact">' +
        '<thead><tr>' +
          '<th scope="col">Sample</th>' +
          '<th scope="col" class="num">Conc (' + esc(concUnit) + ')</th>' +
          '<th scope="col" class="num">Sample (µL)</th>' +
          '<th scope="col" class="num">Diluent (µL)</th>' +
          '<th scope="col" class="num">Total (µL)</th>' +
          '<th scope="col">Status</th>' +
        '</tr></thead>' +
        '<tbody>' + bodyHtml + '</tbody>' +
      '</table>';

    renderPrintSheet(res, plan);
  }

  function renderPrintSheet(res, plan) {
    var stamp = labtoolsFormatTimestamp(Date.now());
    var div = C.unitDivisor(concUnit);
    var eq = C.equationText(res.model, div);
    var rowsHtml = plan.rows.map(function (r, idx) {
      var dispConc = C.toDisplayConc(r.conc, concUnit);
      var src = res.sampleResults[idx];
      var wells = src && src.wells && src.wells.length ? src.wells.join(' ') : '—';
      var note = r.status === 'too-dilute'
        ? 'Too dilute (needs ' + r.sampleVol.toFixed(1) + ' µL)'
        : (r.status === 'no-conc' ? 'No conc.' : (C.FLAG_LABELS[r.flag] || ''));
      return '<tr>' +
        '<td class="bca-box">☐</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td>' + esc(wells) + '</td>' +
        '<td class="num">' + (isNaN(dispConc) ? '—' : C.fmtConc(dispConc)) + '</td>' +
        '<td class="num">' + (r.status === 'ok' ? r.sampleVol.toFixed(2) : '—') + '</td>' +
        '<td class="num">' + (r.status === 'ok' ? r.diluentVol.toFixed(2) : '—') + '</td>' +
        '<td class="num">' + (r.status === 'ok' ? r.total.toFixed(2) : '—') + '</td>' +
        '<td>' + esc(note) + '</td>' +
      '</tr>';
    }).join('');

    el.printSheet.innerHTML =
      '<h2>BCA Assay — Gel Loading Sheet</h2>' +
      '<p class="bca-sheet-meta">' + esc(stamp) + ' · Target: <strong>' + esc(plan.mass) + ' µg</strong> protein in <strong>' +
        esc(plan.volume) + ' µL</strong> final volume · ' + esc(eq) + ' (R² = ' + res.model.r2.toFixed(5) + ')</p>' +
      '<table>' +
        '<thead><tr>' +
          '<th class="bca-box">✓</th><th>Sample</th><th>Wells</th>' +
          '<th class="num">Conc (' + esc(concUnit) + ')</th>' +
          '<th class="num">Sample (µL)</th><th class="num">Diluent (µL)</th><th class="num">Total (µL)</th>' +
          '<th>Notes</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      '<div class="bca-sheet-notes">Bench notes / buffer recipe:</div>';
  }

  // ── Workbench: serialize & apply (fixing v1 plate-layout ReferenceError) ──

  function serializeForWorkbench() {
    if (!lastResult || lastResult.status !== 'ok') return null;
    return {
      results: lastResult.sampleResults.map(function (r) {
        return {
          sample: r.name,
          conc: Number.isFinite(r.conc) ? r.conc : null,
          unit: 'µg/mL',
          flag: r.flag || '',
          cv: (r.cv != null && Number.isFinite(r.cv)) ? r.cv : null,
        };
      }),
      unit: 'µg/mL',
      model: Object.assign({}, lastResult.model),
      fitModel: lastResult.fitModel,
    };
  }

  function buildCategoryLookup(categoriesByField) {
    var map = {};
    if (!categoriesByField || typeof categoriesByField !== 'object') return map;
    Object.keys(categoriesByField).forEach(function (fieldId) {
      var list = categoriesByField[fieldId];
      if (!Array.isArray(list)) return;
      map[fieldId] = {};
      list.forEach(function (cat) {
        if (cat && cat.id != null) map[fieldId][String(cat.id)] = String(cat.name || cat.id);
      });
    });
    return map;
  }

  function resolveFieldVal(fieldKey, rawVal, catLookup) {
    if (rawVal === null || rawVal === undefined) return '';
    var str = String(rawVal).trim();
    if (!str) return '';
    if (catLookup[fieldKey] && catLookup[fieldKey][str]) return catLookup[fieldKey][str];
    return str;
  }

  function parseStdFromProps(props, catLookup) {
    if (!props || typeof props !== 'object') return null;
    if (props.type === 'std' && props.conc != null) {
      var direct = C.toNum(props.conc);
      return Number.isFinite(direct) && direct >= 0 ? direct : null;
    }
    var concField = props.standard != null ? props.standard
      : (props.conc != null ? props.conc : props.concentration);
    if (concField != null && concField !== '') {
      var n = C.toNum(concField);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    var groupName = resolveFieldVal('group', props.group, catLookup);
    var sampleName = resolveFieldVal('sample', props.sample, catLookup);
    if (/^standards?$/i.test(groupName) && sampleName) {
      var gn = C.toNum(sampleName);
      if (Number.isFinite(gn) && gn >= 0) return gn;
    }
    var candidates = [sampleName, groupName];
    for (var i = 0; i < candidates.length; i++) {
      var m = /^(?:std|standard|bsa)\s*[:=#-]?\s*(\d+(?:\.\d+)?)\s*(?:µg\/mL|ug\/mL|µg\/well|ug\/well)?$/i.exec(candidates[i]);
      if (m) return Number(m[1]);
    }
    return null;
  }

  function applyFromWorkbench(data, type) {
    if (type && type !== 'plate-layout') {
      throw new Error('BCA Assay only loads plate-layout items.');
    }
    if (!data || !Array.isArray(data.plates) || !data.plates.length) {
      throw new Error('Plate layout contains no plates.');
    }
    var plate = data.plates.find(function (p) { return p && String(p.plateType) === '96'; }) || data.plates[0];
    if (!plate || !plate.assignments || typeof plate.assignments !== 'object') {
      throw new Error('Plate layout has no well assignments.');
    }

    var catLookup = buildCategoryLookup(data.categoriesByField);
    var fieldKeys = Array.isArray(data.fields)
      ? data.fields.map(function (f) { return f && (f.key || f.id); }).filter(Boolean)
      : [];

    var nextAssigns = {};
    var stdCount = 0;
    var smpCount = 0;

    Object.keys(plate.assignments).forEach(function (rawWell) {
      var wellId = labtoolsNormalizeWellId(rawWell, plateFormat);
      if (!wellId) return;
      var props = plate.assignments[rawWell];
      if (!props || typeof props !== 'object') return;

      var stdConc = parseStdFromProps(props, catLookup);
      if (stdConc !== null) {
        nextAssigns[wellId] = { type: 'std', conc: stdConc };
        stdCount++;
        return;
      }

      // Resolve sample label: prefer sample → group (category name) → any other field
      var name = resolveFieldVal('sample', props.sample, catLookup);
      if (!name) name = resolveFieldVal('group', props.group, catLookup);
      if (!name) {
        var keys = fieldKeys.length ? fieldKeys : Object.keys(props);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (k === 'df' || k === 'dilution' || k === 'dilutionFactor') continue;
          var val = resolveFieldVal(k, props[k], catLookup);
          if (val) { name = val; break; }
        }
      }
      if (!name) return;

      var rawDf = props.df != null ? props.df : (props.dilution != null ? props.dilution : props.dilutionFactor);
      var df = rawDf != null && rawDf !== '' ? C.toNum(rawDf) : 1;
      if (!Number.isFinite(df) || df <= 0) df = 1;

      nextAssigns[wellId] = { type: 'smp', name: name, df: df };
      smpCount++;
    });

    if (stdCount + smpCount === 0) {
      throw new Error('No assignable 96-well entries found in this plate layout.');
    }

    plateAssigns = nextAssigns;
    plateExcl.clear();
    if (currentMode === 'manual') {
      currentMode = 'raw';
      modeSeg.set('raw', { silent: true });
      updateImportUIForMode();
    }

    syncTplStepToNextUnassigned();
    if (plateMatrix) {
      buildPlateGridIfNeeded();
      renderLayoutView();
      runAnalysis();
      steps.select('layout');
    } else {
      runAnalysis();
      labtoolsToast('Applied ' + (stdCount + smpCount) + ' wells — import or paste an OD plate to calculate.', { tone: 'info' });
    }
    scheduleSave();
  }

  // ── Reset / Start over ────────────────────────────────────────────────────

  function resetAll(skipConfirm) {
    var perform = function () {
      scheduleSave.cancel();
      labtoolsStore.remove(PLATE_STORAGE_KEY);
      labtoolsStore.remove(MANUAL_STORAGE_KEY);
      if (restoreNoticeHandle) {
        restoreNoticeHandle.dismiss();
        restoreNoticeHandle = null;
      }

      currentMode = 'raw';
      fitModel = 'linear';
      concUnit = 'µg/mL';
      qcCvThr = 15;
      currentPreset = 'pierce';
      manualStdUnit = 'µg/mL';
      numReps = 1;
      wellVolUL = 200;
      stdRows = makeDefaultStdRows('pierce', 1);
      smpRows = makeDefaultSmpRows(1);

      plateMatrix = null;
      plateAssigns = {};
      plateExcl.clear();
      plateTplId = 'basic';
      plateWellVolUL = 200;
      plateSourceLabel = '';
      tplStepIdx = 0;
      plateOutlierWells = new Set();
      lastAnalyze = null;
      lastResult = null;
      activeSampleMeta = [];

      plateSelection.clear();
      dropzone.reset();
      el.plateTextarea.value = '';
      clearPlateError();
      el.assignStdConc.value = '';
      el.assignSmpName.value = '';
      el.assignSmpDf.value = '1';
      setFieldError(el.assignStdConc, el.assignStdMsg, '');
      setFieldError(el.assignSmpName, el.assignSmpMsg, '');
      el.repsInput.value = '1';
      el.wellVolInput.value = '200';
      el.plateWellVolInput.value = '200';
      el.qcCvInput.value = '15';
      el.loadTargetMass.value = '20';
      el.loadTargetVol.value = '15';

      modeSeg.set('raw', { silent: true });
      presetSeg.set('pierce', { silent: true });
      tplSeg.set('basic', { silent: true });
      fitSeg.set('linear', { silent: true });
      concUnitSeg.set('µg/mL', { silent: true });

      switchMode('raw');
      steps.select('data', { force: true });
      labtoolsToast('Started fresh', { tone: 'info' });
    };

    if (skipConfirm || !hasAnyData()) {
      perform();
      return;
    }

    labtoolsConfirmDialog({
      title: 'Start over?',
      message: 'This clears the loaded plate, well assignments, and manual entries.',
      confirmText: 'Start over',
      danger: true,
    }).then(function (ok) {
      if (ok) perform();
    });
  }

  // ── Test hooks (contract preserved) ───────────────────────────────────────

  function getTestState() {
    return {
      mode: currentMode,
      stdRows: stdRows.length,
      smpRows: smpRows.length,
      plateMatrix: plateMatrix ? (plateMatrix.length + 'x' + (plateMatrix[0] ? plateMatrix[0].length : 0)) : null,
      lastResult: lastResult ? { model: lastResult.model, samples: lastResult.sampleResults.length } : null,
    };
  }

  function seedManual(data) {
    var d = data || {};
    var reps = d.numReps != null
      ? labtoolsClamp(Number(d.numReps) || 1, 1, MAX_REPS)
      : inferRepsFromRows(d.stdRows, d.smpRows);
    numReps = reps;
    el.repsInput.value = String(numReps);

    currentPreset = d.currentPreset && C.PRESETS[d.currentPreset] ? d.currentPreset : 'custom';
    presetSeg.set(currentPreset, { silent: true });
    if (d.manualStdUnit === 'µg/well' || d.manualStdUnit === 'µg/mL' || d.unit === 'µg/well' || d.unit === 'µg/mL') {
      manualStdUnit = (d.manualStdUnit || d.unit) === 'µg/well' ? 'µg/well' : 'µg/mL';
    } else {
      manualStdUnit = (C.PRESETS[currentPreset] && C.PRESETS[currentPreset].unit) || 'µg/mL';
    }

    if (d.wellVolUL != null && Number(d.wellVolUL) > 0) {
      wellVolUL = Number(d.wellVolUL);
      el.wellVolInput.value = String(wellVolUL);
    } else if (d.wellVolume != null && Number(d.wellVolume) > 0) {
      wellVolUL = Number(d.wellVolume) * 1000;
      el.wellVolInput.value = String(wellVolUL);
    }

    if (Array.isArray(d.stdRows)) {
      stdRows = d.stdRows.map(function (r) {
        return {
          id: nextRowId(),
          conc: r && r.conc != null ? String(r.conc) : '',
          ods: extractOdsFromRow(r, numReps),
          excl: !!(r && r.excl),
        };
      });
    }
    if (Array.isArray(d.smpRows)) {
      smpRows = d.smpRows.map(function (r) {
        return {
          id: nextRowId(),
          name: r && r.name != null ? String(r.name) : '',
          ods: extractOdsFromRow(r, numReps),
          df: r && r.df != null ? String(r.df) : '1',
        };
      });
    }

    if (d.fitModel === 'quadratic' || d.fitModel === 'linear') {
      fitModel = d.fitModel;
      fitSeg.set(fitModel, { silent: true });
    }
    if (d.qcCvThr != null && Number(d.qcCvThr) > 0) {
      qcCvThr = Number(d.qcCvThr);
      el.qcCvInput.value = String(qcCvThr);
    }

    switchMode('manual');
    scheduleSave();
  }

  labtoolsRegisterTestHooks('bca-assay', {
    serialize: serializeForWorkbench,
    apply: applyFromWorkbench,
    state: getTestState,
    seedManual: seedManual,
  });

  // ── Workbench wiring ──────────────────────────────────────────────────────

  labtoolsWireWorkbench({
    tool: 'bca-assay',
    saveButton: '#wb-save-btn',
    loadButton: '#wb-load-btn',
    serialize: serializeForWorkbench,
    suggestLabel: function () {
      var n = lastResult && lastResult.sampleResults ? lastResult.sampleResults.length : 0;
      return n ? 'BCA Assay (' + n + ' samples)' : 'BCA Assay';
    },
    metadata: function () {
      return {
        fitModel: fitModel,
        r2: lastResult && lastResult.model ? Number(lastResult.model.r2.toFixed(4)) : null,
        sampleCount: lastResult && lastResult.sampleResults ? lastResult.sampleResults.length : 0,
      };
    },
    apply: applyFromWorkbench,
    hasData: function () {
      return Object.keys(plateAssigns).length > 0;
    },
  });

  // ── Event bindings (zero inline handlers) ─────────────────────────────────

  el.resetBtn.addEventListener('click', function () { resetAll(false); });

  // Generic [data-goto] navigation buttons
  document.getElementById('main').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-goto]');
    if (!btn || btn.disabled) return;
    steps.select(btn.getAttribute('data-goto'));
  });

  // Data step — import/paste
  el.parseBtn.addEventListener('click', function () {
    if (parsePlate()) steps.select('layout');
  });
  el.toLayoutBtn.addEventListener('click', function () { steps.select('layout'); });
  el.changeDataBtn.addEventListener('click', function () {
    el.loadedBar.hidden = true;
    el.importForm.hidden = false;
    dropzone.reset();
    if (currentMode === 'grid') el.plateTextarea.focus();
  });

  // Data step — manual controls
  el.repsInput.addEventListener('input', function () {
    var n = labtoolsParseNumber(el.repsInput.value);
    if (Number.isFinite(n)) setReplicateCount(n);
  });
  el.repsInput.addEventListener('change', function () {
    setReplicateCount(labtoolsToNumber(el.repsInput.value, numReps));
  });
  el.wellVolInput.addEventListener('input', function () {
    var n = labtoolsParseNumber(el.wellVolInput.value);
    if (Number.isFinite(n) && n > 0) {
      wellVolUL = n;
      runAnalysis();
      scheduleSave();
    }
  });
  el.addStdBtn.addEventListener('click', addStandardRow);
  el.addSmpBtn.addEventListener('click', function () { addSampleRow(true); });

  el.stdTbody.addEventListener('input', function (e) { handleManualInput(e, true); });
  el.stdTbody.addEventListener('keydown', function (e) { handleManualKeydown(e, true); });
  el.stdTbody.addEventListener('paste', function (e) { handleManualPaste(e, true); });
  el.stdTbody.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-del-std]');
    if (!btn) return;
    var id = btn.getAttribute('data-del-std');
    var hit = findRowById(stdRows, id);
    if (!hit) return;
    var removed = stdRows.splice(hit.idx, 1)[0];
    renderManualTables();
    runAnalysis();
    scheduleSave();
    labtoolsToast('Removed standard row', {
      tone: 'info',
      action: {
        label: 'Undo',
        onAction: function () {
          stdRows.splice(hit.idx, 0, removed);
          renderManualTables();
          runAnalysis();
          scheduleSave();
        },
      },
    });
  });

  el.smpTbody.addEventListener('input', function (e) { handleManualInput(e, false); });
  el.smpTbody.addEventListener('keydown', function (e) { handleManualKeydown(e, false); });
  el.smpTbody.addEventListener('paste', function (e) { handleManualPaste(e, false); });
  el.smpTbody.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-del-smp]');
    if (!btn) return;
    var id = btn.getAttribute('data-del-smp');
    var hit = findRowById(smpRows, id);
    if (!hit) return;
    var removed = smpRows.splice(hit.idx, 1)[0];
    renderManualTables();
    runAnalysis();
    scheduleSave();
    labtoolsToast('Removed sample row', {
      tone: 'info',
      action: {
        label: 'Undo',
        onAction: function () {
          smpRows.splice(hit.idx, 0, removed);
          renderManualTables();
          runAnalysis();
          scheduleSave();
        },
      },
    });
  });

  // Layout step — selection & assignment
  el.selAllBtn.addEventListener('click', function () { plateSelection.selectAll(); });
  el.selClearBtn.addEventListener('click', function () { plateSelection.clear(); });
  el.unassignBtn.addEventListener('click', clearSelectedWellsWithUndo);
  el.multiCheck.addEventListener('change', function () {
    plateBinder.setOptions({ touchTapMode: el.multiCheck.checked ? 'toggle' : 'replace' });
  });

  el.tplResetBtn.addEventListener('click', clearAllStandardsWithUndo);
  el.tplNavBtn.addEventListener('click', function () {
    var tpl = activeTemplate();
    if (tplStepIdx < tpl.concs.length) assignSelectedAsStandard(tpl.concs[tplStepIdx]);
  });
  el.tplSkipBtn.addEventListener('click', function () {
    var tpl = activeTemplate();
    if (tpl.concs.length) {
      tplStepIdx = (tplStepIdx + 1) % tpl.concs.length;
      renderTemplateUI();
    }
  });
  el.tplList.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-tpl-idx]');
    if (!btn) return;
    tplStepIdx = Number(btn.getAttribute('data-tpl-idx')) || 0;
    renderTemplateUI();
  });

  el.assignStdBtn.addEventListener('click', function () {
    if (plateSelection.size === 0) {
      setFieldError(el.assignStdConc, el.assignStdMsg, 'Select at least one well on the plate first.');
      return;
    }
    var val = labtoolsParseNumber(el.assignStdConc.value);
    if (!Number.isFinite(val) || val < 0) {
      setFieldError(el.assignStdConc, el.assignStdMsg, 'Enter a concentration of 0 or higher.');
      el.assignStdConc.focus();
      return;
    }
    setFieldError(el.assignStdConc, el.assignStdMsg, '');
    assignSelectedAsStandard(val);
    el.assignStdConc.value = '';
  });
  el.assignStdConc.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); el.assignStdBtn.click(); }
  });
  el.assignStdConc.addEventListener('input', function () {
    setFieldError(el.assignStdConc, el.assignStdMsg, '');
  });

  el.plateWellVolInput.addEventListener('input', function () {
    var n = labtoolsParseNumber(el.plateWellVolInput.value);
    if (Number.isFinite(n) && n > 0) {
      plateWellVolUL = n;
      runAnalysis();
      scheduleSave();
    }
  });

  el.assignSmpName.addEventListener('input', function () {
    setFieldError(el.assignSmpName, el.assignSmpMsg, '');
    updateSelectionUI();
  });
  el.assignSmpDf.addEventListener('input', function () {
    setFieldError(el.assignSmpDf, el.assignSmpMsg, '');
  });
  el.assignSmpName.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && plateSelection.size > 0) { e.preventDefault(); assignSelectedAsSample(); }
  });
  el.assignSmpDf.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && plateSelection.size > 0) { e.preventDefault(); assignSelectedAsSample(); }
  });
  el.assignSmpBtn.addEventListener('click', assignSelectedAsSample);

  // Document-level Delete/Backspace clears selected plate wells (respects defaultPrevented & inputs)
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented) return;
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    if (steps.current() !== 'layout' || plateSelection.size === 0) return;
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    e.preventDefault();
    clearSelectedWellsWithUndo();
  });

  // Results step — QC, standard exclusion, inline sample rename, exports, loading, print
  el.qcCvInput.addEventListener('input', function () {
    var n = labtoolsParseNumber(el.qcCvInput.value);
    if (Number.isFinite(n) && n > 0) {
      qcCvThr = n;
      runAnalysis();
      renderResults();
      scheduleSave();
    }
  });

  el.stdPointsTbody.addEventListener('change', function (e) {
    var cb = e.target.closest('input[type="checkbox"][data-std-key]');
    if (!cb) return;
    var key = cb.getAttribute('data-std-key');
    var exclude = !cb.checked;
    var minNeed = fitModel === 'quadratic' ? 3 : 2;
    if (exclude && lastResult && lastResult.pts.length <= minNeed) {
      cb.checked = true;
      labtoolsToast('Keep at least ' + minNeed + ' standards for a ' + fitModel + ' fit', { tone: 'warn' });
      return;
    }
    if (currentMode === 'manual') {
      var hit = findRowById(stdRows, key);
      if (hit) hit.row.excl = exclude;
    } else {
      if (exclude) plateExcl.add(key);
      else plateExcl.delete(key);
    }
    runAnalysis();
    renderResults();
    scheduleSave();
  });

  // Inline sample rename in Results table — syncs back to source rows or plate wells without losing focus
  el.resultsTbody.addEventListener('input', function (e) {
    var input = e.target.closest('input[data-res-idx]');
    if (!input || !lastResult) return;
    var idx = Number(input.getAttribute('data-res-idx'));
    var meta = activeSampleMeta[idx];
    var newName = input.value;
    if (!meta) return;

    if (meta.kind === 'manual' && smpRows[meta.rowIdx]) {
      smpRows[meta.rowIdx].name = newName;
      var srcInput = el.smpTbody.querySelector('tr[data-row-id="' + smpRows[meta.rowIdx].id + '"] [data-field="name"]');
      if (srcInput) srcInput.value = newName;
    } else if (meta.kind === 'plate' && meta.wells) {
      var trimmed = newName.trim() || '—';
      meta.wells.forEach(function (w) {
        if (plateAssigns[w] && plateAssigns[w].type === 'smp') {
          plateAssigns[w].name = trimmed;
        }
      });
      updatePlateCells();
    }

    if (lastResult.sampleResults[idx]) {
      lastResult.sampleResults[idx].name = newName.trim() || '—';
    }
    renderLoadingCalculator(lastResult);
    scheduleSave();
  });

  el.exportSvgBtn.addEventListener('click', function () {
    if (!lastResult) return;
    labtoolsExportSvg(el.chartSvg, 'bca-standard-curve.svg');
  });
  el.exportPngBtn.addEventListener('click', function () {
    if (!lastResult) return;
    labtoolsExportPng(el.chartSvg, 'bca-standard-curve.png', { scale: 2 }).catch(function (err) {
      console.error('PNG export failed:', err);
      labtoolsToast('Could not export PNG: ' + (err && err.message ? err.message : err), { tone: 'danger' });
    });
  });

  el.exportCsvBtn.addEventListener('click', function () {
    if (!lastResult) {
      labtoolsToast('Nothing to export yet', { tone: 'info' });
      return;
    }
    var rows = C.csvRows(lastResult, concUnit);
    var csv = labtoolsToCsv(rows, { eol: '\n' });
    labtoolsDownloadText('bca-assay-results.csv', csv, 'text/csv;charset=utf-8');
  });

  labtoolsCopyButton(el.copyBtn, function () {
    if (!lastResult) return '';
    return C.tsv(lastResult, concUnit);
  });

  el.loadTargetMass.addEventListener('input', function () {
    if (lastResult) renderLoadingCalculator(lastResult);
    scheduleSave();
  });
  el.loadTargetVol.addEventListener('input', function () {
    if (lastResult) renderLoadingCalculator(lastResult);
    scheduleSave();
  });
  el.printBtn.addEventListener('click', function () {
    if (!lastResult) return;
    renderLoadingCalculator(lastResult);
    window.print();
  });

  window.addEventListener('pagehide', function () { scheduleSave.flush(); });

  // ── Explicit test-contract globals ────────────────────────────────────────

  window.switchMode = switchMode;
  window.parsePlate = parsePlate;

  // ── Initial boot ──────────────────────────────────────────────────────────

  if (!restoreSavedStates()) {
    switchMode('raw');
  }
})();

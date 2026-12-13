/**
 * qPCR Analysis v2 — 5-step UI controller (Import → Annotate → QC → Results → Report).
 *
 * All statistical calculations, parsers, QC checks, MIQE checks and CSV/TSV exports
 * live in tools/qpcr-analysis/qpcr-core.js (window.QpcrCore, D-16 frozen statistics).
 * This file owns DOM rendering, multi-plate selection (labtools-plate.js),
 * interactive SVG charts (labtools-chart.js), Workbench wiring and test hooks.
 */
(function () {
  'use strict';

  const C = window.QpcrCore;
  if (!C) {
    console.error('qpcr-analysis: QpcrCore failed to load');
    return;
  }

  const esc = window.labtoolsEscapeHtml;
  const PALETTE = window.LABTOOLS_PALETTE;
  const LEGACY_LS_KEY = 'labtools-qpcr-v1';

  const $ = (id) => document.getElementById(id);

  // ── State ─────────────────────────────────────────────────────────────────
  let run = C.createRun();
  let seenFiles = [];
  let labelsDirty = false;
  let lastDd = null;

  const view = {
    plateDye: '',
    plateMode: 'call',        // 'call' | 'cq' | 'target' | 'sample' | 'welltype'
    touchMulti: false,
    fltDye: '',
    fltCall: '',
    fltSearch: '',
    sort: { col: 'well', dir: 1 },
    lastRowIdx: null,
    sumFilter: 'withcq',      // 'withcq' | 'named' | 'flagged' | 'all'
    sumSearch: '',
    ampSource: 'auto',        // 'auto' | 'pos' | 'all'
    ampScale: 'linear',       // 'linear' | 'log'
    ampGroupBy: 'sample',     // 'sample' | 'gene' | 'sampleGene' | 'call' | 'well'
    ampLayout: 'together',    // 'together' | 'separate'
    foldScale: 'log2',        // 'log2' | 'linear'
    prismMetric: 'fold',      // 'fold' | 'ddcq' | 'dcq'
  };

  /** Map plateId -> { svg, sel, binder, format, nRows, nCols } */
  const plateCtrls = new Map();

  let tabsCtrl = null;
  let dropzoneCtrl = null;
  // Workbench item loaded before any run exists (e.g. ?wbLoad from the qPCR
  // Plate Planner): kept here and applied right after the next import.
  let pendingWb = null;
  let segPlateMode = null;
  let segSumFilter = null;
  let segAmpSource = null;
  let segAmpScale = null;
  let segAmpLayout = null;
  let segFoldScale = null;

  /** Interactive threshold drag metadata for the overlay amplification chart. */
  let ampPlotGeom = null;
  let thrDragActive = false;

  // ── Color helpers (token-based, zero hard-coded colors) ───────────────────
  function cssToken(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function colorToHex(str, fallback) {
    const s = (str || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s;
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
    if (m) {
      return '#' + [1, 2, 3].map((i) => Math.max(0, Math.min(255, +m[i])).toString(16).padStart(2, '0')).join('');
    }
    return fallback;
  }

  function hexLerp(aHex, bHex, t) {
    const clampT = Math.max(0, Math.min(1, t));
    const pa = [parseInt(aHex.slice(1, 3), 16), parseInt(aHex.slice(3, 5), 16), parseInt(aHex.slice(5, 7), 16)];
    const pb = [parseInt(bHex.slice(1, 3), 16), parseInt(bHex.slice(3, 5), 16), parseInt(bHex.slice(5, 7), 16)];
    return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * clampT).toString(16).padStart(2, '0')).join('');
  }

  function themeHex(tokenName) {
    return colorToHex(cssToken(tokenName), '#888888');
  }

  function getThemeColors() {
    return {
      green: themeHex('--green'),
      greenDark: themeHex('--green-dark'),
      greenBg: themeHex('--green-bg'),
      borderSubtle: themeHex('--border-subtle'),
      surfaceSubtle: themeHex('--surface-subtle'),
      tagBg: themeHex('--tag-bg'),
    };
  }

  function wellTypeColor(cat, colors) {
    switch (cat) {
      case 'NTC': return PALETTE[3];
      case 'NRT': return PALETTE[1];
      case 'Standard': return PALETTE[0];
      case 'PTC': return PALETTE[2];
      default: return (colors && colors.tagBg) || themeHex('--tag-bg');
    }
  }

  function sortedSamples() {
    return C.uniq(run.records.map((r) => r.sampleName).filter(Boolean)).sort();
  }

  function targetColor(target) {
    const i = run.targets.indexOf(target);
    return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
  }

  function sampleColor(name, samples, colors) {
    if (!name) return (colors && colors.tagBg) || themeHex('--tag-bg');
    const list = samples || sortedSamples();
    const i = list.indexOf(name);
    return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
  }

  function groupColor(name, orderedGroups) {
    const groups = orderedGroups || Array.from(C.ddGroupMap(run).keys());
    const i = groups.indexOf(name);
    return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
  }

  function cqRange(dye) {
    const cqs = run.records.filter((r) => r.dye === dye && r.cq != null && !C.isExcluded(run, r)).map((r) => r.cq);
    if (!cqs.length) return null;
    return { min: Math.min(...cqs), max: Math.max(...cqs) };
  }

  function wellFill(r, range, colors, samples) {
    if (!r) return colors.surfaceSubtle;
    if (view.plateMode === 'call') {
      return r.call === '+' ? colors.green : (r.call === '-' ? colors.borderSubtle : colors.surfaceSubtle);
    }
    if (view.plateMode === 'target') {
      return r.cq != null ? targetColor(r.target) : colors.borderSubtle;
    }
    if (view.plateMode === 'sample') {
      return sampleColor(r.sampleName, samples, colors);
    }
    if (view.plateMode === 'welltype') {
      return wellTypeColor(C.wellTypeCat(r), colors);
    }
    // Cq gradient: low Cq = dark green, high Cq = pale green
    if (r.cq == null || !range) return colors.borderSubtle;
    const t = range.max === range.min ? 0 : (r.cq - range.min) / (range.max - range.min);
    return hexLerp(colors.greenDark, colors.greenBg, t);
  }

  function cqLabel(r) {
    if (!r) return '';
    if (view.plateMode === 'cq' && r.cq != null) return r.cq.toFixed(1);
    if (view.plateMode === 'call') return r.call || '';
    return '';
  }

  // ── Multi-plate selection helpers ─────────────────────────────────────────
  function getSelectedUids() {
    const out = [];
    for (const [plate, ctrl] of plateCtrls.entries()) {
      for (const id of ctrl.sel.values()) {
        out.push(plate + C.PSEP + id);
      }
    }
    return out;
  }

  function getSelectedSet() {
    return new Set(getSelectedUids());
  }

  function setSelectedUids(uids) {
    const byPlate = new Map();
    for (const plate of plateCtrls.keys()) byPlate.set(plate, []);
    for (const u of uids) {
      if (!run.wellsPresent.has(u)) continue;
      const idx = u.indexOf(C.PSEP);
      if (idx < 0) continue;
      const p = u.slice(0, idx);
      const w = u.slice(idx + C.PSEP.length);
      if (byPlate.has(p)) byPlate.get(p).push(w);
    }
    for (const [plate, ctrl] of plateCtrls.entries()) {
      ctrl.sel.set(byPlate.get(plate));
    }
    updateSelectionUI(true);
  }

  function addOrRemoveSelectedUids(uids, on) {
    const cur = getSelectedSet();
    for (const u of uids) {
      if (!run.wellsPresent.has(u)) continue;
      if (on) cur.add(u); else cur.delete(u);
    }
    setSelectedUids(cur);
  }

  function clearAllSelections() {
    for (const ctrl of plateCtrls.values()) ctrl.sel.clear();
    view.lastRowIdx = null;
    updateSelectionUI(true);
  }

  function destroyPlateCtrls() {
    for (const ctrl of plateCtrls.values()) {
      try { ctrl.binder.destroy(); } catch (_) { /* ignore */ }
    }
    plateCtrls.clear();
  }

  // ── File import ───────────────────────────────────────────────────────────
  function resetFilterControls() {
    view.fltDye = '';
    view.fltCall = '';
    view.fltSearch = '';
    view.sumSearch = '';
    view.sort = { col: 'well', dir: 1 };
    view.lastRowIdx = null;
    if ($('fltCall')) $('fltCall').value = '';
    if ($('fltSearch')) $('fltSearch').value = '';
    if ($('sumSearch')) $('sumSearch').value = '';
    if ($('assignSample')) $('assignSample').value = '';
    if ($('assignGroup')) $('assignGroup').value = '';
    if ($('assignGene')) $('assignGene').value = '';
    if ($('assignType')) $('assignType').value = '';
    if ($('assignHint')) $('assignHint').innerHTML = '';
    labtoolsSetStatus($('assignStatus'), '');
  }

  /** Build unified QC checklist items (core checks + efficiency sanity check). */
  function getQcItems(groupsIn) {
    const groups = groupsIn || C.buildGroups(run);
    const items = C.qcChecks(run, groups).slice();

    const effOut = [];
    const effFrac = [];
    for (const g of run.targets) {
      const info = C.effInfo(run, [g]);
      if (info.outOfRange) effOut.push(`${esc(g)} (E=${info.E.toFixed(2)})`);
      else if (info.format === 'fraction') effFrac.push(`${esc(g)} (E=${info.E.toFixed(3)})`);
    }
    if (effOut.length) {
      items.push({
        status: 'warn',
        name: 'PCR efficiency outside 50–120% (E 1.5–2.2)',
        detail: `${effOut.join(', ')} fall outside the plausible amplification efficiency range — inspect standard curves or exported efficiencies.`,
        tag: 'efficiency',
      });
    } else if (effFrac.length) {
      items.push({
        status: 'info',
        name: 'Fractional efficiency interpreted as E = 1 + f',
        detail: `Exported fractional efficiency detected for ${effFrac.join(', ')} and converted to amplification factor E.`,
        tag: 'efficiency',
      });
    }
    return items;
  }

  function showImportError(msg) {
    const el = $('importError');
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
    } else {
      el.hidden = false;
      el.textContent = msg;
    }
  }

  async function handleFiles(files) {
    showImportError('');
    const valid = Array.from(files || []).filter((f) => /\.(txt|csv)$/i.test(f.name) && !f.name.startsWith('._'));
    if (!valid.length) {
      showImportError('No .txt or .csv files found. Export the run as tab-separated text from the Agilent software.');
      return;
    }

    const decoded = [];
    for (const f of valid) {
      try {
        const buf = await labtoolsReadFileAsArrayBuffer(f);
        decoded.push({ name: f.name, text: labtoolsDecodeText(buf) });
      } catch (_) {
        decoded.push({ name: f.name, text: null });
      }
    }

    const types = decoded.map((d) => ({ name: d.name, type: d.text == null ? 'unknown' : C.detectType(d.text), text: d.text }));
    const hasTabular = types.some((t) => t.type === 'tabular');

    // Companion-file merge when a run is already loaded and no new Tabular Results file was dropped
    if (!hasTabular && run.records.length > 0 && types.some((t) => t.type !== 'unknown')) {
      let mergedCount = 0;
      const singlePlate = run.plates.length === 1;
      for (const item of types) {
        if (item.type === 'platelayout') {
          C.applyLayoutMaps(run, C.parsePlateLayout(item.text));
          C.applyWellTypes(run);
          C.applySampleNames(run);
          C.applyTargetNames(run);
          C.recomputeTargets(run);
          labelsDirty = true;
          mergedCount++;
        } else if (item.type === 'amplification' && singlePlate) {
          const amp = C.parseAmplification(item.text);
          for (const r of run.records) {
            const k = r.wellLabel + '|' + r.dye;
            if (amp.has(k)) r.series = amp.get(k);
          }
          mergedCount++;
        } else if (item.type === 'platesetup') {
          const setup = C.parsePlateSetup(item.text);
          for (const r of run.records) {
            if (!run.sampleByWell[r.well] && setup.has(r.wellLabel)) {
              const nm = setup.get(r.wellLabel).sampleName || '';
              if (nm) run.sampleByWell[r.well] = nm;
            }
          }
          C.applySampleNames(run);
          mergedCount++;
        } else if (item.type === 'thermal') {
          run.thermal = C.parseThermal(item.text);
          mergedCount++;
        } else if (item.type === 'notes') {
          run.notes = C.parseNotes(item.text);
          mergedCount++;
        }
      }
      seenFiles = seenFiles.concat(types.map((t) => ({ name: t.name, type: t.type })));
      renderFileList();
      if (mergedCount > 0) {
        C.syncDdDefaults(run);
        renderAll();
        labtoolsToast(`Merged ${mergedCount} companion file${mergedCount === 1 ? '' : 's'} into current run`, { tone: 'success' });
      } else if (!singlePlate && types.some((t) => t.type === 'amplification')) {
        showImportError('Amplification Plots can only be overlaid onto single-plate runs.');
      }
      return;
    }

    const res = C.parseFiles(decoded);
    seenFiles = res.seen;
    renderFileList();

    if (res.error || !res.run) {
      showImportError(res.error || 'Could not parse the selected files.');
      return;
    }

    run = res.run;
    labelsDirty = false;
    view.plateDye = C.bestDye(run);
    resetFilterControls();
    C.syncDdDefaults(run);

    dropzoneCtrl.setLoaded(`Loaded: ${run.expName || 'qPCR run'} (${run.wellsPresent.size} wells · click or drop to replace or add companion files)`);

    rebuildPlateContainers();
    renderAll();
    updateStepStates();
    applyPendingWorkbench();

    // Auto-advance to Annotate on interactive import
    tabsCtrl.select('annotate');
  }

  function resetRun() {
    run = C.createRun();
    seenFiles = [];
    labelsDirty = false;
    lastDd = null;
    view.plateDye = '';
    resetFilterControls();
    destroyPlateCtrls();
    $('plateGrid').innerHTML = '';
    $('fileList').innerHTML = '';
    $('fileListWrap').hidden = true;
    $('runSummaryCard').hidden = true;
    $('runHeader').hidden = true;
    $('btnClearRun').disabled = true;
    showImportError('');
    if (dropzoneCtrl) dropzoneCtrl.reset();
    updateStepStates();
    tabsCtrl.select('import', { force: true });
    labtoolsToast('Run cleared', { tone: 'info' });
  }

  // ── Workflow step & sticky run header state ───────────────────────────────
  function updateStepStates() {
    const loaded = run.records.length > 0;
    tabsCtrl.setDone('import', loaded);
    tabsCtrl.setDisabled('annotate', !loaded);
    tabsCtrl.setDisabled('qc', !loaded);
    tabsCtrl.setDisabled('results', !loaded);
    tabsCtrl.setDisabled('report', !loaded);
    $('btnClearRun').disabled = !loaded;

    if (!loaded) {
      tabsCtrl.setDone('annotate', false);
      tabsCtrl.setDone('qc', false);
      tabsCtrl.setDone('results', false);
      return;
    }

    const hasNamed = C.namedSamples(run).length > 0 && run.targets.length >= 2;
    tabsCtrl.setDone('annotate', hasNamed);

    const verdict = C.qcVerdict(getQcItems());
    tabsCtrl.setDone('qc', verdict === 'pass');

    const ready = !C.ddGateMessage(run);
    tabsCtrl.setDone('results', ready);
  }

  function renderRunHeader() {
    const hdr = $('runHeader');
    if (!run.records.length) {
      hdr.hidden = true;
      return;
    }
    hdr.hidden = false;
    $('runExpName').textContent = run.expName || 'Untitled run';
    const plateText = run.plates.length > 1 ? `${run.plates.length} plates` : '1 plate';
    $('runMeta').textContent = `${plateText} · ${run.wellsPresent.size} wells · ${run.dyes.join(', ') || '—'}`;

    const qcItems = getQcItems();
    const verdict = C.qcVerdict(qcItems);
    const pill = $('runQcPill');
    pill.className = 'qp-qc-pill lt-badge ' + (
      verdict === 'pass' ? 'lt-badge-green'
        : verdict === 'warn' ? 'lt-badge-yellow'
          : verdict === 'fail' ? 'lt-badge-red' : 'lt-badge-default'
    );
    pill.textContent = verdict === 'pass' ? '✓ QC Pass'
      : verdict === 'warn' ? '⚠ QC Warnings'
        : verdict === 'fail' ? '✕ QC Fail' : 'QC —';

    const exPill = $('runExclPill');
    if (run.excluded.size > 0) {
      exPill.hidden = false;
      exPill.textContent = `${run.excluded.size} excluded`;
    } else {
      exPill.hidden = true;
    }

    $('runDirtyPill').hidden = !labelsDirty;
  }

  // ── Step 1: File list & Run summary ───────────────────────────────────────
  function renderFileList() {
    const wrap = $('fileListWrap');
    const list = $('fileList');
    if (!seenFiles.length) {
      wrap.hidden = true;
      list.innerHTML = '';
      return;
    }
    wrap.hidden = false;
    list.innerHTML = seenFiles.map((f) => {
      const ok = f.type !== 'unknown';
      const badge = ok ? 'lt-badge-green' : 'lt-badge-default';
      return `<div class="qp-file-row"><span aria-hidden="true">📄</span>` +
        `<span class="qp-file-name">${esc(f.name)}</span>` +
        `<span class="lt-badge ${badge}">${esc(C.FILE_LABELS[f.type] || 'Unknown')}</span></div>`;
    }).join('');
  }

  function renderSummary() {
    const card = $('runSummaryCard');
    if (!run.records.length) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const wells = run.wellsPresent.size;
    const posDye = run.records.filter((r) => r.dye === view.plateDye && r.call === '+' && !C.isExcluded(run, r)).length;
    $('runSummarySub').textContent = run.plates.length > 1
      ? `${run.plates.length} plates combined: ${run.plates.join(', ')}`
      : (run.expName || 'Loaded single-plate run');

    const stats = [
      { label: 'Wells', value: String(wells), sub: `${run.dyes.length} dye${run.dyes.length === 1 ? '' : 's'} (${run.dyes.join(', ')})` },
      { label: `Positive (${view.plateDye || '—'})`, value: `${posDye}`, sub: `of ${wells} wells` },
      { label: 'Targets', value: String(run.targets.length), sub: run.targets.join(', ') || '—' },
      { label: 'Named samples', value: String(C.namedSamples(run).length), sub: `${C.ddGroupMap(run).size} group${C.ddGroupMap(run).size === 1 ? '' : 's'}` },
    ];
    if (run.thermal && run.thermal.summary) {
      stats.push({ label: 'Thermal profile', value: run.thermal.maxCycle ? `${run.thermal.maxCycle} cycles` : '—', sub: run.thermal.summary });
    }
    if (run.notes) {
      stats.push({ label: 'Notes', value: 'Present', sub: run.notes });
    }

    $('summaryGrid').innerHTML = stats.map((st) =>
      `<div class="lt-stat"><div class="lt-stat-label">${esc(st.label)}</div>` +
      `<div class="lt-stat-value">${esc(st.value)}</div>` +
      `<div class="lt-stat-sub">${esc(st.sub)}</div></div>`
    ).join('');

    const contam = C.uniq(run.records.filter((r) => !C.isExcluded(run, r) && C.CONTAM_RE.test(r.wellType || '') && (r.call === '+' || !C.cqIsND(run, r.cq))).map((r) => r.well)).length;
    const alertEl = $('importContamAlert');
    if (contam > 0) {
      alertEl.hidden = false;
      alertEl.innerHTML = `<div class="lt-alert-title">Possible contamination detected</div>` +
        `${contam} NTC/NRT well${contam === 1 ? '' : 's'} amplified. Inspect Step 3 (QC) before interpreting results.`;
    } else {
      alertEl.hidden = true;
      alertEl.textContent = '';
    }
  }

  // ── Step 2: Plate map (labtools-plate.js) ─────────────────────────────────
  function renderDyeSelects() {
    const opts = run.dyes.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    $('plateDye').innerHTML = opts;
    $('plateDye').value = view.plateDye;
    $('ampDye').innerHTML = opts;
    $('ampDye').value = view.plateDye;
    $('fltDye').innerHTML = `<option value="">All</option>` + opts;
    $('fltDye').value = view.fltDye;
    $('assignGeneDyeHint').textContent = view.plateDye ? `(${view.plateDye})` : 'for active dye';
  }

  function rebuildPlateContainers() {
    destroyPlateCtrls();
    const grid = $('plateGrid');
    grid.innerHTML = '';
    const multi = run.plates.length > 1;

    for (const plate of run.plates) {
      const plateRecs = run.records.filter((r) => r.plate === plate);
      const nRows = Math.max(8, ...plateRecs.map((r) => r.row + 1));
      const nCols = Math.max(12, ...plateRecs.map((r) => r.colIdx + 1));
      const format = labtoolsPlateFormat({ rows: nRows, cols: nCols });

      const cell = document.createElement('div');
      cell.className = 'qp-plate-cell';

      let titleEl = null;
      if (multi) {
        titleEl = document.createElement('div');
        titleEl.className = 'qp-plate-title';
        cell.appendChild(titleEl);
      }

      const scroll = document.createElement('div');
      scroll.className = 'qp-plate-scroll';

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'qp-plate-svg');
      svg.setAttribute('role', 'grid');
      svg.setAttribute('aria-multiselectable', 'true');
      svg.setAttribute('aria-label', `${plate} (${nRows}×${nCols} plate)`);
      svg.setAttribute('data-plate', plate);
      scroll.appendChild(svg);
      cell.appendChild(scroll);
      grid.appendChild(cell);

      const sel = labtoolsWellSelection({
        format,
        isSelectable: (wellId) => run.wellsPresent.has(plate + C.PSEP + wellId),
        onChange: (_values, evt) => {
          // Multi-plate coordination: plain non-additive click clears other plates
          if (evt && evt.source !== 'api' && !evt.additive) {
            for (const [otherPlate, otherCtrl] of plateCtrls.entries()) {
              if (otherPlate !== plate && otherCtrl.sel.size > 0) {
                otherCtrl.sel.clear();
              }
            }
          }
          updateSelectionUI(false);
        },
      });

      const binder = labtoolsBindPlateSelection(svg, {
        selection: sel,
        touchTapMode: view.touchMulti ? 'toggle' : 'replace',
        wellLabel: (wellId) => {
          const uid = plate + C.PSEP + wellId;
          const r = run.byKey.get(uid + '|' + view.plateDye);
          if (!r) return wellId;
          const parts = [wellId];
          if (r.sampleName) parts.push(r.sampleName);
          if (r.target) parts.push(r.target);
          parts.push(r.cq != null ? `Cq ${r.cq.toFixed(2)}` : 'No Cq');
          if (C.isExcluded(run, r)) parts.push('excluded');
          return parts.join(', ');
        },
        onGestureEnd: () => {
          renderAmpChart();
        },
      });

      plateCtrls.set(plate, { svg, titleEl, sel, binder, format, nRows, nCols });
    }
  }

  function renderPlates() {
    const range = cqRange(view.plateDye);
    const colors = getThemeColors();
    const samples = sortedSamples();
    const ML = 26, MT = 22, pitch = 34, rad = 13;

    for (const [plate, ctrl] of plateCtrls.entries()) {
      const { svg, titleEl, nRows, nCols } = ctrl;
      const W = ML + nCols * pitch + 8;
      const H = MT + nRows * pitch + 8;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

      if (titleEl) {
        const pos = run.records.filter((r) => r.plate === plate && r.dye === view.plateDye && r.call === '+' && !C.isExcluded(run, r)).length;
        titleEl.innerHTML = `<span>${esc(plate)}</span><span class="lt-badge lt-badge-green">${pos} +</span>`;
      }

      const recs = run.records.filter((r) => r.plate === plate && r.dye === view.plateDye);
      const byLabel = new Map(recs.map((r) => [r.wellLabel, r]));

      let s = '<g role="row">';
      for (let c = 0; c < nCols; c++) {
        const x = ML + c * pitch + pitch / 2;
        s += `<text class="qp-plate-header" role="columnheader" data-col-header="${c}" x="${x}" y="${MT - 7}" text-anchor="middle">${c + 1}</text>`;
      }
      s += '</g>';

      for (let row = 0; row < nRows; row++) {
        const rowLetter = labtoolsRowLabel(row);
        const y = MT + row * pitch + pitch / 2;
        s += '<g role="row">';
        s += `<text class="qp-plate-header" role="rowheader" data-row-header="${row}" x="${ML - 9}" y="${y + 4}" text-anchor="middle">${rowLetter}</text>`;
        for (let c = 0; c < nCols; c++) {
          const label = labtoolsWellId(row, c);
          const cx = ML + c * pitch + pitch / 2;
          const cy = MT + row * pitch + pitch / 2;
          const r = byLabel.get(label);
          const fill = wellFill(r, range, colors, samples);
          const ex = r && C.isExcluded(run, r);
          const txt = cqLabel(r);
          const txtFill = labtoolsContrastText(fill);
          const tip = r
            ? `${plate} · ${label}${r.sampleName ? ' · ' + r.sampleName : ''} · ${view.plateDye} · ${r.target}${r.wellType ? ' · ' + r.wellType : ''}${ex ? ' (EXCLUDED)' : ''}\nCq: ${r.cq != null ? r.cq.toFixed(2) : 'No Cq'} · Call: ${r.call || '—'}`
            : label;
          const cls = `qp-well${r ? '' : ' is-empty'}${ex ? ' is-excluded' : ''}`;
          s += `<g class="${cls}" role="gridcell" data-well="${label}">`;
          s += `<title>${esc(tip)}</title>`;
          s += `<circle class="qp-well-circle" cx="${cx}" cy="${cy}" r="${rad}" fill="${fill}"/>`;
          s += `<circle class="qp-well-halo" cx="${cx}" cy="${cy}" r="${rad + 1.5}"/>`;
          s += `<circle class="qp-well-ring" cx="${cx}" cy="${cy}" r="${rad + 2.2}"/>`;
          if (ex) {
            s += `<line class="qp-well-slash" x1="${cx - 8}" y1="${cy + 8}" x2="${cx + 8}" y2="${cy - 8}"/>`;
          }
          if (txt) {
            s += `<text class="qp-well-txt" x="${cx}" y="${cy + 3}" text-anchor="middle" fill="${txtFill}">${esc(txt)}</text>`;
          }
          s += '</g>';
        }
        s += '</g>';
      }

      svg.innerHTML = s;
      ctrl.binder.refresh();
    }

    renderPlateLegend(range);
  }

  function renderPlateLegend(range) {
    const wrap = $('plateLegend');
    const swatch = (color, label) =>
      `<span class="qp-legend-item"><span class="lt-swatch" style="--swatch:${color}"></span>${esc(label)}</span>`;

    if (view.plateMode === 'call') {
      wrap.innerHTML = swatch(themeHex('--green'), 'Positive (+)') + swatch(themeHex('--border-subtle'), 'Negative (−)');
    } else if (view.plateMode === 'cq') {
      if (!range) {
        wrap.innerHTML = '<span>No Cq values for this dye.</span>';
      } else {
        wrap.innerHTML = `<span class="qp-legend-item">Cq ${range.min.toFixed(1)}<span class="qp-legend-gradient"></span>${range.max.toFixed(1)}</span>` +
          swatch(themeHex('--border-subtle'), 'No Cq');
      }
    } else if (view.plateMode === 'sample') {
      const samples = sortedSamples();
      if (!samples.length) {
        wrap.innerHTML = '<span>No samples named yet — select wells and apply labels below.</span>';
      } else {
        wrap.innerHTML = samples.slice(0, 18).map((n) => swatch(sampleColor(n), n)).join('') +
          (samples.length > 18 ? `<span class="lt-muted">+${samples.length - 18} more</span>` : '') +
          swatch(themeHex('--tag-bg'), 'Unassigned');
      }
    } else if (view.plateMode === 'welltype') {
      const cats = C.uniq(run.records.filter((r) => r.dye === view.plateDye).map(C.wellTypeCat));
      wrap.innerHTML = cats.map((cat) => swatch(wellTypeColor(cat), cat)).join('');
    } else {
      wrap.innerHTML = run.targets.map((t) => swatch(targetColor(t), t)).join('');
    }
  }

  function updateSelectionUI(redrawChart) {
    const n = getSelectedUids().length;
    $('selCount').innerHTML = `<strong>${n}</strong> well${n === 1 ? '' : 's'} selected`;
    $('bulkAssignBar').classList.toggle('has-sel', n > 0);
    $('btnBulkApply').disabled = n === 0;
    $('btnBulkClear').disabled = n === 0;
    $('btnSelNone').disabled = n === 0;
    syncTableRowSelection();
    if (redrawChart) renderAmpChart();
  }

  function updateAssignDatalists() {
    $('sampleNameList').innerHTML = sortedSamples().map((n) => `<option value="${esc(n)}"></option>`).join('');
    $('groupNameList').innerHTML = Array.from(C.ddGroupMap(run).keys()).sort().map((n) => `<option value="${esc(n)}"></option>`).join('');
    $('geneNameList').innerHTML = run.targets.slice().sort().map((n) => `<option value="${esc(n)}"></option>`).join('');
  }

  function updateAssignHint() {
    const val = $('assignSample').value.trim();
    const el = $('assignHint');
    if (!val) {
      el.innerHTML = '';
      return;
    }
    const hint = C.annotationHint(val);
    const rep = hint.bioRep != null ? ` · Bio rep #${esc(String(hint.bioRep))}` : '';
    el.innerHTML = `<span class="qp-parsed-chip">Parsed → Group: ${esc(hint.group || val)}${rep}</span>`;
  }

  function applyBulkAssignment() {
    const uids = getSelectedUids();
    if (!uids.length) return;
    const sample = $('assignSample').value.trim();
    const group = $('assignGroup').value.trim();
    const gene = $('assignGene').value.trim();
    const wtype = $('assignType').value;

    let changed = false;
    if (sample) { C.assignLabels(run, uids, 'sample', sample, view.plateDye); changed = true; }
    if (group) { C.assignLabels(run, uids, 'group', group, view.plateDye); changed = true; }
    if (gene) { C.assignLabels(run, uids, 'target', gene, view.plateDye); changed = true; }
    if (wtype === '__reset__') { C.assignLabels(run, uids, 'type', '', view.plateDye); changed = true; }
    else if (wtype) { C.assignLabels(run, uids, 'type', wtype, view.plateDye); changed = true; }

    if (!changed) {
      labtoolsSetStatus($('assignStatus'), 'Enter at least one field (Sample, Group, Gene or Well type) to apply.', 'warn');
      return;
    }

    labelsDirty = true;
    C.syncDdDefaults(run);
    renderAll();
    labtoolsSetStatus($('assignStatus'), `Updated ${uids.length} well${uids.length === 1 ? '' : 's'}`, 'success');
    $('assignType').value = '';
  }

  function clearSelectedLabels() {
    const uids = getSelectedUids();
    if (!uids.length) return;
    C.assignLabels(run, uids, 'sample', '', view.plateDye);
    C.assignLabels(run, uids, 'group', '', view.plateDye);
    C.assignLabels(run, uids, 'target', '', view.plateDye);
    labelsDirty = true;
    C.syncDdDefaults(run);
    renderAll();
    labtoolsSetStatus($('assignStatus'), `Cleared labels on ${uids.length} well${uids.length === 1 ? '' : 's'}`, 'info');
  }

  // ── Step 2: Editable Wells Table ──────────────────────────────────────────
  function getFilteredRows() {
    let rows = C.filterSortRows(run, { dye: view.fltDye, call: view.fltCall, sort: view.sort });
    const q = view.fltSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) =>
        r.wellLabel.toLowerCase().includes(q) ||
        (r.sampleName || '').toLowerCase().includes(q) ||
        (r.target || '').toLowerCase().includes(q) ||
        (r.plate || '').toLowerCase().includes(q) ||
        (r.wellType || '').toLowerCase().includes(q)
      );
    }
    return rows;
  }

  function parsedChipHtml(wellUid, sampleName) {
    const ov = run.userGroup[wellUid];
    if (ov) {
      return `<span class="qp-parsed-chip qp-parsed-chip--override" title="Explicit group override">Group: ${esc(ov)}</span>`;
    }
    if (!sampleName) return '<span class="lt-muted">—</span>';
    const h = C.annotationHint(sampleName);
    const rep = h.bioRep != null ? ` #${esc(String(h.bioRep))}` : '';
    return `<span class="qp-parsed-chip" title="Parsed from sample name">${esc(h.group || sampleName)}${rep}</span>`;
  }

  function renderWellsTable() {
    const rows = getFilteredRows();
    const selSet = getSelectedSet();
    const multi = run.plates.length > 1;
    const outliers = C.outlierKeys(run);

    $('wellsTableCount').textContent = rows.length === run.records.length
      ? `${rows.length}`
      : `${rows.length} / ${run.records.length}`;

    const cols = [
      ...(multi ? [{ key: 'plate', label: 'Plate', num: false }] : []),
      { key: 'well', label: 'Well', num: false },
      { key: 'sampleName', label: 'Sample', num: false },
      { key: '_parsed', label: 'Group / Rep', num: false, nosort: true },
      { key: 'target', label: 'Target', num: false },
      { key: 'wellType', label: 'Type', num: false },
      { key: 'dye', label: 'Dye', num: false },
      { key: 'cq', label: 'Cq', num: true },
      { key: 'call', label: 'Call', num: false },
      { key: 'eff', label: 'Eff %', num: true },
      { key: '_act', label: 'QC', num: false, nosort: true },
    ];

    const allSel = rows.length > 0 && rows.every((r) => selSet.has(r.well));
    $('resHead').innerHTML = `<th class="qp-chk-col"><input type="checkbox" id="chkAllRows" aria-label="Select all visible rows"${allSel ? ' checked' : ''}></th>` +
      cols.map((c) => {
        if (c.nosort) return `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`;
        const active = view.sort.col === c.key;
        const ariaSort = active ? (view.sort.dir > 0 ? 'ascending' : 'descending') : 'none';
        const ind = active ? `<span class="qp-sort-ind" aria-hidden="true">${view.sort.dir > 0 ? '▲' : '▼'}</span>` : '';
        return `<th class="qp-sort-th${c.num ? ' num' : ''}" data-sort="${esc(c.key)}" aria-sort="${ariaSort}">` +
          `<button type="button" class="qp-sort-btn">${esc(c.label)}${ind}</button></th>`;
      }).join('');

    if (!rows.length) {
      $('resBody').innerHTML = `<tr><td colspan="${cols.length + 1}" class="lt-muted">No wells match the current filter.</td></tr>`;
      return;
    }

    $('resBody').innerHTML = rows.map((r, i) => {
      const key = C.recKey(r);
      const ex = C.isExcluded(run, r);
      const isSel = selSet.has(r.well);
      const isOut = !ex && r.cq != null && outliers.has(key);
      const trCls = [
        isSel ? 'is-selected' : '',
        ex ? 'is-excluded' : '',
        isOut ? 'is-warn' : '',
      ].filter(Boolean).join(' ');

      const cqText = r.cq == null ? '—' : (r.cq > run.lodCutoff ? `${r.cq.toFixed(2)} (n.d.)` : r.cq.toFixed(2));
      const callCls = r.call === '+' ? 'qp-call-pos' : 'qp-call-neg';
      const actionBtn = ex
        ? `<button class="lt-btn lt-btn-secondary qp-btn-mini" type="button" data-action="include" data-key="${esc(key)}">Include</button>`
        : `<button class="lt-btn lt-btn-ghost qp-btn-mini" type="button" data-action="exclude" data-key="${esc(key)}">Exclude</button>`;

      return `<tr class="${trCls}" data-well="${esc(r.well)}" data-rec-key="${esc(key)}">` +
        `<td class="qp-chk-col"><input type="checkbox" class="qp-row-chk" data-well="${esc(r.well)}" data-idx="${i}" aria-label="Select well ${esc(r.wellLabel)}"${isSel ? ' checked' : ''}></td>` +
        (multi ? `<td>${esc(r.plate)}</td>` : '') +
        `<td class="lt-mono">${esc(r.wellLabel)}</td>` +
        `<td><input class="lt-table-input qp-sample-input" type="text" data-well="${esc(r.well)}" value="${esc(r.sampleName)}" placeholder="—" aria-label="Sample name for ${esc(r.wellLabel)}" /></td>` +
        `<td class="qp-parsed-cell" data-well="${esc(r.well)}">${parsedChipHtml(r.well, r.sampleName)}</td>` +
        `<td>${esc(r.target) || '—'}</td>` +
        `<td>${esc(r.wellType) || '—'}</td>` +
        `<td>${esc(r.dye) || '—'}</td>` +
        `<td class="num${isOut ? ' qp-outlier-cell' : ''}"${isOut ? ' title="Flagged replicate outlier"' : ''}>${esc(cqText)}${isOut ? ' ⚠' : ''}</td>` +
        `<td class="${callCls}">${esc(r.call || '—')}</td>` +
        `<td class="num">${r.eff != null ? r.eff.toFixed(1) : '—'}</td>` +
        `<td>${actionBtn}</td>` +
        `</tr>`;
    }).join('');
  }

  function syncTableRowSelection() {
    const selSet = getSelectedSet();
    const checks = $('resBody').querySelectorAll('.qp-row-chk');
    let allChecked = checks.length > 0;
    checks.forEach((chk) => {
      const on = selSet.has(chk.dataset.well);
      chk.checked = on;
      const tr = chk.closest('tr');
      if (tr) tr.classList.toggle('is-selected', on);
      if (!on) allChecked = false;
    });
    const allBox = $('chkAllRows');
    if (allBox) allBox.checked = allChecked;
  }

  /** Lightweight refresh after inline table sample edit — keeps DOM & input focus intact. */
  function afterInlineSampleEdit(wellUid, newName, sourceInput) {
    labelsDirty = true;
    C.setSample(run, wellUid, newName);
    C.syncDdDefaults(run);
    // Sync any sibling dye rows for the same well without rebuilding tbody
    $('resBody').querySelectorAll('.qp-sample-input').forEach((inp) => {
      if (inp !== sourceInput && inp.dataset.well === wellUid) inp.value = newName.trim();
    });
    $('resBody').querySelectorAll('.qp-parsed-cell').forEach((cell) => {
      if (cell.dataset.well === wellUid) cell.innerHTML = parsedChipHtml(wellUid, newName.trim());
    });
    renderRunHeader();
    renderSummary();
    renderPlates();
    updateAssignDatalists();
    renderStep3Qc();
    renderStep4Results();
    renderStep5Report();
    updateStepStates();
  }

  // ── Step 3: QC, Replicate Summary, Curves, Standard Curve ─────────────────
  const QC_ICONS = { pass: '✓', warn: '△', fail: '✕', na: '–', info: 'ⓘ' };

  function renderChecklistHtml(items) {
    return items.map((it) => {
      const cls = `qp-qc-item is-${it.status || 'na'}`;
      const displayTag = it.tag === 'v2' ? 'manual' : it.tag;
      const tag = displayTag ? `<span class="lt-badge lt-badge-default">${esc(displayTag)}</span>` : '';
      return `<div class="${cls}">` +
        `<span class="qp-qc-ico" aria-hidden="true">${QC_ICONS[it.status] || '–'}</span>` +
        `<div class="qp-qc-body">` +
          `<div class="qp-qc-head"><span class="qp-qc-name">${esc(it.name)}</span>${tag}</div>` +
          `<div class="qp-qc-detail">${it.detail}</div>` +
        `</div></div>`;
    }).join('');
  }

  function renderQcVerdictAndChecks() {
    const items = getQcItems();

    const verdict = C.qcVerdict(items);
    const hero = $('qcVerdictHero');
    hero.className = 'lt-result-hero ' + (
      verdict === 'pass' ? 'is-good'
        : verdict === 'warn' ? 'is-warn'
          : verdict === 'fail' ? 'is-bad' : 'is-muted'
    );

    const nPass = items.filter((i) => i.status === 'pass').length;
    const nWarn = items.filter((i) => i.status === 'warn').length;
    const nFail = items.filter((i) => i.status === 'fail').length;

    $('qcVerdictTitle').textContent = verdict === 'pass' ? 'Run looks good'
      : verdict === 'warn' ? 'Review warnings before proceeding'
        : verdict === 'fail' ? 'QC failed — check contamination / design'
          : 'No checks evaluated yet';

    const exclPart = run.excluded.size ? ` · ${run.excluded.size} excluded well${run.excluded.size === 1 ? '' : 's'}` : '';
    $('qcVerdictSub').textContent = `${nPass} passed · ${nWarn} warning${nWarn === 1 ? '' : 's'} · ${nFail} failed${exclPart}`;

    $('btnRestoreExcluded').hidden = run.excluded.size === 0;
    $('qcThrInput').value = String(run.qcSdThr);
    $('lodInput').value = String(run.lodCutoff);
    $('qcPanel').innerHTML = renderChecklistHtml(items);
  }

  function renderReplicateSummary() {
    const groupsMap = C.buildGroups(run);
    const outliers = C.outlierKeys(run, groupsMap);
    const all = Array.from(groupsMap.values())
      .sort((a, b) => a.sample.localeCompare(b.sample) || a.target.localeCompare(b.target));

    const hasNamed = (g) => g.recs.some((r) => r.sampleName) || g.excludedRecs.some((r) => r.sampleName);
    const q = view.sumSearch.trim().toLowerCase();

    const filtered = all.filter((g) => {
      if (view.sumFilter === 'withcq' && g.meanCq == null && !g.excludedRecs.length) return false;
      if (view.sumFilter === 'named' && !hasNamed(g)) return false;
      if (view.sumFilter === 'flagged' && !(g.sdCq != null && g.sdCq > run.qcSdThr) && !g.excludedRecs.length) return false;
      if (q && !(g.sample.toLowerCase().includes(q) || (g.target || '').toLowerCase().includes(q))) return false;
      return true;
    });

    $('sumCount').textContent = filtered.length === all.length
      ? `${all.length} groups`
      : `${filtered.length} of ${all.length}`;

    if (!filtered.length) {
      $('sumBody').innerHTML = `<tr><td colspan="9" class="lt-muted">${all.length ? 'No replicate groups match the current filter.' : 'No data.'}</td></tr>`;
      return;
    }

    const rowHtml = [];
    for (const g of filtered) {
      const flag = g.sdCq != null && g.sdCq > run.qcSdThr;
      const cv = (g.sdCq != null && g.meanCq) ? (g.sdCq / g.meanCq * 100) : null;
      const outRec = g.recs.find((r) => outliers.has(C.recKey(r)));

      if (g.recs.length > 0) {
        const wellTags = g.recs.map((r) => {
          const k = C.recKey(r);
          const isOut = outliers.has(k);
          const cqStr = r.cq == null ? 'n.d.' : (r.cq > run.lodCutoff ? `${r.cq.toFixed(2)} n.d.` : r.cq.toFixed(2));
          return `<span class="qp-well-tag${isOut ? ' qp-well-tag--outlier' : ''}">` +
            `${esc(r.wellLabel)} (${cqStr})` +
            `<button class="lt-btn lt-btn-ghost qp-btn-mini" type="button" data-action="exclude" data-key="${esc(k)}" aria-label="Exclude well ${esc(r.wellLabel)}" title="Exclude ${esc(r.wellLabel)}">×</button>` +
            `</span>`;
        }).join('');

        const outlierAction = outRec
          ? `<button class="lt-btn lt-btn-danger qp-btn-mini" type="button" data-action="exclude" data-key="${esc(C.recKey(outRec))}">Exclude ${esc(outRec.wellLabel)}</button>`
          : '';

        rowHtml.push(
          `<tr class="${flag ? 'is-warn' : ''}">` +
          `<td>${esc(g.sample)}</td>` +
          `<td>${esc(g.target)}</td>` +
          `<td>${esc(g.dye)}</td>` +
          `<td class="num">${g.n}</td>` +
          `<td class="num">${g.nPos}</td>` +
          `<td class="num">${g.meanCq != null ? g.meanCq.toFixed(2) : '—'}</td>` +
          `<td class="num${flag ? ' qp-outlier-cell' : ''}"${flag ? ` title="SD Cq exceeds ${run.qcSdThr}"` : ''}>${g.sdCq != null ? g.sdCq.toFixed(2) : '—'}${flag ? ' ⚠' : ''}</td>` +
          `<td class="num">${cv != null ? cv.toFixed(1) : '—'}</td>` +
          `<td><div class="qp-rep-wells">${outlierAction}${wellTags}</div></td>` +
          `</tr>`
        );
      }

      for (const ex of g.excludedRecs) {
        const k = C.recKey(ex);
        rowHtml.push(
          `<tr class="is-excluded" data-rec-key="${esc(k)}">` +
          `<td>${esc(g.sample)}</td>` +
          `<td>${esc(g.target)}</td>` +
          `<td>${esc(g.dye)}</td>` +
          `<td class="num">0</td>` +
          `<td class="num">—</td>` +
          `<td class="num">${ex.cq != null ? ex.cq.toFixed(2) : '—'}</td>` +
          `<td class="num">—</td>` +
          `<td class="num">—</td>` +
          `<td><div class="qp-rep-wells">` +
            `<span class="qp-well-tag">${esc(ex.wellLabel)} (excluded)</span>` +
            `<button class="lt-btn lt-btn-secondary qp-btn-mini" type="button" data-action="include" data-key="${esc(k)}">Include ${esc(ex.wellLabel)}</button>` +
          `</div></td>` +
          `</tr>`
        );
      }
    }

    $('sumBody').innerHTML = rowHtml.join('');
  }

  function updateThresholdUI() {
    const dye = view.plateDye;
    const hasSeries = C.dyeHasSeries(run, dye);
    const inp = $('thrInput');
    inp.disabled = !hasSeries;
    const v = run.thresholds[dye];
    inp.value = v != null ? String(+v.toFixed(4)) : '';
    $('thrCustomBadge').hidden = !run.customThr[dye];
    $('btnThrReset').disabled = !run.customThr[dye];
    inp.title = hasSeries
      ? 'Threshold for the active dye — Cq values and standard curves recompute live'
      : 'Import an Amplification Plots export to adjust the threshold';
  }

  function applyThresholdValue(raw) {
    const dye = view.plateDye;
    const val = labtoolsParseNumber(raw);
    if (!C.dyeHasSeries(run, dye)) {
      labtoolsToast('Import an Amplification Plots export to adjust the threshold.', { tone: 'warn' });
      updateThresholdUI();
      return;
    }
    if (!Number.isFinite(val) || val <= 0) {
      updateThresholdUI();
      return;
    }
    if (C.setThreshold(run, dye, val)) {
      C.syncDdDefaults(run);
      renderAfterCq();
    }
  }

  function chartGroupLabel(r) {
    const wl = run.plates.length > 1 ? r.plate + '·' + r.wellLabel : r.wellLabel;
    switch (view.ampGroupBy) {
      case 'gene': return r.target || '—';
      case 'sampleGene': return (r.sampleName || wl) + ' · ' + (r.target || '—');
      case 'call': return r.call === '+' ? 'Positive' : (r.call === '-' ? 'Negative' : 'No call');
      case 'well': return wl;
      default: return r.sampleName || wl;
    }
  }

  function getAmpRecords() {
    const dye = view.plateDye;
    const allWithSeries = run.records.filter((r) => r.dye === dye && r.series && r.series.length);
    if (!allWithSeries.length) return [];
    if (view.ampSource === 'pos') {
      return allWithSeries.filter((r) => r.call === '+').sort((a, b) => a.row - b.row || a.colIdx - b.colIdx);
    }
    if (view.ampSource === 'all') {
      return allWithSeries.sort((a, b) => a.row - b.row || a.colIdx - b.colIdx);
    }
    // 'auto': selected wells if any have traces, otherwise all traces for the active dye
    const selUids = getSelectedUids();
    if (selUids.length) {
      const selRecs = selUids
        .map((w) => run.byKey.get(w + '|' + dye))
        .filter((r) => r && r.series && r.series.length)
        .sort((a, b) => a.row - b.row || a.colIdx - b.colIdx);
      if (selRecs.length) return selRecs;
    }
    return allWithSeries.sort((a, b) => a.row - b.row || a.colIdx - b.colIdx);
  }

  function renderAmpChart() {
    const svg = $('ampSvg');
    const empty = $('ampEmpty');
    const recs = getAmpRecords();
    ampPlotGeom = null;

    if (!recs.length) {
      svg.innerHTML = '';
      svg.toggleAttribute('hidden', true);
      empty.hidden = false;
      $('btnAmpSvg').disabled = true;
      $('btnAmpPng').disabled = true;
      return;
    }

    svg.toggleAttribute('hidden', false);
    empty.hidden = true;
    $('btnAmpSvg').disabled = false;
    $('btnAmpPng').disabled = false;

    const isLog = view.ampScale === 'log';
    const thrVal = run.thresholds[view.plateDye];
    let maxCycle = 1, maxY = -Infinity, minY = Infinity;
    for (const r of recs) {
      for (const p of r.series) {
        if (p.cycle > maxCycle) maxCycle = p.cycle;
        if (p.fluor > maxY) maxY = p.fluor;
        if (p.fluor < minY) minY = p.fluor;
      }
    }
    if (thrVal != null && thrVal > 0) {
      maxY = Math.max(maxY, thrVal * 1.05);
      if (isLog) minY = Math.min(minY > 0 ? minY : thrVal, thrVal * 0.8);
    }
    if (isLog) {
      minY = Math.max(0.1, minY > 0 ? minY : 0.1);
      maxY = Math.max(maxY, 1);
    } else {
      minY = Math.min(0, minY);
    }

    const yDomainLo = isLog ? Math.log10(minY) : minY;
    const yDomainHi = isLog ? Math.log10(maxY * 1.12) : maxY * 1.06;
    const yTickObj = labtoolsNiceTicks(yDomainLo, yDomainHi, 4);
    const xTickObj = labtoolsNiceTicks(1, maxCycle, 5);
    const xTicks = xTickObj.ticks.filter((t) => t >= 1 && t <= maxCycle);

    const groups = C.uniq(recs.map(chartGroupLabel))
      .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    const colorOf = {};
    groups.forEach((g, i) => { colorOf[g] = PALETTE[i % PALETTE.length]; });

    const separate = view.ampLayout === 'separate';
    const panels = separate
      ? groups.map((g) => ({ title: g, recs: recs.filter((r) => chartGroupLabel(r) === g) }))
      : [{ title: null, recs }];

    const W = 760, LO = 18, BO = 22;
    const cols = separate ? (panels.length <= 1 ? 1 : panels.length <= 4 ? 2 : 3) : 1;
    const nrows = Math.ceil(panels.length / cols);
    const panelW = (W - LO) / cols;
    const panelH = separate ? 210 : 360;
    const H = nrows * panelH + BO;

    const fmtY = (v) => isLog
      ? Math.pow(10, v).toPrecision(2)
      : labtoolsFormatTick(v, yTickObj.step);

    let s = '';
    panels.forEach((panel, idx) => {
      const gx = LO + (idx % cols) * panelW;
      const gy = Math.floor(idx / cols) * panelH;
      const ML = 52, MR = 14, MT = separate ? 24 : 16, MB = 26;
      const px = gx + ML, py = gy + MT, pw = panelW - ML - MR, ph = panelH - MT - MB;
      const xS = labtoolsScaleLinear([1, maxCycle], [px, px + pw]);
      const yLinear = labtoolsScaleLinear([yTickObj.min, yTickObj.max], [py + ph, py]);
      const yS = (f) => yLinear(isLog ? Math.log10(Math.max(0.1, f)) : f);

      if (!separate && idx === 0) {
        ampPlotGeom = { px, py, pw, ph, yLinear, isLog };
      }

      s += `<rect class="qp-chart-bg" x="${px}" y="${py}" width="${pw}" height="${ph}" rx="4"/>`;
      for (const t of yTickObj.ticks) {
        const yy = yLinear(t);
        if (yy < py - 0.5 || yy > py + ph + 0.5) continue;
        s += `<line class="qp-chart-grid" x1="${px}" y1="${yy.toFixed(1)}" x2="${px + pw}" y2="${yy.toFixed(1)}"/>`;
        s += `<text class="qp-chart-tick" x="${px - 6}" y="${(yy + 3).toFixed(1)}" text-anchor="end">${esc(fmtY(t))}</text>`;
      }
      for (const t of xTicks) {
        s += `<text class="qp-chart-tick" x="${xS(t).toFixed(1)}" y="${py + ph + 14}" text-anchor="middle">${Math.round(t)}</text>`;
      }

      panel.recs.forEach((r) => {
        const color = colorOf[chartGroupLabel(r)];
        const ex = C.isExcluded(run, r);
        const pts = r.series.map((p) => `${xS(p.cycle).toFixed(1)},${yS(p.fluor).toFixed(1)}`).join(' ');
        const dash = ex ? ' stroke-dasharray="4 3"' : '';
        const op = ex ? '0.35' : '0.88';
        s += `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" opacity="${op}"${dash}>` +
          `<title>${esc(r.wellLabel)}${r.sampleName ? ' · ' + esc(r.sampleName) : ''} · ${esc(r.target)}${ex ? ' (excluded)' : ''}</title></polyline>`;
      });

      if (thrVal != null) {
        const yy = yS(thrVal);
        if (yy >= py && yy <= py + ph) {
          s += `<line class="qp-chart-thr" data-thr-line="1" x1="${px}" y1="${yy.toFixed(1)}" x2="${px + pw}" y2="${yy.toFixed(1)}"/>`;
          s += `<text class="qp-chart-thr-lbl" data-thr-lbl="1" x="${px + pw - 4}" y="${(yy - 4).toFixed(1)}" text-anchor="end">Thr ${+thrVal.toFixed(3)}</text>`;
          if (!separate && idx === 0 && C.dyeHasSeries(run, view.plateDye)) {
            s += `<line class="qp-chart-thr-hit" data-thr-hit="1" data-export="skip" x1="${px}" y1="${yy.toFixed(1)}" x2="${px + pw}" y2="${yy.toFixed(1)}"/>`;
          }
        }
      }

      s += `<line class="qp-chart-axis" x1="${px}" y1="${py}" x2="${px}" y2="${py + ph}"/>`;
      s += `<line class="qp-chart-axis" x1="${px}" y1="${py + ph}" x2="${px + pw}" y2="${py + ph}"/>`;

      if (panel.title != null) {
        s += `<text class="qp-chart-title" x="${(px + pw / 2).toFixed(1)}" y="${gy + 15}" text-anchor="middle">` +
          `<tspan fill="${colorOf[panel.title]}">● </tspan>${esc(panel.title)}</text>`;
      }
    });

    if (!separate) {
      let lx = LO + 52 + 10, ly = 16 + 12;
      groups.slice(0, 12).forEach((g) => {
        s += `<line x1="${lx}" y1="${ly}" x2="${lx + 14}" y2="${ly}" stroke="${colorOf[g]}" stroke-width="2.4"/>`;
        s += `<text class="qp-chart-tick" x="${lx + 19}" y="${ly + 3}">${esc(g)}</text>`;
        ly += 14;
      });
      if (groups.length > 12) {
        s += `<text class="qp-chart-tick" x="${lx}" y="${ly + 3}">+${groups.length - 12} more…</text>`;
      }
    }

    s += `<text class="qp-chart-label" x="${LO + (W - LO) / 2}" y="${H - 4}" text-anchor="middle">Cycle</text>`;
    s += `<text class="qp-chart-label" x="12" y="${(H - BO) / 2}" text-anchor="middle" transform="rotate(-90 12 ${(H - BO) / 2})">Fluorescence (ΔR)${isLog ? ' — log₁₀' : ''}</text>`;

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  }

  function renderStandardCurve() {
    const fits = C.stdCurveByGene(run);
    const ptsByGene = C.stdPointsByGene(run);
    const genes = Object.keys(fits);

    if (!genes.length) {
      $('stdEmpty').hidden = false;
      $('stdContent').hidden = true;
      $('stdExportActions').hidden = true;
      $('stdBody').innerHTML = '';
      $('stdSvg').innerHTML = '';
      return;
    }

    $('stdEmpty').hidden = true;
    $('stdContent').hidden = false;
    $('stdExportActions').hidden = false;

    // Table
    $('stdBody').innerHTML = genes.map((g) => {
      const f = fits[g];
      const okE = f.effPct >= 90 && f.effPct <= 110;
      const okR = f.r2 >= 0.98;
      const badge = okE && okR
        ? '<span class="lt-badge lt-badge-green">Good</span>'
        : `<span class="lt-badge lt-badge-yellow">${!okE ? 'Eff outside 90–110%' : 'R² < 0.98'}</span>`;
      return `<tr>` +
        `<td><strong>${esc(g)}</strong></td>` +
        `<td class="num">${f.n}</td>` +
        `<td class="num">${f.slope.toFixed(3)}</td>` +
        `<td class="num">${f.r2.toFixed(4)}</td>` +
        `<td class="num">${f.E.toFixed(3)}</td>` +
        `<td class="num${okE ? '' : ' qp-outlier-cell'}">${f.effPct.toFixed(1)}</td>` +
        `<td>${badge}</td>` +
        `</tr>`;
    }).join('');

    // SVG standard curve chart (log10(Quantity) vs Cq)
    const allPts = [];
    for (const g of genes) {
      for (const p of (ptsByGene[g] || [])) {
        if (p.quantity > 0 && Number.isFinite(p.cq)) {
          allPts.push({ gene: g, logQ: Math.log10(p.quantity), cq: p.cq, quantity: p.quantity, well: p.well });
        }
      }
    }
    const svg = $('stdSvg');
    if (!allPts.length) {
      svg.innerHTML = '';
      return;
    }

    let xLo = Math.min(...allPts.map((p) => p.logQ));
    let xHi = Math.max(...allPts.map((p) => p.logQ));
    let yLo = Math.min(...allPts.map((p) => p.cq));
    let yHi = Math.max(...allPts.map((p) => p.cq));
    if (xLo === xHi) { xLo -= 1; xHi += 1; }
    if (yLo === yHi) { yLo -= 1; yHi += 1; }
    const xTicks = labtoolsNiceTicks(xLo - 0.15, xHi + 0.15, 5);
    const yTicks = labtoolsNiceTicks(yLo - 0.5, yHi + 0.5, 5);

    const W = 720, H = 320, ML = 56, MR = 20, MT = 28, MB = 44;
    const px = ML, py = MT, pw = W - ML - MR, ph = H - MT - MB;
    const xS = labtoolsScaleLinear([xTicks.min, xTicks.max], [px, px + pw]);
    const yS = labtoolsScaleLinear([yTicks.min, yTicks.max], [py + ph, py]);

    let s = '';
    s += `<rect class="qp-chart-bg" x="${px}" y="${py}" width="${pw}" height="${ph}" rx="4"/>`;
    for (const t of yTicks.ticks) {
      const yy = yS(t);
      s += `<line class="qp-chart-grid" x1="${px}" y1="${yy.toFixed(1)}" x2="${px + pw}" y2="${yy.toFixed(1)}"/>`;
      s += `<text class="qp-chart-tick" x="${px - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end">${esc(labtoolsFormatTick(t, yTicks.step))}</text>`;
    }
    for (const t of xTicks.ticks) {
      const xx = xS(t);
      s += `<line class="qp-chart-grid" x1="${xx.toFixed(1)}" y1="${py}" x2="${xx.toFixed(1)}" y2="${py + ph}"/>`;
      const lbl = Number.isInteger(t) ? `10^${t}` : labtoolsFormatTick(t, xTicks.step);
      s += `<text class="qp-chart-tick" x="${xx.toFixed(1)}" y="${py + ph + 16}" text-anchor="middle">${esc(lbl)}</text>`;
    }

    genes.forEach((g, gi) => {
      const fit = fits[g];
      const color = PALETTE[gi % PALETTE.length];
      const gPts = allPts.filter((p) => p.gene === g);
      const gx0 = Math.min(...gPts.map((p) => p.logQ));
      const gx1 = Math.max(...gPts.map((p) => p.logQ));
      const y0 = fit.slope * gx0 + fit.intercept;
      const y1 = fit.slope * gx1 + fit.intercept;
      s += `<line x1="${xS(gx0).toFixed(1)}" y1="${yS(y0).toFixed(1)}" x2="${xS(gx1).toFixed(1)}" y2="${yS(y1).toFixed(1)}" stroke="${color}" stroke-width="2" opacity="0.85"/>`;
      gPts.forEach((p) => {
        const wl = p.well.includes(C.PSEP) ? p.well.split(C.PSEP)[1] : p.well;
        s += `<circle cx="${xS(p.logQ).toFixed(1)}" cy="${yS(p.cq).toFixed(1)}" r="4" fill="${color}" stroke="var(--surface)" stroke-width="1.2">` +
          `<title>${esc(g)} · ${esc(wl)} · Qty ${p.quantity} · Cq ${p.cq.toFixed(2)}</title></circle>`;
      });
    });

    // Legend (top right inside plot)
    let ly = py + 16;
    genes.forEach((g, gi) => {
      const fit = fits[g];
      const color = PALETTE[gi % PALETTE.length];
      const lx = px + pw - 10;
      s += `<text class="qp-chart-tick" x="${lx}" y="${ly}" text-anchor="end">` +
        `<tspan fill="${color}" font-weight="700">● </tspan>${esc(g)}: E=${fit.effPct.toFixed(1)}%, R²=${fit.r2.toFixed(4)}</text>`;
      ly += 15;
    });

    s += `<line class="qp-chart-axis" x1="${px}" y1="${py}" x2="${px}" y2="${py + ph}"/>`;
    s += `<line class="qp-chart-axis" x1="${px}" y1="${py + ph}" x2="${px + pw}" y2="${py + ph}"/>`;
    s += `<text class="qp-chart-label" x="${px + pw / 2}" y="${H - 8}" text-anchor="middle">log₁₀(Quantity)</text>`;
    s += `<text class="qp-chart-label" x="15" y="${py + ph / 2}" text-anchor="middle" transform="rotate(-90 15 ${py + ph / 2})">Cq</text>`;

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  }

  function renderStep3Qc() {
    renderQcVerdictAndChecks();
    renderReplicateSummary();
    updateThresholdUI();
    renderAmpChart();
    renderStandardCurve();
  }

  // ── Step 4: Results (ΔΔCq, Fold-change SVG, Summary & Per-replicate) ──────
  function renderStep4Results() {
    const { targets, groupNames, calCandidates } = C.syncDdDefaults(run);

    // Reference gene chips
    const chipsWrap = $('ddRefChips');
    if (targets.length) {
      chipsWrap.innerHTML = targets.map((t) => {
        const checked = run.ddRefs.has(t) ? ' checked' : '';
        return `<label class="lt-choice-chip"><input type="checkbox" class="qp-ref-chk" value="${esc(t)}"${checked}/><span>${esc(t)}</span></label>`;
      }).join('');
    } else {
      chipsWrap.innerHTML = '<span class="lt-muted lt-text-sm">No genes with Cq yet — assign Gene labels in Annotate.</span>';
    }

    // geNorm M stability readout
    const genormEl = $('genormReadout');
    const gm = C.genormForRefs(run);
    if (gm && gm.ranked && gm.ranked.length) {
      const worst = gm.ranked[gm.ranked.length - 1].m;
      const badgeCls = worst < 0.5 ? 'lt-badge-green' : 'lt-badge-yellow';
      const detail = gm.ranked.map((r) => `${esc(r.gene)}: M=${r.m.toFixed(2)}`).join(' · ');
      genormEl.innerHTML = `<span class="lt-badge ${badgeCls}">geNorm M ${worst < 0.5 ? 'stable' : 'check'} (&lt;0.5 target)</span><span>${detail}</span>`;
    } else if (run.ddRefs.size === 1) {
      genormEl.innerHTML = '<span class="lt-muted lt-text-sm">Select ≥ 2 reference genes to compute geNorm M stability.</span>';
    } else {
      genormEl.innerHTML = '';
    }

    // Control group select
    const ctrlSel = $('ddControl');
    ctrlSel.innerHTML = groupNames.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
    ctrlSel.value = run.ddControlGroup;

    // Inter-plate calibrator select
    const calWrap = $('ddCalWrap');
    const calSel = $('ddCal');
    if (calCandidates.length) {
      calWrap.hidden = false;
      calSel.innerHTML = `<option value="">— none —</option>` + calCandidates.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      calSel.value = run.interPlateCal;
    } else {
      calWrap.hidden = true;
    }

    $('ddEffCorr').checked = !!run.ddEffCorr;
    $('ddPaired').checked = !!run.pairedDesign;

    // Efficiency source info note when Pfaffl is active
    const effNote = $('ddEffNote');
    if (run.ddEffCorr && targets.length) {
      const parts = targets.map((t) => {
        const info = C.effInfo(run, [t]);
        const src = info.source === 'standard' ? 'std curve' : (info.source === 'export' ? 'export' : '2.0 default');
        return `${esc(t)}: E=${info.E.toFixed(3)} (${src}${info.outOfRange ? ', out of range!' : ''})`;
      });
      effNote.hidden = false;
      effNote.innerHTML = `<strong>Efficiency-corrected (Pfaffl) active:</strong> ${parts.join(' · ')}`;
    } else {
      effNote.hidden = true;
    }

    const gateMsg = C.ddGateMessage(run);
    const alertEl = $('ddAlert');
    if (gateMsg) {
      lastDd = null;
      alertEl.hidden = false;
      alertEl.textContent = gateMsg;
      $('ddChartCard').hidden = true;
      $('ddTableCard').hidden = true;
      $('ddPlateNote').hidden = true;
      $('ddPseudoWarn').hidden = true;
      return;
    }

    alertEl.hidden = true;
    $('ddChartCard').hidden = false;
    $('ddTableCard').hidden = false;

    const dd = C.ddCompute(run);
    lastDd = dd;
    const { rows, interPlateApplied } = dd;

    // Inter-plate calibration status
    const pnote = $('ddPlateNote');
    if (run.plates.length > 1) {
      pnote.hidden = false;
      pnote.innerHTML = interPlateApplied
        ? `<strong>${run.plates.length} plates</strong> combined; ΔCq corrected using inter-plate calibrator <strong>${esc(run.interPlateCal)}</strong>.`
        : `<strong>${run.plates.length} plates</strong> combined without inter-plate calibration. Pick a shared calibrator above or ensure each plate contains both control and treatment.`;
    } else {
      pnote.hidden = true;
    }

    // Pseudoreplication / low-power warning
    const warn = C.replicationWarning(rows);
    const warnEl = $('ddPseudoWarn');
    if (warn && warn.kind === 'single') {
      warnEl.hidden = false;
      warnEl.innerHTML = `<strong>Pseudoreplication risk:</strong> group(s) <strong>${warn.groups.map(esc).join(', ')}</strong> have only n = 1 biological replicate. Add distinct biological replicates (e.g. Control_1, Control_2, Control_3).`;
    } else if (warn && warn.kind === 'thin') {
      warnEl.hidden = false;
      warnEl.innerHTML = `<strong>Low statistical power:</strong> group(s) <strong>${warn.groups.map(esc).join(', ')}</strong> have n = 2 biological replicates (MIQE expects n ≥ 3).`;
    } else {
      warnEl.hidden = true;
    }

    // Summary table
    $('ddBody').innerHTML = rows.map((r) => {
      const p = r.ttest ? r.ttest.p : null;
      const pAdj = r.ttest ? r.ttest.pAdj : null;
      const ci = (r.ciLoFold != null && r.ciHiFold != null)
        ? `${C.fmtFold(r.ciLoFold)}–${C.fmtFold(r.ciHiFold)}`
        : '—';
      const sig = r.isControl
        ? '<span class="lt-badge lt-badge-blue">Control</span>'
        : esc(C.sigStars(pAdj != null ? pAdj : p));
      return `<tr>` +
        `<td><strong>${esc(r.group)}</strong></td>` +
        `<td>${esc(r.target)}</td>` +
        `<td class="num">${r.nBio}</td>` +
        `<td class="num">${r.meanDCq != null ? r.meanDCq.toFixed(2) : '—'}</td>` +
        `<td class="num">${r.ddCq != null ? r.ddCq.toFixed(2) : '—'}</td>` +
        `<td class="num">${C.fmtFold(r.meanFold)}</td>` +
        `<td class="num">${ci}</td>` +
        `<td class="num">${r.isControl ? '—' : C.fmtP(p)}</td>` +
        `<td class="num">${r.isControl ? '—' : C.fmtP(pAdj)}</td>` +
        `<td>${sig}</td>` +
        `</tr>`;
    }).join('') || '<tr><td colspan="10" class="lt-muted">No paired target/reference Cq values for the named samples.</td></tr>';

    // Per-biological-replicate table
    const multi = run.plates.length > 1;
    $('repHead').innerHTML = `<tr>` +
      `<th>Group</th><th>Gene</th><th>Sample</th>` +
      (multi ? '<th>Plate</th>' : '') +
      `<th class="num">Target Cq</th><th class="num">Ref Cq</th>` +
      `<th class="num">ΔCq</th><th class="num">ΔΔCq</th><th class="num">Fold</th>` +
      `</tr>`;

    const repRows = [];
    for (const r of rows) {
      for (const p of (r.reps || [])) {
        repRows.push(
          `<tr>` +
          `<td>${esc(r.group)}</td>` +
          `<td>${esc(r.target)}</td>` +
          `<td>${esc(p.sample)}</td>` +
          (multi ? `<td>${esc(p.plate)}</td>` : '') +
          `<td class="num">${p.tgtCq.toFixed(2)}</td>` +
          `<td class="num">${p.refCq.toFixed(2)}</td>` +
          `<td class="num">${p.dCq.toFixed(2)}</td>` +
          `<td class="num">${p.ddCq != null ? p.ddCq.toFixed(2) : '—'}</td>` +
          `<td class="num">${p.fold != null && isFinite(p.fold) ? C.fmtFold(p.fold) : '—'}</td>` +
          `</tr>`
        );
      }
    }
    $('repBody').innerHTML = repRows.join('') || `<tr><td colspan="${multi ? 9 : 8}" class="lt-muted">No biological replicate rows.</td></tr>`;

    renderFoldChart(dd);
  }

  function renderFoldChart(ddIn) {
    const svg = $('foldChart');
    const empty = $('foldEmpty');
    const dd = ddIn || lastDd;
    if (!dd || !dd.rows) {
      svg.innerHTML = '';
      svg.toggleAttribute('hidden', true);
      empty.hidden = false;
      return;
    }

    const { rows } = dd;
    const usable = rows.filter((r) => r.meanFold != null && isFinite(r.meanFold) && r.meanFold > 0);
    if (!usable.length) {
      svg.innerHTML = '';
      svg.toggleAttribute('hidden', true);
      empty.hidden = false;
      $('btnFoldSvg').disabled = true;
      $('btnFoldPng').disabled = true;
      return;
    }

    svg.toggleAttribute('hidden', false);
    empty.hidden = true;
    $('btnFoldSvg').disabled = false;
    $('btnFoldPng').disabled = false;

    const isLog2 = view.foldScale === 'log2';
    const genes = C.uniq(usable.map((r) => r.target));
    const groups = C.uniq(rows.map((r) => r.group));
    const byKey = {};
    usable.forEach((r) => { byKey[r.group + '|' + r.target] = r; });

    const tf = isLog2 ? ((v) => Math.log2(v)) : ((v) => v);
    let lo = Infinity, hi = -Infinity;
    for (const r of usable) {
      const vals = [r.meanFold, r.ciLoFold, r.ciHiFold, ...(r.repFolds || [])];
      for (const v of vals) {
        if (v == null || !isFinite(v) || v <= 0) continue;
        lo = Math.min(lo, tf(v));
        hi = Math.max(hi, tf(v));
      }
    }
    const baseT = tf(1);
    lo = Math.min(lo, baseT);
    hi = Math.max(hi, baseT);
    if (!isLog2) lo = Math.min(lo, 0);
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.1;
    const yTickObj = labtoolsNiceTicks(lo - pad, hi + pad, 5);

    const W = Math.max(760, 120 + genes.length * Math.max(100, groups.length * 36));
    const H = 380, ML = 58, MR = 52, MT = 36, MB = 54;
    const px = ML, py = MT, pw = W - ML - MR, ph = H - MT - MB;
    const yT = labtoolsScaleLinear([yTickObj.min, yTickObj.max], [py + ph, py]);
    const yS = (v) => yT(tf(v));

    let s = '';
    s += `<rect class="qp-chart-bg" x="${px}" y="${py}" width="${pw}" height="${ph}" rx="4"/>`;
    for (const t of yTickObj.ticks) {
      const yy = yT(t);
      if (yy < py - 0.5 || yy > py + ph + 0.5) continue;
      s += `<line class="qp-chart-grid" x1="${px}" y1="${yy.toFixed(1)}" x2="${px + pw}" y2="${yy.toFixed(1)}"/>`;
      const lbl = isLog2 ? C.fmtFold(Math.pow(2, t)) : labtoolsFormatTick(t, yTickObj.step);
      s += `<text class="qp-chart-tick" x="${px - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end">${esc(lbl)}</text>`;
    }

    const y1 = yS(1);
    if (y1 >= py && y1 <= py + ph) {
      s += `<line class="qp-chart-baseline" x1="${px}" y1="${y1.toFixed(1)}" x2="${px + pw}" y2="${y1.toFixed(1)}"/>`;
      s += `<text class="qp-chart-tick" x="${px + pw + 6}" y="${(y1 + 3).toFixed(1)}" text-anchor="start">fold = 1</text>`;
    }

    const baseY = isLog2 ? y1 : yS(0);
    const groupW = pw / genes.length;
    const slotW = groupW / groups.length;
    const barW = Math.min(48, slotW * 0.78);

    genes.forEach((g, gi) => {
      const gx = px + gi * groupW;
      groups.forEach((grp, si) => {
        const r = byKey[grp + '|' + g];
        if (!r) return;
        const color = groupColor(grp, groups);
        const bx = gx + si * slotW + (slotW - barW) / 2;
        const cx = bx + barW / 2;
        const yv = yS(r.meanFold);
        const top = Math.min(yv, baseY);
        const bh = Math.max(0, Math.abs(yv - baseY));

        s += `<rect x="${bx.toFixed(1)}" y="${top.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${color}" opacity="0.86" rx="2">` +
          `<title>${esc(grp)} · ${esc(g)} · Fold ${C.fmtFold(r.meanFold)} (n=${r.nBio})</title></rect>`;

        if (r.ciLoFold != null && r.ciHiFold != null && r.ciLoFold > 0) {
          const yTop = yS(r.ciHiFold), yBot = yS(r.ciLoFold);
          const cap = Math.min(barW * 0.35, 6);
          s += `<line class="qp-fold-whisker" x1="${cx.toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yBot.toFixed(1)}"/>`;
          s += `<line class="qp-fold-whisker" x1="${(cx - cap).toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${(cx + cap).toFixed(1)}" y2="${yTop.toFixed(1)}"/>`;
          s += `<line class="qp-fold-whisker" x1="${(cx - cap).toFixed(1)}" y1="${yBot.toFixed(1)}" x2="${(cx + cap).toFixed(1)}" y2="${yBot.toFixed(1)}"/>`;
        }

        const reps = r.repFolds || [];
        reps.forEach((v, di) => {
          if (v == null || !isFinite(v) || v <= 0) return;
          const jm = (reps.length - 1) / 2;
          const jx = cx + (di - jm) * Math.min(barW / Math.max(1, reps.length), 5);
          s += `<circle class="qp-fold-dot" cx="${jx.toFixed(1)}" cy="${yS(v).toFixed(1)}" r="2.8"/>`;
        });

        if (!r.isControl && r.ttest) {
          const st = C.sigStars(r.ttest.pAdj != null ? r.ttest.pAdj : r.ttest.p);
          if (st && st !== 'ns') {
            const topY = Math.min(yv, r.ciHiFold != null ? yS(r.ciHiFold) : yv);
            s += `<text class="qp-fold-star" x="${cx.toFixed(1)}" y="${(topY - 5).toFixed(1)}" text-anchor="middle">${st}</text>`;
          }
        }
      });

      const cxg = gx + groupW / 2;
      s += `<text class="qp-chart-label" x="${cxg.toFixed(1)}" y="${py + ph + 18}" text-anchor="middle">${esc(g)}</text>`;
    });

    s += `<line class="qp-chart-axis" x1="${px}" y1="${py}" x2="${px}" y2="${py + ph}"/>`;
    s += `<line class="qp-chart-axis" x1="${px}" y1="${py + ph}" x2="${px + pw}" y2="${py + ph}"/>`;

    // Legend along top
    let lx = px + 4;
    const ly = py - 14;
    groups.slice(0, 8).forEach((grp) => {
      s += `<rect x="${lx}" y="${ly - 8}" width="10" height="10" rx="2" fill="${groupColor(grp, groups)}"/>`;
      s += `<text class="qp-chart-tick" x="${lx + 14}" y="${ly + 1}">${esc(grp)}</text>`;
      lx += 24 + grp.length * 6.5;
    });

    const yTitle = isLog2 ? 'Fold change (log₂)' : 'Fold change';
    s += `<text class="qp-chart-label" x="15" y="${py + ph / 2}" text-anchor="middle" transform="rotate(-90 15 ${py + ph / 2})">${yTitle}</text>`;

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  }

  // ── Step 5: Report (MIQE 2.0 + Methods) ───────────────────────────────────
  function renderStep5Report() {
    const items = C.miqeChecks(run);
    $('miqePanel').innerHTML = renderChecklistHtml(items);
    const nPass = items.filter((i) => i.status === 'pass').length;
    const nWarn = items.filter((i) => i.status === 'warn').length;
    const nFail = items.filter((i) => i.status === 'fail').length;
    $('miqeSummary').innerHTML =
      `<span class="lt-badge lt-badge-green">${nPass} pass</span>` +
      `<span class="lt-badge lt-badge-yellow">${nWarn} warn</span>` +
      (nFail ? `<span class="lt-badge lt-badge-red">${nFail} fail</span>` : '');

    $('methodsText').value = C.buildMethodsText(run, $('methodInstrument').value);
  }

  // ── Orchestrated renders ──────────────────────────────────────────────────
  function renderAfterCq() {
    renderRunHeader();
    renderSummary();
    renderPlates();
    renderWellsTable();
    renderStep3Qc();
    renderStep4Results();
    renderStep5Report();
    updateStepStates();
  }

  function renderAll() {
    renderDyeSelects();
    renderRunHeader();
    renderSummary();
    renderPlates();
    updateSelectionUI(false);
    updateAssignDatalists();
    renderWellsTable();
    renderStep3Qc();
    renderStep4Results();
    renderStep5Report();
    updateStepStates();
  }

  // ── Exclusion helper ──────────────────────────────────────────────────────
  function toggleExclusion(key, exclude) {
    if (!key) return;
    C.setExcluded(run, [key], exclude);
    C.syncDdDefaults(run);
    labelsDirty = true;
    renderAfterCq();
    const wellPart = key.split('|')[0];
    const lbl = wellPart.includes(C.PSEP) ? wellPart.split(C.PSEP)[1] : wellPart;
    labtoolsToast(exclude ? `Excluded well ${lbl}` : `Included well ${lbl}`, { tone: exclude ? 'warn' : 'success' });
  }

  // ── Workbench & Test hooks ────────────────────────────────────────────────
  function applyFromWorkbench(data, type) {
    if (!run.records.length) {
      throw new Error('Import a Tabular Results file first before loading Workbench labels.');
    }
    const n = C.applyWorkbench(run, data, type);
    C.syncDdDefaults(run);
    labelsDirty = true;
    renderAll();
    return n;
  }

  // ── Plate matching for multi-plate layouts ────────────────────────────────
  // A plate-layout with several plates labels the run plate-by-plate when its
  // plate names match the run's plates (C.applyWorkbench). When they don't
  // (e.g. "Plate 1…N" from the qPCR Plate Planner vs run plates named after
  // files), the user pairs them first; each pair is then applied through the
  // same C.applyWorkbench path (D-16: no change to qpcr-core.js).
  function needsPlateMatch(data, type) {
    if (type !== 'plate-layout' || !data || !Array.isArray(data.plates) || data.plates.length < 2) return false;
    return !data.plates.every((p) => p && run.plates.includes(p.name));
  }

  // One layout plate → one run plate. A one-plate payload would use bare well
  // ids (every plate of a multi-plate run), so an empty second plate keeps
  // C.applyWorkbench on its plate-qualified path.
  function payloadForPair(data, layoutPlate, runPlate) {
    const plates = [Object.assign({}, layoutPlate, { name: runPlate })];
    if (run.plates.length > 1) plates.push({ name: '', plateType: layoutPlate.plateType, cutCorners: [], assignments: {} });
    return Object.assign({}, data, { plates });
  }

  /** Ask which layout plate labels each run plate. Resolves index per run plate (-1 = none) or null. */
  function matchPlatesDialog(layoutPlates, label) {
    return new Promise((resolve) => {
      const opener = document.activeElement;
      const dlg = document.createElement('dialog');
      dlg.className = 'lt-dialog qp-match-dialog';
      dlg.setAttribute('aria-labelledby', 'qpMatchTitle');
      dlg.setAttribute('aria-describedby', 'qpMatchDesc');
      const options = (selected) => ['<option value="-1"' + (selected === -1 ? ' selected' : '') + '>— none —</option>']
        .concat(layoutPlates.map((p, i) => {
          const n = Object.keys((p && p.assignments) || {}).length;
          return `<option value="${i}"${selected === i ? ' selected' : ''}>${esc(p.name)} (${n} wells)</option>`;
        })).join('');
      const rows = run.plates.map((rp, ri) => {
        let def = layoutPlates.findIndex((p) => p && p.name === rp);
        if (def === -1) def = ri < layoutPlates.length ? ri : -1;
        return `<div class="lt-field"><label class="lt-label" for="qpMatch${ri}">Run plate “${esc(rp)}”</label>` +
          `<select class="lt-select" id="qpMatch${ri}" data-run-plate="${ri}">${options(def)}</select></div>`;
      }).join('');
      dlg.innerHTML = '<form class="lt-dialog-form" method="dialog" novalidate>' +
        '<h2 class="lt-dialog-title" id="qpMatchTitle">Match plates</h2>' +
        `<p class="lt-dialog-message" id="qpMatchDesc">“${esc(label)}” has ${layoutPlates.length} plates whose names don’t match this run. ` +
        'Choose the layout plate that labels each run plate.</p>' +
        `<div class="lt-stack lt-stack--sm">${rows}</div>` +
        '<div class="lt-dialog-actions"><button type="button" class="lt-btn lt-btn-secondary" data-act="cancel">Cancel</button>' +
        '<button type="submit" class="lt-btn lt-btn-primary">Apply labels</button></div></form>';
      let result = null;
      const form = dlg.querySelector('form');
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        result = Array.from(dlg.querySelectorAll('select[data-run-plate]')).map((sel) => Number(sel.value));
        dlg.close();
      });
      dlg.querySelector('[data-act="cancel"]').addEventListener('click', () => { result = null; dlg.close(); });
      dlg.addEventListener('close', () => {
        dlg.remove();
        if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
        resolve(result);
      }, { once: true });
      document.body.appendChild(dlg);
      dlg.showModal();
      const first = dlg.querySelector('select');
      if (first) first.focus();
    });
  }

  /** Apply a Workbench item to the loaded run, pairing plates first when needed. */
  function applyMatched(data, type, label) {
    if (!needsPlateMatch(data, type)) return applyFromWorkbench(data, type);
    return matchPlatesDialog(data.plates, label || 'This layout').then((choice) => {
      if (!choice) {
        labtoolsToast(`“${label || 'Layout'}” was not applied`, { tone: 'info' });
        return false;
      }
      let n = 0;
      choice.forEach((li, ri) => {
        if (li >= 0 && data.plates[li]) n += C.applyWorkbench(run, payloadForPair(data, data.plates[li], run.plates[ri]), type);
      });
      C.syncDdDefaults(run);
      labelsDirty = true;
      renderAll();
      return n;
    });
  }

  // ── Pending Workbench item (layout arrives before the run) ────────────────
  const PENDING_KEY = 'labtools:qpcr-analysis:pending-wb:v1';

  function storePending() {
    try {
      if (pendingWb && pendingWb.id) sessionStorage.setItem(PENDING_KEY, JSON.stringify({ id: pendingWb.id, label: pendingWb.label }));
      else sessionStorage.removeItem(PENDING_KEY);
    } catch (_) { /* storage blocked */ }
  }

  // Workbench Load / ?wbLoad deep link. With no run yet the item is kept
  // pending (callout on the Import step, id kept in sessionStorage across
  // reloads) and applied after the next import; returning false tells
  // labtoolsWireWorkbench this path reported itself.
  function applyOrDeferFromWorkbench(data, type, item) {
    const label = (item && item.label) || 'Workbench item';
    if (run.records.length) {
      return Promise.resolve(applyMatched(data, type, label)).then((n) => {
        if (n === false) return false;
        labtoolsToast(`Loaded “${label}” · ${n} well${n === 1 ? '' : 's'} labelled`, { tone: 'success' });
        return false;
      });
    }
    pendingWb = { id: item && item.id, data: data, type: type, label: label };
    storePending();
    renderPendingWorkbench();
    labtoolsToast(`“${label}” will label the wells after you import a run`, { tone: 'info' });
    return false;
  }

  function renderPendingWorkbench() {
    let el = $('qpPendingWb');
    if (!pendingWb) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'qpPendingWb';
      el.className = 'lt-callout';
      el.setAttribute('role', 'status');
      $('importError').insertAdjacentElement('afterend', el);
    }
    const typeName = (window.DATA_TYPES && window.DATA_TYPES[pendingWb.type] && window.DATA_TYPES[pendingWb.type].name) || pendingWb.type;
    el.innerHTML = '<p><strong>Layout waiting for a run</strong></p>' +
      `<p>“${esc(pendingWb.label)}” (${esc(typeName)} from the Workbench) labels the wells as soon as you import a run.</p>` +
      '<div class="lt-actions"><button class="lt-btn lt-btn-ghost lt-btn-sm" type="button" id="qpPendingWbDiscard">Discard</button></div>';
    $('qpPendingWbDiscard').addEventListener('click', () => {
      const label = pendingWb ? pendingWb.label : '';
      pendingWb = null;
      storePending();
      renderPendingWorkbench();
      labtoolsToast(`Discarded “${label}”`, { tone: 'info' });
    });
  }

  function applyPendingWorkbench() {
    if (!pendingWb || !run.records.length) return;
    const p = pendingWb;
    pendingWb = null;
    storePending();
    renderPendingWorkbench();
    Promise.resolve()
      .then(() => applyMatched(p.data, p.type, p.label))
      .then((n) => {
        if (n === false) return;
        labtoolsToast(`Applied “${p.label}” to ${n} well${n === 1 ? '' : 's'}`, { tone: 'success' });
      }, (err) => {
        labtoolsToast(`Couldn’t apply “${p.label}”: ${err && err.message ? err.message : err}`, { tone: 'danger' });
      });
  }

  // After a reload, bring back the pending item by id (it may have been deleted).
  function restorePendingWorkbench() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); } catch (_) { saved = null; }
    if (!saved || !saved.id || pendingWb) return;
    window.workbench.getItem(String(saved.id)).then((item) => {
      if (pendingWb) return;
      if (!item || (item.type !== 'plate-layout' && item.type !== 'sample-list')) {
        try { sessionStorage.removeItem(PENDING_KEY); } catch (_) { /* ignore */ }
        labtoolsToast(`The layout waiting for a run (“${saved.label || 'Workbench item'}”) is no longer in the Workbench`, { tone: 'warn' });
        return;
      }
      pendingWb = { id: item.id, data: item.data, type: item.type, label: item.label };
      renderPendingWorkbench();
      if (run.records.length) applyPendingWorkbench();
    }).catch(() => { /* Workbench unavailable: keep the id for the next load */ });
  }

  // Literal registration required by unit tests (tests/unit/types.test.mjs)
  labtoolsRegisterToolTypes('qpcr-analysis', ['qpcr-results'], ['plate-layout', 'sample-list']);

  labtoolsRegisterTestHooks('qpcr-analysis', {
    serialize: function () { return C.serialize(run); },
    apply: applyFromWorkbench,
    state: function () {
      return {
        expName: run.expName,
        plates: run.plates.slice(),
        wellCount: run.records.length,
        namedWells: Object.keys(run.sampleByWell).length,
      };
    },
  });

  // ── Event wiring ──────────────────────────────────────────────────────────
  function init() {
    // Drop legacy v1 storage key if present (D-05: raw runs are not autosaved)
    try { localStorage.removeItem(LEGACY_LS_KEY); } catch (_) { /* ignore */ }

    // 5-Step workflow tabs
    tabsCtrl = labtoolsTabs($('qpSteps'), {
      initial: 'import',
      onChange: (id) => {
        if (id === 'qc' && run.records.length) {
          renderAmpChart();
          renderStandardCurve();
        } else if (id === 'results' && run.records.length) {
          renderStep4Results();
        } else if (id === 'report' && run.records.length) {
          renderStep5Report();
        }
      },
    });

    // Dropzone (wraps #fileInput)
    dropzoneCtrl = labtoolsDropzone($('dropZone'), {
      input: $('fileInput'),
      accept: '.txt,.csv',
      multiple: true,
      onFiles: handleFiles,
    });

    // Workbench standard wiring
    const wb = labtoolsWireWorkbench({
      tool: 'qpcr-analysis',
      saveButton: '#wb-save-btn',
      loadButton: '#wb-load-btn',
      serialize: function () {
        if (!run.records.length) return null;
        return C.serialize(run);
      },
      suggestLabel: function () {
        const exp = run.expName || 'qPCR Run';
        const date = new Date().toISOString().slice(0, 10);
        return exp + ' ' + date;
      },
      metadata: function () {
        return { plateCount: run.plates.length, wellCount: run.records.length };
      },
      apply: applyOrDeferFromWorkbench,
      hasData: function () {
        return run.userNamed.size > 0 || Object.keys(run.userGroup).length > 0 || Object.keys(run.targetByKey).length > 0;
      },
    });

    $('btnSummaryLoadWb').addEventListener('click', () => wb.load());
    restorePendingWorkbench();

    // Clear run (behind confirm dialog)
    $('btnClearRun').addEventListener('click', async () => {
      if (!run.records.length) return;
      const ok = await labtoolsConfirmDialog({
        title: 'Clear current run?',
        message: 'This clears the imported qPCR data and any unsaved well annotations from this page.',
        confirmText: 'Clear run',
        danger: true,
      });
      if (ok) resetRun();
    });

    // Sticky run header QC pill jumps to QC step
    $('runQcPill').addEventListener('click', () => {
      if (run.records.length) tabsCtrl.select('qc');
    });

    // Step progression buttons
    $('btnGoAnnotate').addEventListener('click', () => tabsCtrl.select('annotate'));
    $('btnGoQc').addEventListener('click', () => tabsCtrl.select('qc'));
    $('btnGoResults').addEventListener('click', () => tabsCtrl.select('results'));
    $('btnGoReport').addEventListener('click', () => tabsCtrl.select('report'));

    // Segmented controls
    segPlateMode = labtoolsSegmented($('plateMode'), {
      value: view.plateMode,
      onChange: (v) => { view.plateMode = v; renderPlates(); },
    });
    segSumFilter = labtoolsSegmented($('sumFilter'), {
      value: view.sumFilter,
      onChange: (v) => { view.sumFilter = v; renderReplicateSummary(); },
    });
    segAmpSource = labtoolsSegmented($('ampSource'), {
      value: view.ampSource,
      onChange: (v) => { view.ampSource = v; renderAmpChart(); },
    });
    segAmpScale = labtoolsSegmented($('ampScale'), {
      value: view.ampScale,
      onChange: (v) => { view.ampScale = v; renderAmpChart(); },
    });
    segAmpLayout = labtoolsSegmented($('ampLayout'), {
      value: view.ampLayout,
      onChange: (v) => { view.ampLayout = v; renderAmpChart(); },
    });
    segFoldScale = labtoolsSegmented($('foldScale'), {
      value: view.foldScale,
      onChange: (v) => { view.foldScale = v; renderFoldChart(); },
    });

    // Dye selectors (kept in sync between Annotate & QC)
    function onDyeChange(newDye) {
      view.plateDye = newDye;
      $('plateDye').value = newDye;
      $('ampDye').value = newDye;
      $('assignGeneDyeHint').textContent = newDye ? `(${newDye})` : 'for active dye';
      renderSummary();
      renderPlates();
      updateThresholdUI();
      renderAmpChart();
    }
    $('plateDye').addEventListener('change', (e) => onDyeChange(e.target.value));
    $('ampDye').addEventListener('change', (e) => onDyeChange(e.target.value));

    // Touch multi-select toggle
    $('chkTouchMulti').addEventListener('change', (e) => {
      view.touchMulti = e.target.checked;
      for (const ctrl of plateCtrls.values()) {
        ctrl.binder.setOptions({ touchTapMode: view.touchMulti ? 'toggle' : 'replace' });
      }
    });

    // Selection buttons
    $('btnSelPos').addEventListener('click', () => {
      const pos = run.records
        .filter((r) => r.dye === view.plateDye && r.call === '+' && !C.isExcluded(run, r))
        .map((r) => r.well);
      setSelectedUids(pos);
    });
    $('btnSelAll').addEventListener('click', () => setSelectedUids(Array.from(run.wellsPresent)));
    $('btnSelNone').addEventListener('click', clearAllSelections);

    // Bulk assign bar
    $('assignSample').addEventListener('input', updateAssignHint);
    $('btnBulkApply').addEventListener('click', applyBulkAssignment);
    $('btnBulkClear').addEventListener('click', clearSelectedLabels);
    ['assignSample', 'assignGroup', 'assignGene'].forEach((id) => {
      $(id).addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyBulkAssignment();
        }
      });
    });

    // Plate exports
    $('btnExportLabels').addEventListener('click', () => {
      if (!run.records.length) return;
      labtoolsDownloadText(C.exportName(run, 'labels.csv'), C.labelsCsv(run), 'text/csv');
      labelsDirty = false;
      renderRunHeader();
      labtoolsToast('Exported labels CSV', { tone: 'success' });
    });
    $('btnPlateSvg').addEventListener('click', () => {
      const svgs = $('plateGrid').querySelectorAll('svg[data-plate]');
      svgs.forEach((svg) => {
        const suffix = (svgs.length > 1 ? svg.dataset.plate + '-' : '') + 'plate.svg';
        labtoolsExportSvg(svg, C.exportName(run, suffix));
      });
    });
    $('btnPlatePng').addEventListener('click', () => {
      const svgs = $('plateGrid').querySelectorAll('svg[data-plate]');
      svgs.forEach((svg) => {
        const suffix = (svgs.length > 1 ? svg.dataset.plate + '-' : '') + 'plate.png';
        labtoolsExportPng(svg, C.exportName(run, suffix), { scale: 2 })
          .catch(() => labtoolsToast('Could not export plate PNG.', { tone: 'danger' }));
      });
    });

    // Wells table filters & delegated events
    $('fltDye').addEventListener('change', (e) => { view.fltDye = e.target.value; renderWellsTable(); });
    $('fltCall').addEventListener('change', (e) => { view.fltCall = e.target.value; renderWellsTable(); });
    $('fltSearch').addEventListener('input', (e) => { view.fltSearch = e.target.value; renderWellsTable(); });

    $('resHead').addEventListener('click', (e) => {
      const th = e.target.closest('th[data-sort]');
      if (!th) return;
      const col = th.dataset.sort;
      if (view.sort.col === col) view.sort.dir *= -1;
      else { view.sort.col = col; view.sort.dir = 1; }
      renderWellsTable();
    });
    $('resHead').addEventListener('change', (e) => {
      if (e.target && e.target.id === 'chkAllRows') {
        const rows = getFilteredRows();
        addOrRemoveSelectedUids(rows.map((r) => r.well), e.target.checked);
      }
    });

    $('resBody').addEventListener('click', (e) => {
      const actBtn = e.target.closest('button[data-action]');
      if (actBtn) {
        toggleExclusion(actBtn.dataset.key, actBtn.dataset.action === 'exclude');
        return;
      }
      const chk = e.target.closest('.qp-row-chk');
      if (chk) {
        const idx = +chk.dataset.idx;
        const on = chk.checked;
        if (e.shiftKey && view.lastRowIdx != null) {
          const rows = getFilteredRows();
          const lo = Math.min(idx, view.lastRowIdx), hi = Math.max(idx, view.lastRowIdx);
          addOrRemoveSelectedUids(rows.slice(lo, hi + 1).map((r) => r.well), on);
        } else {
          addOrRemoveSelectedUids([chk.dataset.well], on);
        }
        view.lastRowIdx = idx;
      }
    });

    $('resBody').addEventListener('input', (e) => {
      const inp = e.target.closest('.qp-sample-input');
      if (!inp) return;
      const well = inp.dataset.well;
      const tr = inp.closest('tr');
      const cell = tr && tr.querySelector('.qp-parsed-cell');
      if (cell) cell.innerHTML = parsedChipHtml(well, inp.value.trim());
    });

    $('resBody').addEventListener('change', (e) => {
      const inp = e.target.closest('.qp-sample-input');
      if (!inp) return;
      afterInlineSampleEdit(inp.dataset.well, inp.value, inp);
    });

    labtoolsCopyButton($('btnCopyWellsCsv'), () => C.resultsCsv(run, getFilteredRows()));
    $('btnDownloadWellsCsv').addEventListener('click', () => {
      labtoolsDownloadText(C.exportName(run, 'results.csv'), C.resultsCsv(run, getFilteredRows()), 'text/csv');
    });

    // Step 3 QC controls
    $('qcThrInput').addEventListener('change', (e) => {
      const v = labtoolsParseNumber(e.target.value);
      run.qcSdThr = Number.isFinite(v) && v >= 0 ? v : 0.5;
      e.target.value = String(run.qcSdThr);
      renderRunHeader();
      renderWellsTable();
      renderQcVerdictAndChecks();
      renderReplicateSummary();
      updateStepStates();
    });

    $('lodInput').addEventListener('change', (e) => {
      const v = labtoolsParseNumber(e.target.value);
      run.lodCutoff = Number.isFinite(v) && v > 0 ? v : 38;
      e.target.value = String(run.lodCutoff);
      C.syncDdDefaults(run);
      renderAfterCq();
    });

    $('btnRestoreExcluded').addEventListener('click', () => {
      if (!run.excluded.size) return;
      C.setExcluded(run, Array.from(run.excluded), false);
      C.syncDdDefaults(run);
      labelsDirty = true;
      renderAfterCq();
      labtoolsToast('Restored all excluded wells', { tone: 'success' });
    });

    $('sumSearch').addEventListener('input', (e) => {
      view.sumSearch = e.target.value;
      renderReplicateSummary();
    });

    $('sumBody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      toggleExclusion(btn.dataset.key, btn.dataset.action === 'exclude');
    });

    // Threshold controls + interactive drag on overlay chart
    $('thrInput').addEventListener('change', (e) => applyThresholdValue(e.target.value));
    $('thrInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyThresholdValue(e.target.value);
      }
    });
    $('btnThrReset').addEventListener('click', () => {
      C.resetThreshold(run, view.plateDye);
      C.syncDdDefaults(run);
      renderAfterCq();
    });

    $('ampGroupBy').addEventListener('change', (e) => {
      view.ampGroupBy = e.target.value;
      renderAmpChart();
    });

    const ampSvg = $('ampSvg');
    function thrFromPointerEvent(e) {
      if (!ampPlotGeom) return null;
      const ctm = ampSvg.getScreenCTM();
      if (!ctm) return null;
      const pt = ampSvg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const p = pt.matrixTransform(ctm.inverse());
      const yClamped = Math.max(ampPlotGeom.py + 2, Math.min(ampPlotGeom.py + ampPlotGeom.ph - 2, p.y));
      const vDomain = ampPlotGeom.yLinear.invert(yClamped);
      const val = ampPlotGeom.isLog ? Math.pow(10, vDomain) : vDomain;
      return { y: yClamped, val: Math.max(1e-4, val) };
    }

    ampSvg.addEventListener('pointerdown', (e) => {
      if (!e.target || !e.target.hasAttribute('data-thr-hit')) return;
      if (!ampPlotGeom || !C.dyeHasSeries(run, view.plateDye)) return;
      e.preventDefault();
      thrDragActive = true;
      try { ampSvg.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    });
    ampSvg.addEventListener('pointermove', (e) => {
      if (!thrDragActive) return;
      const res = thrFromPointerEvent(e);
      if (!res) return;
      const line = ampSvg.querySelector('[data-thr-line]');
      const hit = ampSvg.querySelector('[data-thr-hit]');
      const lbl = ampSvg.querySelector('[data-thr-lbl]');
      if (line) { line.setAttribute('y1', res.y.toFixed(1)); line.setAttribute('y2', res.y.toFixed(1)); }
      if (hit) { hit.setAttribute('y1', res.y.toFixed(1)); hit.setAttribute('y2', res.y.toFixed(1)); }
      if (lbl) { lbl.setAttribute('y', (res.y - 4).toFixed(1)); lbl.textContent = `Thr ${+res.val.toFixed(3)}`; }
      $('thrInput').value = String(+res.val.toFixed(4));
    });
    ampSvg.addEventListener('pointerup', (e) => {
      if (!thrDragActive) return;
      thrDragActive = false;
      const res = thrFromPointerEvent(e);
      if (res && Number.isFinite(res.val) && res.val > 0) {
        applyThresholdValue(res.val);
      }
    });
    ampSvg.addEventListener('pointercancel', () => {
      if (thrDragActive) {
        thrDragActive = false;
        renderAmpChart();
      }
    });

    // Curve & standard curve exports
    $('btnAmpSvg').addEventListener('click', () => {
      labtoolsExportSvg($('ampSvg'), C.exportName(run, 'amplification.svg'));
    });
    $('btnAmpPng').addEventListener('click', () => {
      labtoolsExportPng($('ampSvg'), C.exportName(run, 'amplification.png'), { scale: 2 })
        .catch(() => labtoolsToast('Could not export amplification PNG.', { tone: 'danger' }));
    });
    $('btnStdSvg').addEventListener('click', () => {
      labtoolsExportSvg($('stdSvg'), C.exportName(run, 'stdcurve.svg'));
    });
    $('btnStdPng').addEventListener('click', () => {
      labtoolsExportPng($('stdSvg'), C.exportName(run, 'stdcurve.png'), { scale: 2 })
        .catch(() => labtoolsToast('Could not export standard curve PNG.', { tone: 'danger' }));
    });

    // Step 4 Results controls
    $('ddRefChips').addEventListener('change', (e) => {
      const chk = e.target.closest('.qp-ref-chk');
      if (!chk) return;
      if (chk.checked) run.ddRefs.add(chk.value);
      else run.ddRefs.delete(chk.value);
      run.ddRefsInit = true;
      renderStep4Results();
      renderQcVerdictAndChecks();
      renderStep5Report();
      renderRunHeader();
      updateStepStates();
    });

    $('ddControl').addEventListener('change', (e) => {
      run.ddControlGroup = e.target.value;
      run.ddControlInit = true;
      renderStep4Results();
      renderQcVerdictAndChecks();
      renderStep5Report();
      renderRunHeader();
      updateStepStates();
    });

    $('ddCal').addEventListener('change', (e) => {
      run.interPlateCal = e.target.value;
      run.interPlateInit = true;
      run.interPlateNone = (e.target.value === '');
      renderStep4Results();
      renderQcVerdictAndChecks();
      renderStep5Report();
      renderRunHeader();
      updateStepStates();
    });

    $('ddEffCorr').addEventListener('change', (e) => {
      run.ddEffCorr = e.target.checked;
      renderStep4Results();
      renderStep5Report();
    });

    $('ddPaired').addEventListener('change', (e) => {
      run.pairedDesign = e.target.checked;
      renderStep4Results();
    });

    $('prismMetric').addEventListener('change', (e) => {
      view.prismMetric = e.target.value;
    });

    // Results exports
    labtoolsCopyButton($('btnPrismCopy'), () => (lastDd ? C.prismTsv(run, view.prismMetric, lastDd) : ''));
    $('btnDdCsv').addEventListener('click', () => {
      if (!lastDd) return;
      labtoolsDownloadText(C.exportName(run, 'ddcq.csv'), C.ddCsv(run, lastDd), 'text/csv');
    });
    $('btnRepCsv').addEventListener('click', () => {
      if (!lastDd) return;
      labtoolsDownloadText(C.exportName(run, 'replicates.csv'), C.replicateCsv(run, lastDd), 'text/csv');
    });
    $('btnAllWellsCsv').addEventListener('click', () => {
      if (!run.records.length) return;
      labtoolsDownloadText(C.exportName(run, 'results.csv'), C.resultsCsv(run), 'text/csv');
    });
    $('btnFoldSvg').addEventListener('click', () => {
      labtoolsExportSvg($('foldChart'), C.exportName(run, 'foldchange.svg'));
    });
    $('btnFoldPng').addEventListener('click', () => {
      labtoolsExportPng($('foldChart'), C.exportName(run, 'foldchange.png'), { scale: 2 })
        .catch(() => labtoolsToast('Could not export fold-change PNG.', { tone: 'danger' }));
    });

    // Step 5 Report controls
    $('methodInstrument').addEventListener('input', () => {
      $('methodsText').value = C.buildMethodsText(run, $('methodInstrument').value);
    });
    labtoolsCopyButton($('btnMethodsCopy'), () => $('methodsText').value);

    // Warn before leaving when labels were edited and not exported since (D-05)
    window.addEventListener('beforeunload', (e) => {
      if (!labelsDirty) return;
      e.preventDefault();
      e.returnValue = '';
    });

    updateStepStates();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

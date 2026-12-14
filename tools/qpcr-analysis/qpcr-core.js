'use strict';

/**
 * qPCR Analysis — pure analysis core (no DOM; loads in node:vm for unit tests).
 *
 * Parses Agilent AriaMx / Stratagene Mx tab-separated exports and computes
 * replicate QC, standard curves, ΔΔCq statistics, MIQE checklist items,
 * methods text and CSV/TSV exports. Everything operates on a plain "run"
 * object (see createRun); tool.js owns the DOM and the view state.
 *
 * STATISTICS ARE FROZEN (DESIGN-DELIVERY D-16). The functions below were moved
 * verbatim from the v1 inline script; tests/unit/qpcr-core.test.mjs locks their
 * outputs against golden values captured from v1. The only computation changes:
 *   (a) opt-in well exclusion — run.excluded, a Set of "uid|dye" keys, is
 *       honoured in cqsFor, buildGroups, stdCurveByGene, outlierKeys and the QC
 *       counts. With no exclusions every output is identical to v1.
 *   (b) the efficiency guard in effInfo/effForGenes — exported Efficiency
 *       values ≤ 2 are no longer read as percentages (0.95 → E 1.95, 1.98 → E
 *       1.98); E outside 1.5–2.2 is flagged; the 2.0 fallback is reported.
 * Known method issues kept on purpose (documented in README): the "control at
 * fold 1" option (v1 "paired") runs the same unpaired t-test; a sample split
 * across plates uses its first plate for ΔCq; the efficiency-corrected mean
 * fold is base^-ΔΔCq while per-replicate folds use the Pfaffl ratio.
 *
 * Depends on globals from labtools-calc.js (parseSampleAnnotation,
 * tTestTwoSided, tCritical, stdCurveFit, genormM) and labtools-common.js
 * (labtoolsParseCsv, labtoolsToCsv, labtoolsCsvCell, labtoolsEscapeHtml).
 *
 * Public API: window.QpcrCore (see the export block at the end).
 */
(function (root) {
  // Unit separator: joins plate id + well label into a globally-unique well key (r.well).
  const PSEP = '␟';
  const NULLISH = /^(no cq|n\/a|no reference|no tm|---|\s*)$/i;
  // Control-well classification (on the Well Type field)
  const CONTROL_RE = /ntc|no template|nrt|no rt|standard|ptc/i;       // exclude these from ΔΔCq samples
  const CONTAM_RE = /ntc|no template|nrt|no rt/i;                     // NTC/NRT → contamination check
  const HOUSEKEEPING = /^(gapdh|actb|b-?actin|β-?actin|b2m|18s|hprt1?|ppia|tbp|ywhaz|rpl\d|rps\d|gusb|tubb|sdha|pgk1|ubc)$/i;
  const CONTROL_GROUP_RE = /control|ctrl|vehicle|veh|wild|^wt$|mock|untreated|dmso|sham|scramble|shscr|\bnc\b|^0$/i;
  const WELL_TYPES = ['Unknown', 'NTC', 'NRT', 'Standard'];
  /** Plausible amplification-efficiency window for E (1.5 = 50 %, 2.2 = 120 %). */
  const E_MIN = 1.5;
  const E_MAX = 2.2;

  const esc = (s) => labtoolsEscapeHtml(s);   // eslint-disable-line no-undef
  function uniq(arr) { return Array.from(new Set(arr)); }
  function mean(a) { return a.reduce((s, v) => s + v, 0) / a.length; }
  function sd(a) { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); }
  function median(a) { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  // ── Run state ─────────────────────────────────────────────────────────────
  /**
   * An empty run. Field names match the v1 `state` object so the frozen
   * statistics port verbatim.
   * @returns {object}
   */
  function createRun() {
    return {
      expName: '',
      records: [],           // merged per well×dye records
      byKey: new Map(),      // "UID|DYE" -> record
      sampleByWell: {},      // UID -> sample name (every loaded well has a key)
      thermal: null,
      notes: '',
      dyes: [],
      targets: [],
      plates: [],            // plate ids in load order (each Tabular Results file = one plate)
      wellsPresent: new Set(),
      targetByKey: {},       // "UID|DYE" -> gene name override
      typeByWell: {},        // UID -> well-type override ('Unknown' | 'NTC' | 'NRT' | 'Standard')
      thresholds: {},        // dye -> threshold (ΔR) used for Cq
      customThr: {},         // dye -> true when the user overrode the instrument threshold
      ddRefs: new Set(),     // reference gene names for ΔΔCq
      ddRefsInit: false,
      ddControlGroup: '',
      ddControlInit: false,
      ddEffCorr: false,      // efficiency-corrected (Pfaffl) fold vs 2^(-ΔΔCq)
      pairedDesign: false,   // v1 "paired": control ΔΔCq pinned to 0 (no control error); NOT a paired test
      userNamed: new Set(),  // wells the user explicitly named (keeps controls as samples)
      userGroup: {},         // UID -> explicit group override
      qcSdThr: 0.5,
      lodCutoff: 38,
      interPlateCal: '',
      interPlateInit: false,
      interPlateNone: false, // the user explicitly chose "no calibrator"
      excluded: new Set(),   // "UID|DYE" keys excluded from analysis (opt-in, D-16 exception a)
      _std: null,            // standard-curve cache { key, value }
    };
  }

  function recKey(r) { return r.well + '|' + r.dye; }
  function isExcluded(run, r) { return run.excluded.size > 0 && run.excluded.has(r.well + '|' + r.dye); }

  // ── Control-well classification ─────────────────────────────────────────────
  function wellTypeCat(r) {
    const t = (r.wellType || '').toLowerCase();
    if (/no template|ntc/.test(t)) return 'NTC';
    if (/no rt|nrt/.test(t)) return 'NRT';
    if (/standard/.test(t)) return 'Standard';
    if (/ptc|positive control/.test(t)) return 'PTC';
    if (/unknown/.test(t) || !t) return 'Unknown';
    return r.wellType;
  }
  // A control record is excluded from sample analysis unless the user explicitly named its well.
  function isControlRec(run, r) { return CONTROL_RE.test(r.wellType || '') && !run.userNamed.has(r.well); }

  // ── Generic parsing helpers ───────────────────────────────────────────────
  function splitLines(text) {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  }
  function cleanCell(s) { return (s == null ? '' : s).trim(); }
  function isNullish(s) { return NULLISH.test(cleanCell(s)); }
  function numOrNull(s) {
    if (isNullish(s)) return null;
    const v = parseFloat(cleanCell(s));
    return Number.isFinite(v) ? v : null;
  }
  function csvFirstRow(line) {
    const rows = labtoolsParseCsv(line, { delimiter: ',' });   // eslint-disable-line no-undef
    return rows[0] || [''];
  }

  /** Detect which export a file is, from its content. */
  function detectType(text) {
    const lines = splitLines(text).filter((l) => l.trim());
    if (!lines.length) return 'unknown';
    const head = lines[0];
    const lower = head.toLowerCase();
    // Plate-label CSV (comma-delimited, no tabs): either the Microplate Layout Planner export
    // (well + group) or this tool's own Export labels (well + sample [+ group] [+ gene]).
    if (head.indexOf('\t') === -1) {
      const cl = csvFirstRow(head).map((c) => c.trim().toLowerCase());
      if (cl.includes('well') && (cl.includes('group') || cl.includes('sample'))) return 'platelayout';
    }
    const cells = head.split('\t').map(cleanCell);
    const headerHas = (s) => cells.some((c) => c.toLowerCase().startsWith(s));
    if (headerHas('well') && cells.some((c) => /^cq\b|^cq \(/.test(c.toLowerCase()))) return 'tabular';
    if (cells[0] && cells[0].indexOf(',') !== -1 && /cycles/i.test(head)) return 'amplification';
    if (headerHas('well') && headerHas('sample name')) return 'platesetup';
    if (lower.startsWith('segment')) return 'thermal';
    if (lower.startsWith('date')) return 'notes';
    return 'unknown';
  }

  /**
   * Plate-label CSV (Microplate Layout Planner export, or this tool's Export labels)
   * → Maps keyed by well label (or "plate␟well" when a Plate column exists).
   * Optional columns written by v2 Export labels: "Well Type", "Excluded" (dyes, ';'-separated).
   */
  function parsePlateLayout(text) {
    const samples = new Map(), genes = new Map(), groups = new Map(), types = new Map(), excluded = new Map();
    const rows = labtoolsParseCsv(text, { delimiter: ',', skipEmptyLines: true })   // eslint-disable-line no-undef
      .filter((r) => r.some((c) => String(c).trim().length));
    if (rows.length < 2) return { samples, genes, groups, types, excluded };
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const iWell = header.indexOf('well'), iPlate = header.indexOf('plate');
    const iSample = header.indexOf('sample'), iGroup = header.indexOf('group'), iGene = header.indexOf('gene');
    const iType = header.indexOf('well type'), iExcl = header.indexOf('excluded');
    // Sample-name source: this tool's Sample column, else the Map Generator's group column.
    const iName = iSample >= 0 ? iSample : iGroup;
    // Explicit group override only when a separate Group column sits alongside Sample.
    const iGroupOverride = (iSample >= 0 && iGroup >= 0) ? iGroup : -1;
    if (iWell < 0 || iName < 0) return { samples, genes, groups, types, excluded };
    for (let i = 1; i < rows.length; i++) {
      const c = rows[i];
      const well = cleanCell(c[iWell]);
      if (!well) continue;
      const plate = iPlate >= 0 ? cleanCell(c[iPlate]) : '';
      const k = plate ? plate + PSEP + well : well;    // encode plate so multi-plate labels resolve
      const name = cleanCell(c[iName]);
      const gene = iGene >= 0 ? cleanCell(c[iGene]) : '';
      const grp = iGroupOverride >= 0 ? cleanCell(c[iGroupOverride]) : '';
      const typ = iType >= 0 ? cleanCell(c[iType]) : '';
      const ex = iExcl >= 0 ? cleanCell(c[iExcl]) : '';
      if (name) samples.set(k, name);
      if (gene) genes.set(k, gene);
      if (grp) groups.set(k, grp);
      if (typ && WELL_TYPES.includes(typ)) types.set(k, typ);
      if (ex) excluded.set(k, ex.split(';').map((d) => d.trim()).filter(Boolean));
    }
    return { samples, genes, groups, types, excluded };
  }

  /** Tabular Results: 1 row per well × dye. */
  function parseTabular(text) {
    const lines = splitLines(text).filter((l) => l.trim().length);
    if (lines.length < 2) return { error: 'Tabular Results file has no data rows.' };
    const header = lines[0].split('\t').map((c) => cleanCell(c).toLowerCase());
    const find = (pred) => header.findIndex(pred);
    const startsWith = (p) => ((h) => h.startsWith(p));
    const col = {
      well: find((h) => h === 'well'),
      wellType: find((h) => h === 'well type'),
      wellName: find((h) => h === 'well name'),
      dye: find((h) => h === 'dye'),
      target: find((h) => h === 'target'),
      replicate: find((h) => h === 'replicate'),
      cq: find((h) => h === 'cq' || h.startsWith('cq (')),
      call: find(startsWith('final call')),
      threshold: find(startsWith('threshold')),
      blStart: find(startsWith('baseline start')),
      blEnd: find(startsWith('baseline end')),
      quantity: find((h) => h === 'quantity' || h.startsWith('quantity ') || h.startsWith('quantity(')),
      eff: find(startsWith('efficiency')),
      cqAvg: find(startsWith('cq avg')),
      cqSd: find(startsWith('cq sd')),
      tm: find((h) => h === 'tm' || h.startsWith('tm ') || h.startsWith('tm(') || h.startsWith('melt')),
    };
    if (col.well < 0 || col.dye < 0 || col.cq < 0) {
      return { error: 'Could not find Well / Dye / Cq columns — is this the Tabular Results export?' };
    }
    const recs = [];
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split('\t');
      const get = (idx) => (idx >= 0 ? cleanCell(c[idx]) : '');
      const well = get(col.well);
      if (!well) continue;
      const callRaw = get(col.call);
      const call = callRaw === '+' ? '+' : (callRaw === '-' ? '-' : null);
      recs.push({
        well,
        row: well.charCodeAt(0) - 65,
        colIdx: (parseInt(well.slice(1), 10) || 1) - 1,
        wellType: get(col.wellType),
        wellName: isNullish(get(col.wellName)) ? '' : get(col.wellName),
        dye: get(col.dye),
        target: get(col.target) || get(col.dye),
        replicate: isNullish(get(col.replicate)) ? '' : get(col.replicate),
        cq: numOrNull(get(col.cq)),
        call,
        threshold: numOrNull(get(col.threshold)),
        blStart: numOrNull(get(col.blStart)),
        blEnd: numOrNull(get(col.blEnd)),
        quantity: numOrNull(get(col.quantity)),
        eff: numOrNull(get(col.eff)),
        cqAvg: numOrNull(get(col.cqAvg)),
        cqSd: numOrNull(get(col.cqSd)),
        tm: numOrNull(get(col.tm)),
        series: null,
        sampleName: '',
      });
    }
    if (!recs.length) return { error: 'No well rows parsed from Tabular Results.' };
    return { recs };
  }

  /** Amplification Plots: blocks "WELL, DYE, TYPE \t Cycles \t Fluorescence", then cycle rows. */
  function parseAmplification(text) {
    const lines = splitLines(text);
    const map = new Map();
    let key = null, series = null;
    for (const line of lines) {
      if (!line.trim()) { key = null; series = null; continue; }
      const cells = line.split('\t');
      const first = cleanCell(cells[0]);
      if (first.indexOf(',') !== -1 && /cycles/i.test(line)) {
        const parts = first.split(',').map((s) => s.trim());
        const well = parts[0], dye = parts[1] || '';
        key = well + '|' + dye;
        series = [];
        map.set(key, series);
        continue;
      }
      if (series) {
        const cycle = numOrNull(cells[1]);
        const fluor = numOrNull(cells[2]);
        if (cycle != null && fluor != null) series.push({ cycle, fluor });
      }
    }
    return map;
  }

  /** Plate Setup: pull sample names. */
  function parsePlateSetup(text) {
    const lines = splitLines(text).filter((l) => l.trim().length);
    if (lines.length < 2) return new Map();
    const header = lines[0].split('\t').map((c) => cleanCell(c).toLowerCase());
    const iWell = header.findIndex((h) => h === 'well');
    const iSample = header.findIndex((h) => h.startsWith('sample name'));
    const iName = header.findIndex((h) => h === 'well name');
    const map = new Map();
    if (iWell < 0) return map;
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split('\t');
      const well = cleanCell(c[iWell]);
      if (!well) continue;
      const sample = iSample >= 0 && !isNullish(c[iSample]) ? cleanCell(c[iSample]) : '';
      const wname = iName >= 0 && !isNullish(c[iName]) ? cleanCell(c[iName]) : '';
      if (!map.has(well)) map.set(well, { sampleName: sample, wellName: wname });
    }
    return map;
  }

  function fmtDur(d) {
    // "00:00:15" -> "15s", "00:02:00" -> "2m"
    const m = /^(\d+):(\d+):(\d+)$/.exec(d || '');
    if (!m) return d || '';
    const h = +m[1], mi = +m[2], s = +m[3];
    if (h) return `${h}h${mi ? mi + 'm' : ''}`;
    if (mi) return `${mi}m${s ? s + 's' : ''}`;
    return `${s}s`;
  }
  /** Thermal Profile: extract a one-line summary + cycle count. */
  function parseThermal(text) {
    const lines = splitLines(text).filter((l) => l.trim().length);
    if (lines.length < 2) return null;
    const header = lines[0].split('\t').map((c) => cleanCell(c).toLowerCase());
    const iSeg = header.findIndex((h) => h.startsWith('segment'));
    const iTemp = header.findIndex((h) => h.startsWith('temperature') && !h.includes('step'));
    const iDur = header.findIndex((h) => h.startsWith('duration'));
    const iCyc = header.findIndex((h) => h === 'cycle');
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split('\t').map(cleanCell);
      if (!c[iSeg]) continue;
      rows.push({ segment: c[iSeg], temp: c[iTemp], dur: c[iDur], cycle: parseInt(c[iCyc], 10) || 1 });
    }
    const maxCycle = rows.reduce((m, r) => Math.max(m, r.cycle), 0);
    const amp = rows.filter((r) => /ampl/i.test(r.segment));
    let summary = '';
    if (amp.length) {
      const steps = amp.map((r) => `${r.temp} °C ${fmtDur(r.dur)}`).join(' → ');
      summary = `${maxCycle}× [${steps}]`;
    }
    return { rows, maxCycle, summary };
  }
  function parseNotes(text) {
    const lines = splitLines(text).filter((l) => l.trim().length);
    if (lines.length < 2) return '';
    const c = lines[1].split('\t').map(cleanCell);
    const note = c[1] || '';
    return /no experiment notes/i.test(note) ? '' : note;
  }
  function stripSuffix(name) {
    // "CX169 IVH E D7 - Tabular Results.txt" -> "CX169 IVH E D7"
    return name.replace(/\.[^.]+$/, '').replace(/\s*-\s*(tabular results|amplification plots|plate setup|thermal profile|experiment notes).*$/i, '').trim();
  }

  const FILE_LABELS = {
    tabular: 'Tabular Results', amplification: 'Amplification Plots', platesetup: 'Plate Setup',
    thermal: 'Thermal Profile', notes: 'Experiment Notes', platelayout: 'Plate map (labels)', unknown: 'Not recognized',
  };

  /**
   * Parse a set of exported text files into a run.
   * @param {Array<{name: string, text: string}>} files
   * @returns {{ seen: Array<{name: string, type: string}>, run: (object|null), error: string }}
   */
  function parseFiles(files) {
    const parsed = { tabulars: [], amp: null, setup: null, thermal: null, notes: '', layout: null };
    const seen = [];
    for (const f of files) {
      if (f.text == null) { seen.push({ name: f.name, type: 'unknown' }); continue; }
      const type = detectType(f.text);
      seen.push({ name: f.name, type });
      if (type === 'tabular') parsed.tabulars.push({ name: f.name, res: parseTabular(f.text) });   // one plate per file
      else if (type === 'amplification') parsed.amp = parseAmplification(f.text);
      else if (type === 'platesetup') parsed.setup = parsePlateSetup(f.text);
      else if (type === 'thermal') parsed.thermal = parseThermal(f.text);
      else if (type === 'notes') parsed.notes = parseNotes(f.text);
      else if (type === 'platelayout') parsed.layout = parsePlateLayout(f.text);
    }
    if (!parsed.tabulars.length) return { seen, run: null, error: 'No Tabular Results file recognized. It is required — it holds the Cq values and calls.' };
    const bad = parsed.tabulars.find((t) => t.res.error);
    if (bad) return { seen, run: null, error: bad.res.error };

    const run = createRun();
    // Assign a unique plate id to each Tabular Results file, tag every record, and namespace
    // its well into a globally-unique key (r.well = plate␟A1) while keeping r.wellLabel for display.
    const usedIds = new Set();
    const plateIds = [];
    const allRecs = [];
    parsed.tabulars.forEach((t, i) => {
      let id = stripSuffix(t.name) || ('Plate ' + (i + 1));
      const base = id;
      let k = 2;
      while (usedIds.has(id)) id = base + ' (' + (k++) + ')';
      usedIds.add(id); plateIds.push(id);
      for (const r of t.res.recs) {
        r.plate = id;
        r.wellLabel = r.well;
        r.well = id + PSEP + r.well;
        allRecs.push(r);
      }
    });
    run.plates = plateIds;
    run.expName = plateIds.length > 1 ? `${plateIds.length} plates` : stripSuffix(parsed.tabulars[0].name);
    run.records = allRecs;
    run.thermal = parsed.thermal;
    run.notes = parsed.notes;
    run.wellsPresent = new Set(run.records.map((r) => r.well));

    // Amplification traces + Plate Setup key by the plain well label. With multiple plates their
    // wells collide, so curve overlay + custom-threshold recompute are limited to single-plate loads.
    const singlePlate = run.plates.length === 1;
    for (const r of run.records) {
      run.byKey.set(r.well + '|' + r.dye, r);
      const ampKey = r.wellLabel + '|' + r.dye;
      if (singlePlate && parsed.amp && parsed.amp.has(ampKey)) r.series = parsed.amp.get(ampKey);
      // remember the instrument values so a custom threshold / override can be reset
      r.cq0 = r.cq; r.call0 = r.call; r.threshold0 = r.threshold; r.target0 = r.target; r.wellType0 = r.wellType;
      if (run.thresholds[r.dye] == null && r.threshold != null) run.thresholds[r.dye] = r.threshold;
      // sample name: prefer Plate Setup, else any non-empty Well Name from tabular
      if (run.sampleByWell[r.well] == null) {
        let s = '';
        if (parsed.setup && parsed.setup.has(r.wellLabel)) s = parsed.setup.get(r.wellLabel).sampleName || '';
        if (!s && r.wellName) s = r.wellName;
        run.sampleByWell[r.well] = s;
      }
    }
    if (parsed.layout) applyLayoutMaps(run, parsed.layout);
    applyWellTypes(run);
    applySampleNames(run);
    applyTargetNames(run);
    run.dyes = uniq(run.records.map((r) => r.dye)).filter(Boolean);
    recomputeTargets(run);
    return { seen, run, error: '' };
  }

  /** Resolve a plain/plate-qualified well label to the run's uid(s). */
  function resolveWellKey(run, k) {
    const idx = k.indexOf(PSEP);
    const plate = idx >= 0 ? k.slice(0, idx) : '';
    const well = idx >= 0 ? k.slice(idx + PSEP.length) : k;
    if (plate) return run.wellsPresent.has(plate + PSEP + well) ? [plate + PSEP + well] : [];
    if (run.plates.length === 1) { const u = run.plates[0] + PSEP + well; return run.wellsPresent.has(u) ? [u] : []; }
    // multi-plate with no Plate column: apply to that well on every plate
    return run.plates.map((p) => p + PSEP + well).filter((u) => run.wellsPresent.has(u));
  }
  /** Apply parsePlateLayout() maps (imported label CSV) to the run's override maps. */
  function applyLayoutMaps(run, layout) {
    const each = (map, fn) => { if (!map) return; for (const [k, v] of map) resolveWellKey(run, k).forEach((u) => fn(u, v)); };
    each(layout.samples, (u, name) => { run.sampleByWell[u] = name; run.userNamed.add(u); });
    each(layout.groups, (u, grp) => { run.userGroup[u] = grp; });
    each(layout.genes, (u, gene) => {
      for (const r of run.records) if (r.well === u) run.targetByKey[r.well + '|' + r.dye] = gene;
    });
    each(layout.types, (u, typ) => { run.typeByWell[u] = typ; });
    each(layout.excluded, (u, dyes) => {
      for (const r of run.records) if (r.well === u && dyes.includes(r.dye)) run.excluded.add(recKey(r));
    });
  }

  function applySampleNames(run) {
    for (const r of run.records) r.sampleName = run.sampleByWell[r.well] || '';
  }
  function applyTargetNames(run) {
    for (const r of run.records) {
      const o = run.targetByKey[r.well + '|' + r.dye];
      r.target = (o != null && o !== '') ? o : r.target0;
    }
  }
  function applyWellTypes(run) {
    for (const r of run.records) {
      if (r.wellType0 === undefined) r.wellType0 = r.wellType;
      const o = run.typeByWell[r.well];
      r.wellType = o ? o : r.wellType0;
    }
  }
  function recomputeTargets(run) {
    run.targets = uniq(run.records.map((r) => r.target)).filter(Boolean);
  }

  // ── Threshold / Cq ──────────────────────────────────────────────────────────
  /** Cq as the (interpolated) cycle where ΔR crosses the threshold. */
  function computeCq(series, thr) {
    if (!series || !series.length || thr == null) return null;
    if (series[0].fluor >= thr) return series[0].cycle;
    for (let i = 1; i < series.length; i++) {
      const a = series[i - 1], b = series[i];
      if (a.fluor < thr && b.fluor >= thr) {
        const f = (thr - a.fluor) / (b.fluor - a.fluor);
        return a.cycle + f * (b.cycle - a.cycle);
      }
    }
    return null;
  }
  /** Recompute Cq + call for one dye from its threshold (or restore instrument values). */
  function refreshDyeCq(run, dye) {
    const recs = run.records.filter((r) => r.dye === dye);
    if (!run.customThr[dye]) {
      for (const r of recs) { r.cq = r.cq0; r.call = r.call0; r.threshold = r.threshold0; }
      return;
    }
    const thr = run.thresholds[dye];
    for (const r of recs) {
      r.threshold = thr;
      if (r.series && r.series.length) { r.cq = computeCq(r.series, thr); r.call = r.cq != null ? '+' : '-'; }
      else { r.cq = null; r.call = '-'; }
    }
  }
  function dyeHasSeries(run, dye) {
    return run.records.some((r) => r.dye === dye && r.series && r.series.length);
  }
  /** Set a custom threshold for a dye. @returns {boolean} false when not applicable. */
  function setThreshold(run, dye, val) {
    if (!dyeHasSeries(run, dye)) return false;
    if (!Number.isFinite(val) || val <= 0) return false;
    run.thresholds[dye] = val;
    run.customThr[dye] = true;
    refreshDyeCq(run, dye);
    return true;
  }
  function resetThreshold(run, dye) {
    run.customThr[dye] = false;
    const r0 = run.records.find((r) => r.dye === dye && r.threshold0 != null);
    if (r0) run.thresholds[dye] = r0.threshold0;
    refreshDyeCq(run, dye);
  }
  function bestDye(run) {
    let best = run.dyes[0] || '', bestN = -1;
    for (const d of run.dyes) {
      const n = run.records.filter((r) => r.dye === d && r.call === '+').length;
      if (n > bestN) { bestN = n; best = d; }
    }
    return best;
  }

  // ── Labelling ───────────────────────────────────────────────────────────────
  /**
   * Assign (or clear with '') a Sample / Group / Gene label / Well type for many wells.
   * Gene labels apply to the given dye (v1: the current plate dye).
   * @param {object} run
   * @param {Iterable<string>} wells uids
   * @param {'sample'|'group'|'target'|'type'} field
   * @param {string} name
   * @param {string} dye
   */
  function assignLabels(run, wells, field, name, dye) {
    const n = String(name == null ? '' : name).trim();
    const list = Array.from(wells);
    if (!list.length) return;
    if (field === 'target') {
      for (const w of list) {
        const key = w + '|' + dye;
        if (run.byKey.has(key)) run.targetByKey[key] = n;
      }
      applyTargetNames(run); recomputeTargets(run);
    } else if (field === 'group') {
      for (const w of list) {
        if (n) run.userGroup[w] = n; else delete run.userGroup[w];
      }
    } else if (field === 'type') {
      for (const w of list) {
        if (n && WELL_TYPES.includes(n)) run.typeByWell[w] = n; else delete run.typeByWell[w];
      }
      applyWellTypes(run);
    } else {
      for (const w of list) {
        run.sampleByWell[w] = n;
        if (n) run.userNamed.add(w); else run.userNamed.delete(w);
      }
    }
    applySampleNames(run);
  }
  function setSample(run, well, name) { assignLabels(run, [well], 'sample', name, ''); }

  /** Exclude (on=true) or include wells (keys "uid|dye"). */
  function setExcluded(run, keys, on) {
    for (const k of keys) { if (on) run.excluded.add(k); else run.excluded.delete(k); }
  }

  // ── Grouped summary + replicate QC ──────────────────────────────────────────
  function groupKey(r) { return (r.sampleName || r.well) + '|' + r.target + '|' + r.dye; }
  /**
   * Technical-replicate groups (sample × target × dye). Excluded records are
   * listed in g.excludedRecs and left out of g.recs and every statistic.
   */
  function buildGroups(run) {
    const groups = new Map();
    for (const r of run.records) {
      const k = groupKey(r);
      if (!groups.has(k)) groups.set(k, { sample: r.sampleName || r.well, target: r.target, dye: r.dye, recs: [], excludedRecs: [] });
      if (isExcluded(run, r)) groups.get(k).excludedRecs.push(r);
      else groups.get(k).recs.push(r);
    }
    for (const g of groups.values()) {
      const cqs = g.recs.filter((r) => r.cq != null).map((r) => r.cq);
      g.n = g.recs.length;
      g.nPos = g.recs.filter((r) => r.call === '+').length;
      g.meanCq = cqs.length ? mean(cqs) : null;
      g.sdCq = cqs.length > 1 ? sd(cqs) : null;
    }
    return groups;
  }
  // Replicate QC: in groups whose Cq SD exceeds the threshold, the well deviating most from the
  // group median is flagged. Needs ≥3 replicates so a single outlier is distinguishable. Keyed "UID|DYE".
  function outlierKeys(run, groups) {
    const set = new Set();
    for (const g of (groups || buildGroups(run)).values()) {
      if (g.sdCq == null || g.sdCq <= run.qcSdThr) continue;
      const cqRecs = g.recs.filter((r) => r.cq != null);
      if (cqRecs.length < 3) continue;
      const med = median(cqRecs.map((r) => r.cq));
      let worst = null, dev = -1;
      for (const r of cqRecs) { const d = Math.abs(r.cq - med); if (d > dev) { dev = d; worst = r; } }
      if (worst) set.add(worst.well + '|' + worst.dye);
    }
    return set;
  }

  // ── Detection / sample helpers ──────────────────────────────────────────────
  // Below detection (n.d.): missing Cq, Undetermined, or Cq above the LOD cutoff (§5.2.5).
  function cqIsND(run, cq) { return cq == null || cq > run.lodCutoff; }
  function targetsWithCq(run) {
    return run.targets.filter((t) => run.records.some((r) => r.target === t && r.cq != null && !isExcluded(run, r)));
  }
  function namedSamples(run) {
    return uniq(run.records.filter((r) => r.sampleName && !isControlRec(run, r) && !isExcluded(run, r)).map((r) => r.sampleName));
  }
  function cqsFor(run, sample, target, plate) {
    return run.records
      .filter((r) => (r.sampleName || r.well) === sample && r.target === target && !cqIsND(run, r.cq) &&
        (plate == null || r.plate === plate) && !isExcluded(run, r))
      .map((r) => r.cq);
  }
  function meanCqFor(run, sample, target, plate) {
    const cqs = cqsFor(run, sample, target, plate);
    return cqs.length ? mean(cqs) : null;
  }

  // ── Efficiency (D-16 exception b: fractional-efficiency guard) ──────────────
  /**
   * Interpret one exported Efficiency value as an amplification factor E.
   * v > 2 → percent (98.2 → 1.982, v1 behaviour); 1.25 ≤ v ≤ 2 → already E
   * (1.98 → 1.98); 0 < v < 1.25 → fraction (0.95 → 1.95). Else null.
   * @returns {{E: number, format: string}|null}
   */
  function effValueToE(v) {
    if (!Number.isFinite(v) || v <= 0) return null;
    if (v > 2) return { E: 1 + v / 100, format: 'percent' };
    if (v >= 1.25) return { E: v, format: 'factor' };
    return { E: 1 + v, format: 'fraction' };
  }
  /**
   * Mean amplification efficiency E for one or more genes, with its source.
   * Prefers a fitted standard-curve E, else the exported per-well Efficiency,
   * else 2.0 (100 %, source 'default').
   * @returns {{E: number, source: 'standard'|'export'|'default', format: (string|null), outOfRange: boolean}}
   */
  function effInfo(run, genes) {
    const info = (E, source, format) => ({ E, source, format: format || null, outOfRange: !(E >= E_MIN && E <= E_MAX) });
    const fits = stdCurveByGene(run);
    const fitted = genes.map((g) => (fits[g] || {}).E).filter((v) => v != null && isFinite(v));
    if (fitted.length) return info(mean(fitted), 'standard');
    const effs = run.records.filter((r) => genes.includes(r.target) && r.eff != null && !isExcluded(run, r)).map((r) => r.eff);
    if (!effs.length) return info(2.0, 'default');
    if (effs.every((v) => v > 2)) return info(1 + mean(effs) / 100, 'export', 'percent');   // v1 path, unchanged
    const conv = effs.map(effValueToE).filter(Boolean);
    if (!conv.length) return info(2.0, 'default');
    const formats = uniq(conv.map((c) => c.format));
    return info(mean(conv.map((c) => c.E)), 'export', formats.length === 1 ? formats[0] : 'mixed');
  }
  function effForGenes(run, genes) { return effInfo(run, genes).E; }

  // Combined reference Cq for a sample = mean Cq across the selected reference genes
  // (the arithmetic mean of Cq equals the geometric mean of quantities — geNorm-style).
  function refCqFor(run, sample, refs, plate) {
    if (!refs.length) return null;
    const vals = refs.map((t) => meanCqFor(run, sample, t, plate));
    if (vals.some((v) => v == null)) return null;       // require every reference for the sample
    return mean(vals);
  }
  // Which plate a biological-replicate sample lives on (its first record's plate).
  function plateOfSample(run, sample) {
    const r = run.records.find((rr) => (rr.sampleName || rr.well) === sample);
    return r ? r.plate : null;
  }
  // Samples that appear on ≥2 plates (candidate inter-plate calibrators, §5.7).
  function crossPlateSamples(run) {
    const byName = new Map();
    for (const r of run.records) {
      if (!r.sampleName) continue;
      if (!byName.has(r.sampleName)) byName.set(r.sampleName, new Set());
      byName.get(r.sampleName).add(r.plate);
    }
    return Array.from(byName.entries()).filter(([, ps]) => ps.size >= 2).map(([n]) => n);
  }
  // Samples for ΔΔCq: named biological replicates if any, else fall back to well ids.
  function ddSamples(run) {
    const named = namedSamples(run);
    if (named.length) return named;
    return uniq(run.records.filter((r) => !isControlRec(run, r)).map((r) => r.sampleName || r.well)).filter(Boolean);
  }
  // Experimental group of a sample: an explicit per-well override wins, else the naming convention.
  function groupOf(run, sample) {
    for (const r of run.records) {
      if ((r.sampleName || r.well) === sample) {
        const ov = run.userGroup[r.well];
        if (ov != null && ov !== '') return ov;
      }
    }
    return parseSampleAnnotation(sample).group || sample;   // eslint-disable-line no-undef
  }
  function ddGroupMap(run) {
    const m = new Map();
    for (const s of ddSamples(run)) {
      const g = groupOf(run, s);
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(s);
    }
    return m;
  }
  function autoControlGroup(names) {
    return names.find((n) => CONTROL_GROUP_RE.test(n)) || names[0] || '';
  }
  // Holm–Bonferroni step-down adjustment; mutates each test object's .pAdj (MIQE #10).
  function holmAdjust(tests) {
    const valid = tests.filter((t) => t && t.p != null && !isNaN(t.p));
    const m = valid.length;
    valid.sort((a, b) => a.p - b.p);
    let prev = 0;
    valid.forEach((t, i) => {
      const adj = Math.min(1, Math.max(prev, (m - i) * t.p));
      t.pAdj = adj; prev = adj;
    });
  }

  // ── Standard curve: E = 10^(−1/slope) per gene from Standard wells ──────────
  // Cached on the run; the key is the actual point set, so threshold / LOD /
  // label / exclusion changes always refit (v1 keyed on counts and missed them).
  function stdPointsByGene(run) {
    const byGene = {};
    for (const r of run.records) {
      if (!/standard/i.test(r.wellType || '')) continue;
      if (r.quantity == null || r.quantity <= 0 || cqIsND(run, r.cq)) continue;
      if (isExcluded(run, r)) continue;
      (byGene[r.target] = byGene[r.target] || []).push({ quantity: r.quantity, cq: r.cq, well: r.well, dye: r.dye });
    }
    return byGene;
  }
  function stdCurveByGene(run) {
    const byGene = stdPointsByGene(run);
    const key = JSON.stringify(Object.keys(byGene).map((g) => [g, byGene[g].map((p) => [p.quantity, p.cq])]));
    if (run._std && run._std.key === key) return run._std.value;
    const out = {};
    for (const g of Object.keys(byGene)) {
      const fit = stdCurveFit(byGene[g].map((p) => ({ quantity: p.quantity, cq: p.cq })));   // eslint-disable-line no-undef
      if (fit) out[g] = fit;
    }
    run._std = { key, value: out };
    return out;
  }

  // ── geNorm reference-gene stability: M across candidate references ──────────
  function genormForRefs(run) {
    const refs = Array.from(run.ddRefs);
    if (refs.length < 2) return null;
    const samples = ddSamples(run);
    const cqByGene = {};
    for (const g of refs) cqByGene[g] = samples.map((s) => { const v = meanCqFor(run, s, g); return v == null ? NaN : v; });
    return genormM(cqByGene);   // eslint-disable-line no-undef
  }

  // ── ΔΔCq computation (biological-replicate based, control-group baseline) ──
  // Inter-plate calibrator offset per plate for a gene t (§5.7).
  function interPlateOffsets(run, t, refs) {
    const cal = run.interPlateCal;
    if (!cal || run.plates.length < 2) return null;
    const per = {};
    for (const p of run.plates) {
      const tgt = meanCqFor(run, cal, t, p), rf = refCqFor(run, cal, refs, p);
      if (tgt != null && rf != null) per[p] = tgt - rf;
    }
    const ps = Object.keys(per);
    if (ps.length < 2) return null;                  // need the calibrator on ≥2 plates
    const gm = mean(ps.map((p) => per[p]));
    const off = {};
    for (const p of ps) off[p] = per[p] - gm;
    return off;
  }
  /**
   * ΔΔCq per group × gene of interest (frozen v1 statistics). Each row also
   * carries `reps` (per-replicate detail, additive in v2) for exports.
   */
  function ddCompute(run) {
    const refs = Array.from(run.ddRefs);
    const cal = run.interPlateCal;
    const goi = targetsWithCq(run).filter((t) => !run.ddRefs.has(t));
    const gmap = ddGroupMap(run);
    // The inter-plate calibrator is a correction sample, not an experimental group.
    const groupNames = Array.from(gmap.keys()).filter((g) => !(cal && gmap.get(g).length === 1 && gmap.get(g)[0] === cal));
    const control = groupNames.includes(run.ddControlGroup) ? run.ddControlGroup : autoControlGroup(groupNames);
    const effCorr = run.ddEffCorr, paired = run.pairedDesign;
    const eRef = effForGenes(run, refs);
    const rows = [], tests = [];
    let ipApplied = false;
    for (const t of goi) {
      const eTgt = effForGenes(run, [t]);
      const base = effCorr ? eTgt : 2;
      const offsets = interPlateOffsets(run, t, refs);
      if (offsets) ipApplied = true;
      const repByGroup = new Map();
      for (const g of groupNames) {
        const arr = [];
        for (const s of gmap.get(g)) {
          const plate = plateOfSample(run, s);
          let tgtCq = meanCqFor(run, s, t, plate);
          const refCq = refCqFor(run, s, refs, plate);
          if (tgtCq == null || refCq == null) continue;
          if (offsets && offsets[plate] != null) tgtCq -= offsets[plate];   // inter-plate calibration
          arr.push({ sample: s, plate, tgtCq, refCq, dCq: tgtCq - refCq });
        }
        repByGroup.set(g, arr);
      }
      const ctrl = repByGroup.get(control) || [];
      const ctrlDeltas = ctrl.map((r) => r.dCq);
      const ctrlMeanDCq = ctrlDeltas.length ? mean(ctrlDeltas) : null;
      const calTgt = ctrl.length ? mean(ctrl.map((r) => r.tgtCq)) : null;
      const calRef = ctrl.length ? mean(ctrl.map((r) => r.refCq)) : null;
      for (const g of groupNames) {
        const reps = repByGroup.get(g);
        if (!reps.length) continue;
        const isCtrl = g === control;
        const detail = reps.map((r) => {
          let ddCq = ctrlMeanDCq != null ? r.dCq - ctrlMeanDCq : null;
          if (paired && isCtrl) ddCq = 0;
          let fold = null;
          if (effCorr && calTgt != null) {
            fold = Math.pow(eTgt, calTgt - r.tgtCq) / Math.pow(eRef, calRef - r.refCq);
          } else if (ddCq != null) {
            fold = Math.pow(2, -ddCq);
          }
          return { sample: r.sample, plate: r.plate, tgtCq: r.tgtCq, refCq: r.refCq, dCq: r.dCq, ddCq, fold };
        });
        const dCqs = detail.map((r) => r.dCq);
        const nB = dCqs.length;
        const meanDCq = mean(dCqs);
        const sdDCq = nB > 1 ? sd(dCqs) : null;
        const ddCq = (paired && isCtrl) ? 0 : (ctrlMeanDCq != null ? meanDCq - ctrlMeanDCq : null);
        const meanFold = ddCq != null ? Math.pow(base, -ddCq) : null;
        // 95% CI in ΔCq space (t-based) mapped to fold; control keeps its own error (§5.6.3)
        let ciLoFold = null, ciHiFold = null, ciHalf = null;
        if (nB > 1 && sdDCq != null && ddCq != null && !(paired && isCtrl)) {
          ciHalf = tCritical(nB - 1) * sdDCq / Math.sqrt(nB);   // eslint-disable-line no-undef
          ciLoFold = meanFold * Math.pow(base, -ciHalf);
          ciHiFold = meanFold * Math.pow(base, ciHalf);
        }
        const repFolds = detail.map((r) => r.fold).filter((v) => v != null && isFinite(v) && v > 0);
        let tt = null;
        if (!isCtrl && ctrlDeltas.length >= 2 && dCqs.length >= 2) {
          tt = tTestTwoSided(dCqs, ctrlDeltas);   // eslint-disable-line no-undef
          if (tt) tests.push(tt);
        }
        rows.push({ group: g, target: t, isControl: isCtrl, nBio: nB,
          nWells: reps.reduce((s, r) => s + cqsFor(run, r.sample, t).length, 0),
          meanDCq, ddCq, meanFold, sdDCq, ciLoFold, ciHiFold, repFolds, ttest: tt, reps: detail });
      }
    }
    holmAdjust(tests);
    return { rows, control, groupNames, interPlateApplied: ipApplied };
  }

  /**
   * Auto-picks that v1 made while rendering the ΔΔCq controls: housekeeping
   * references (first time ≥2 genes exist), the control group and the
   * inter-plate calibrator. Call after every change that v1 re-rendered on.
   */
  function syncDdDefaults(run) {
    const tgts = targetsWithCq(run);
    if (!run.ddRefsInit && tgts.length >= 2) {
      tgts.filter((t) => HOUSEKEEPING.test(t)).forEach((t) => run.ddRefs.add(t));
      run.ddRefsInit = true;
    }
    for (const r of Array.from(run.ddRefs)) if (!tgts.includes(r)) run.ddRefs.delete(r);
    const groupNames = Array.from(ddGroupMap(run).keys());
    if (!run.ddControlInit && groupNames.length) { run.ddControlGroup = autoControlGroup(groupNames); run.ddControlInit = true; }
    if (!groupNames.includes(run.ddControlGroup)) run.ddControlGroup = autoControlGroup(groupNames);
    const calCands = run.plates.length > 1 ? crossPlateSamples(run) : [];
    if (calCands.length) {
      if (!run.interPlateInit) {
        run.interPlateCal = calCands.find((n) => /cal|ipc|link|inter|reference sample/i.test(n)) || calCands[0];
        run.interPlateInit = true;
      }
      // v2: an explicit "none" (run.interPlateNone, set by the UI) sticks; v1 reset it on the next render.
      if (!calCands.includes(run.interPlateCal) && !(run.interPlateNone && run.interPlateCal === '')) run.interPlateCal = calCands[0];
    } else {
      run.interPlateCal = '';
    }
    return { targets: tgts, groupNames, calCandidates: calCands };
  }
  /** Why ΔΔCq cannot run yet ('' when ready). */
  function ddGateMessage(run) {
    const tgts = targetsWithCq(run);
    const refs = Array.from(run.ddRefs);
    const goi = tgts.filter((t) => !run.ddRefs.has(t));
    const groupNames = Array.from(ddGroupMap(run).keys());
    if (tgts.length < 2) return 'ΔΔCq needs at least two genes with Cq. Label wells with a Gene in Annotate (e.g. a target and a housekeeping gene).';
    if (!refs.length) return 'Select at least one reference (housekeeping) gene.';
    if (!goi.length) return 'All genes are marked as reference — leave at least one gene of interest unselected.';
    if (groupNames.length < 2) return 'ΔΔCq needs ≥2 experimental groups (e.g. Control and Treatment). Name samples like "Control_1"/"Treat_1" or set Group explicitly in Annotate.';
    return '';
  }
  /** Pseudoreplication / low-power warning for a ddCompute() result. */
  function replicationWarning(rows) {
    const groups = uniq(rows.map((r) => r.group));
    const nByGroup = {};
    rows.forEach((r) => { nByGroup[r.group] = Math.max(nByGroup[r.group] || 0, r.nBio); });
    const singles = groups.filter((g) => (nByGroup[g] || 0) < 2);
    const thin = groups.filter((g) => (nByGroup[g] || 0) >= 2 && (nByGroup[g] || 0) < 3);
    if (singles.length) return { kind: 'single', groups: singles };
    if (thin.length) return { kind: 'thin', groups: thin };
    return null;
  }

  // ── QC checks (§5.2) → [{status, name, detail(html), tag}] ──────────────────
  function isSybr(run) { return run.dyes.some((d) => /sybr/i.test(d)); }
  function qcItem(status, name, detail, tag) { return { status, name, detail, tag: tag === undefined ? null : tag }; }
  function qcChecks(run, groupsIn) {
    const items = [];
    const live = run.records.filter((r) => !isExcluded(run, r));
    const groups = groupsIn || buildGroups(run);
    // Check 1: technical-replicate Cq SD < threshold
    const grp = Array.from(groups.values()).filter((g) => g.sdCq != null);
    const bad = grp.filter((g) => g.sdCq > run.qcSdThr);
    if (!grp.length) items.push(qcItem('na', 'Check 1 · Technical replicate Cq SD', 'No replicate groups with ≥2 wells yet.', 'mandatory'));
    else items.push(qcItem(bad.length ? 'warn' : 'pass', 'Check 1 · Technical replicate Cq SD < ' + run.qcSdThr,
      bad.length ? `${bad.length} of ${grp.length} groups exceed SD ${run.qcSdThr} — see the summary table; redo or mark outliers.`
        : `All ${grp.length} replicate groups within SD ${run.qcSdThr}.`, 'mandatory'));
    // Check 2: NTC no signal
    const ntc = live.filter((r) => /no template|ntc/i.test(r.wellType || ''));
    const ntcPos = ntc.filter((r) => r.call === '+' || (!cqIsND(run, r.cq)));
    if (!ntc.length) items.push(qcItem('na', 'Check 2 · NTC no signal', 'No NTC (no-template control) wells found in the export. Label them by Well Type.', 'mandatory · MIQE'));
    else items.push(qcItem(ntcPos.length ? 'fail' : 'pass', 'Check 2 · NTC no signal',
      ntcPos.length ? `${ntcPos.length} NTC well(s) show signal (Cq ≤ ${run.lodCutoff} or a positive call) → reagent contamination or primer-dimer; the whole plate is unusable (§4.5.3).`
        : `${ntc.length} NTC well(s), all below detection.`, 'mandatory · MIQE'));
    // Check 3: NRT control present / signal
    const nrt = live.filter((r) => /no rt|nrt/i.test(r.wellType || ''));
    const nrtPos = nrt.filter((r) => !cqIsND(run, r.cq));
    if (!nrt.length) items.push(qcItem('info', 'Check 3 · NRT (no-RT) control', 'No NRT wells on this plate. NRT need not be on every plate, but must exist for first primer validation and each new RNA batch (§2.5.2). MIQE 2.0: essential→desirable once DNA-free is validated.', 'MIQE'));
    else items.push(qcItem(nrtPos.length ? 'warn' : 'pass', 'Check 3 · NRT (no-RT) control',
      nrtPos.length ? `${nrtPos.length} NRT well(s) show signal → gDNA background; quantify with- vs without-RT copies before trusting low-Cq targets.`
        : `${nrt.length} NRT well(s), all below detection — DNA-free confirmed on this plate.`, 'MIQE'));
    // Check 4: melt curve single peak (SYBR only)
    if (!isSybr(run)) items.push(qcItem('na', 'Check 4 · Melt curve single peak', 'Dyes are probe-based (e.g. TaqMan) — melt-curve check does not apply.', 'SYBR only · MIQE'));
    else {
      const hasTm = run.records.some((r) => r.tm != null);
      items.push(qcItem(hasTm ? 'info' : 'na', 'Check 4 · Melt curve single peak (SYBR)',
        hasTm ? 'Tm values present — inspect for a single dissociation peak per assay.'
          : 'No melt / Tm data in this export. Add the dissociation-curve export (or a Tm column) to verify single-peak specificity (§3.3.2).', 'SYBR only · MIQE'));
    }
    // Check 5: Cq cutoff / below-detection counts
    const withCq = live.filter((r) => !isControlRec(run, r) && r.cq != null);
    const suspect = withCq.filter((r) => r.cq > 35 && r.cq <= run.lodCutoff).length;
    const belowLod = withCq.filter((r) => r.cq > run.lodCutoff).length;
    items.push(qcItem(belowLod || suspect ? 'warn' : 'pass', 'Check 5 · Cq cutoff & LOD',
      `${suspect} well(s) with Cq 35–${run.lodCutoff} (suspect); ${belowLod} well(s) above ${run.lodCutoff} treated as below detection (n.d.), excluded from ΔCq/stats. ` +
      'Report LOD + LLOQ per assay from a dilution series for clinical/high-impact work.', 'mandatory · MIQE'));
    // Design checks: biological n and reference count
    const gmap = ddGroupMap(run);
    const smallGroups = Array.from(gmap.entries()).filter(([, ss]) => ss.length < 3).map(([g]) => g);
    if (gmap.size) items.push(qcItem(smallGroups.length ? 'warn' : 'pass', 'Design · Biological n ≥ 3 per group',
      smallGroups.length ? `Group(s) ${smallGroups.map(esc).join(', ')} have < 3 biological replicates (distinct sample names).`
        : `All ${gmap.size} groups have ≥ 3 biological replicates.`, 'mandatory'));
    const nRef = Array.from(run.ddRefs).length;
    items.push(qcItem(nRef >= 2 ? 'pass' : (nRef === 1 ? 'warn' : 'na'), 'Design · Reference genes ≥ 2',
      nRef >= 2 ? `${nRef} reference genes selected — normalize on their mean (geNorm-style).`
        : nRef === 1 ? 'Only 1 reference gene. MIQE expects a validated panel of ≥ 2 (geNorm/RefFinder M < 0.5).'
          : 'No reference gene selected yet.', 'MIQE'));
    // Multi-plate design: every plate must hold both control and treatment (§5.7).
    if (run.plates.length > 1) {
      const groupsByPlate = {};
      for (const r of run.records) {
        if (!r.sampleName || isControlRec(run, r) || r.sampleName === run.interPlateCal) continue;
        const g = groupOf(run, r.sampleName);
        (groupsByPlate[r.plate] = groupsByPlate[r.plate] || new Set()).add(g);
      }
      const singleGroupPlates = run.plates.filter((p) => (groupsByPlate[p] || new Set()).size === 1);
      const hasCal = !!run.interPlateCal;
      items.push(qcItem(singleGroupPlates.length ? (hasCal ? 'warn' : 'fail') : 'pass',
        'Design · Each plate holds control + treatment (§5.7)',
        singleGroupPlates.length
          ? `Plate(s) ${singleGroupPlates.map(esc).join(', ')} carry only one experimental group — group differences are confounded with plate/batch. ` +
            (hasCal ? `An inter-plate calibrator (${esc(run.interPlateCal)}) is correcting offsets, but balanced plates are still preferred.` : 'Add an inter-plate calibrator, or split groups across plates so each plate has both.')
          : `All ${run.plates.length} plates carry more than one group — plate offset cancels in ΔΔCq.`, 'MIQE'));
    }
    // v2 additions (only present when they apply, so v1 outputs stay identical)
    if (run.excluded.size) {
      items.push(qcItem('info', 'Excluded wells', `${run.excluded.size} well(s) excluded by you — left out of replicate means, standard curves, ΔCq and these checks. They stay struck through in every table.`, 'v2'));
    }
    return items;
  }
  /** Overall run verdict for the status pill: worst of pass/warn/fail ('na' when nothing checked). */
  function qcVerdict(items) {
    if (items.some((i) => i.status === 'fail')) return 'fail';
    if (items.some((i) => i.status === 'warn')) return 'warn';
    if (items.some((i) => i.status === 'pass')) return 'pass';
    return 'na';
  }

  // ── MIQE 2.0 essential checklist (Appendix A) ────────────────────────────────
  function miqeChecks(run) {
    const items = [];
    const live = run.records.filter((r) => !isExcluded(run, r));
    items.push(qcItem('info', '1 · Primer/probe sequences published', 'Provide in supplementary — not derivable from the run.'));
    const gm = genormForRefs(run);
    const worstM = gm && gm.ranked.length ? gm.ranked[gm.ranked.length - 1].m : null;
    const nRef = Array.from(run.ddRefs).length;
    items.push(qcItem(nRef >= 2 ? (worstM != null && worstM < 0.5 ? 'pass' : 'warn') : 'na',
      '2 · Reference gene panel + geNorm validation',
      nRef >= 2 ? `${nRef} references; geNorm M (max) = ${worstM != null ? worstM.toFixed(2) : '—'} (target < 0.5).`
        : 'Select ≥ 2 reference genes to compute geNorm M.'));
    const fits = stdCurveByGene(run); const nFit = Object.keys(fits).length;
    items.push(qcItem(nFit ? 'pass' : 'na', '3 · PCR efficiency per primer pair',
      nFit ? `${nFit} gene(s) have a standard-curve efficiency (see the Standard curve table).`
        : 'Add Standard wells with Quantity to fit efficiency, or report it from a dilution series.'));
    const gmap = ddGroupMap(run);
    const allBio3 = gmap.size && Array.from(gmap.values()).every((ss) => ss.length >= 3);
    items.push(qcItem(gmap.size ? (allBio3 ? 'pass' : 'warn') : 'na', '4 · Biological n stated (n ≥ 3)',
      gmap.size ? Array.from(gmap.entries()).map(([g, ss]) => `${esc(g)}: n=${ss.length}`).join(' · ') : 'Name samples by group to establish n.'));
    items.push(qcItem('pass', '5 · Statistics performed on ΔCq', 'This tool runs the two-tailed t-test on ΔCq (not fold), per Yuan 2006.'));
    const ntc = live.filter((r) => /no template|ntc/i.test(r.wellType || ''));
    const ntcClean = ntc.length && !ntc.some((r) => r.call === '+' || !cqIsND(run, r.cq));
    items.push(qcItem(ntc.length ? (ntcClean ? 'pass' : 'fail') : 'na', '6 · NTC results reported',
      ntc.length ? (ntcClean ? `${ntc.length} NTC well(s), clean.` : 'NTC shows signal — see Check 2.') : 'No NTC wells labelled.'));
    const nrt = live.filter((r) => /no rt|nrt/i.test(r.wellType || ''));
    items.push(qcItem(nrt.length ? 'pass' : 'info', '7 · NRT results (essential first time)',
      nrt.length ? `${nrt.length} NRT well(s) present.` : 'Report NRT for first primer validation / new RNA batch (desirable once DNA-free).'));
    items.push(qcItem(!isSybr(run) ? 'na' : (run.records.some((r) => r.tm != null) ? 'pass' : 'warn'), '8 · Melt curve single peak (SYBR)',
      !isSybr(run) ? 'Probe chemistry — not applicable.' : (run.records.some((r) => r.tm != null) ? 'Tm data present.' : 'No melt/Tm data in this export — see Check 4.')));
    const hasCurves = run.records.some((r) => r.series && r.series.length);
    items.push(qcItem('warn', '9 · Raw Cq + raw fluorescence (RDES/RDML) — NEW',
      hasCurves ? 'Amplification curves loaded; export raw Cq + fluorescence in RDML for submission (MIQE 2.0 essential).'
        : 'MIQE 2.0 now requires raw Cq + fluorescence (RDML). Include the amplification data.'));
    items.push(qcItem(run.ddEffCorr ? 'pass' : 'warn', '10 · Efficiency-corrected quantity (not pure ΔΔCq)',
      run.ddEffCorr ? 'Efficiency-corrected (Pfaffl) fold is enabled.' : 'MIQE 2.0 recommends against pure ΔΔCq — enable efficiency correction (with a standard-curve E).'));
    items.push(qcItem('warn', '11 · LOD + LLOQ per assay — NEW', 'Determine from a dilution series and report both (MIQE 2.0).'));
    items.push(qcItem('info', '12 · Statistical power / sample-size justification — NEW', 'Justify n a priori (MIQE 2.0 new essential).'));
    return items;
  }

  // ── Methods paragraph generator (§5.8.5 template) ────────────────────────────
  function buildMethodsText(run, instrumentIn) {
    const instrument = (instrumentIn && String(instrumentIn).trim()) || '[instrument model]';
    const dye = run.dyes[0] || 'SYBR Green';
    const refs = Array.from(run.ddRefs);
    const refStr = refs.length ? refs.join(', ') : '[reference genes]';
    const gmap = ddGroupMap(run);
    const ns = Array.from(gmap.values()).map((ss) => ss.length);
    const nStr = ns.length ? (uniq(ns).length === 1 ? String(ns[0]) : `${Math.min(...ns)}–${Math.max(...ns)}`) : '[X]';
    const method = run.ddEffCorr ? 'the efficiency-corrected method (Pfaffl 2001)' : 'the ΔΔCq method (Livak & Schmittgen 2001)';
    const effLine = Object.keys(stdCurveByGene(run)).length
      ? 'PCR efficiency for each primer pair was determined from a standard curve (slope, R², E reported in supplementary).'
      : 'PCR efficiency for each primer pair was determined from a 5-point standard curve (slope, R², dynamic range reported in supplementary).';
    const plateLine = run.plates.length > 1
      ? (run.interPlateCal
        ? `Samples were distributed across ${run.plates.length} plates; an inter-plate calibrator (a shared cDNA run on every plate) was used to correct plate-to-plate variation. `
        : `Samples were distributed across ${run.plates.length} plates, with each plate containing both control and treatment so that plate effects cancel in the ΔΔCq. `)
      : '';
    return `Quantitative real-time PCR was performed using ${dye} chemistry on a ${instrument}. ` +
      `Each sample was assayed in technical triplicate (n = ${nStr} biological replicates per group). ` +
      plateLine +
      `Reference genes (${refStr}) were validated (geNorm M < 0.5) prior to use; normalization employed the arithmetic mean ` +
      `of Cq values from ${refs.length || '[N]'} reference genes (mathematically equivalent to the geometric mean of quantities). ` +
      `Relative expression was calculated using ${method}. Statistical comparison between groups was performed on ΔCq values ` +
      'using a two-tailed Student\'s t-test (Holm correction across targets for multiple testing). ' +
      `Cq > ${run.lodCutoff} or Undetermined was considered below LOD and shown as n.d. ${effLine} ` +
      'Reporting follows MIQE 2.0 guidelines (Bustin et al. 2025).';
  }

  // ── Formatting ──────────────────────────────────────────────────────────────
  function fmtP(p) { return p == null || isNaN(p) ? '—' : (p < 0.001 ? '<0.001' : p.toFixed(3)); }
  function sigStars(p) { return p == null || isNaN(p) ? '' : (p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : 'ns'); }
  function fmtFold(v) { return v == null || !isFinite(v) ? '—' : (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)); }

  // ── Results rows (filter + sort) ────────────────────────────────────────────
  /**
   * @param {object} run
   * @param {{dye?: string, call?: string, sort?: {col: string, dir: number}}} [opts]
   */
  function filterSortRows(run, opts) {
    const o = opts || {};
    let rows = run.records.slice();
    if (o.dye) rows = rows.filter((r) => r.dye === o.dye);
    if (o.call) rows = rows.filter((r) => r.call === o.call);
    const { col, dir } = o.sort || { col: 'well', dir: 1 };
    rows.sort((a, b) => {
      const x = a[col], y = b[col];
      if (col === 'well' || col === 'plate') { // plate then natural well order (row, then column number)
        if (a.plate !== b.plate) return String(a.plate).localeCompare(String(b.plate), undefined, { numeric: true }) * dir;
        if (a.row !== b.row) return (a.row - b.row) * dir;
        return (a.colIdx - b.colIdx) * dir;
      }
      if (x == null && y == null) return 0;
      if (x == null) return 1;   // nulls last
      if (y == null) return -1;
      if (typeof x === 'number') return (x - y) * dir;
      return String(x).localeCompare(String(y)) * dir;
    });
    return rows;
  }

  // ── Exports (CSV via labtoolsToCsv; v1 used '\n' line ends) ─────────────────
  const CSV_OPTS = { eol: '\n' };
  const toCsv = (rows) => labtoolsToCsv(rows, CSV_OPTS);   // eslint-disable-line no-undef
  function exportName(run, suffix) {
    const base = (run.expName || 'qpcr').replace(/[^\w.-]+/g, '_');
    return `${base}_${suffix}`;
  }
  /** Results table CSV (file: <exp>_results.csv). An "Excluded" column is appended only when wells are excluded. */
  function resultsCsv(run, rowsIn) {
    const multi = run.plates.length > 1;
    const withEx = run.excluded.size > 0;
    const head = [...(multi ? ['Plate'] : []), 'Well', 'Sample', 'Target', 'Dye', 'Cq', 'Call', 'Threshold', 'Baseline Start', 'Baseline End', 'Efficiency (%)', 'Quantity', ...(withEx ? ['Excluded'] : [])];
    const rows = [head];
    for (const r of (rowsIn || filterSortRows(run))) {
      rows.push([...(multi ? [r.plate] : []), r.wellLabel, r.sampleName, r.target, r.dye,
        r.cq != null ? r.cq.toFixed(3) : '', r.call || '',
        r.threshold != null ? r.threshold.toFixed(3) : '',
        r.blStart ?? '', r.blEnd ?? '',
        r.eff != null ? r.eff.toFixed(2) : '',
        r.quantity != null ? r.quantity : '', ...(withEx ? [isExcluded(run, r) ? 'yes' : ''] : [])]);
    }
    return toCsv(rows);
  }
  /** ΔΔCq summary CSV (file: <exp>_ddcq.csv). */
  function ddCsv(run, ddIn) {
    const { rows, control } = ddIn || ddCompute(run);
    const foldLabel = run.ddEffCorr ? 'Mean fold (Pfaffl)' : 'Mean fold (2^-ddCq)';
    const head = ['Group', 'Gene', 'Is control', 'n (bio)', 'Mean dCq', 'ddCq', foldLabel,
      'Fold CI low', 'Fold CI high', 'SD dCq', 't', 'df', 'p (dCq)', 'p adj (Holm)'];
    const out = [[`# Control group: ${control}`], head];
    for (const r of rows) {
      const tt = r.ttest;
      out.push([r.group, r.target, r.isControl ? 'yes' : 'no', String(r.nBio),
        r.meanDCq != null ? r.meanDCq.toFixed(3) : '',
        r.ddCq != null ? r.ddCq.toFixed(3) : '',
        r.meanFold != null ? r.meanFold.toFixed(4) : '',
        r.ciLoFold != null ? r.ciLoFold.toFixed(4) : '',
        r.ciHiFold != null ? r.ciHiFold.toFixed(4) : '',
        r.sdDCq != null ? r.sdDCq.toFixed(3) : '',
        tt ? tt.t.toFixed(3) : '', tt ? tt.df.toFixed(2) : '',
        tt ? tt.p.toFixed(4) : '', tt && tt.pAdj != null ? tt.pAdj.toFixed(4) : '']);
    }
    return toCsv(out);
  }
  /** Per-biological-replicate ΔΔCq CSV (new in v2; file: <exp>_replicates.csv). */
  function replicateCsv(run, ddIn) {
    const { rows, control } = ddIn || ddCompute(run);
    const foldLabel = run.ddEffCorr ? 'Fold (Pfaffl)' : 'Fold (2^-ddCq)';
    const multi = run.plates.length > 1;
    const out = [[`# Control group: ${control}`],
      ['Group', 'Gene', 'Sample', ...(multi ? ['Plate'] : []), 'Target Cq', 'Reference Cq', 'dCq', 'ddCq', foldLabel, 'Is control']];
    for (const r of rows) {
      for (const p of r.reps) {
        out.push([r.group, r.target, p.sample, ...(multi ? [p.plate] : []),
          p.tgtCq.toFixed(3), p.refCq.toFixed(3), p.dCq.toFixed(3),
          p.ddCq != null ? p.ddCq.toFixed(3) : '', p.fold != null && isFinite(p.fold) ? p.fold.toFixed(4) : '',
          r.isControl ? 'yes' : 'no']);
      }
    }
    return toCsv(out);
  }
  /**
   * Tab-separated block for a Prism "Grouped" table: one row per gene, one
   * column block per group with one sub-column per biological replicate.
   * @param {'fold'|'ddcq'|'dcq'} [metric='fold']
   */
  function prismTsv(run, metric, ddIn) {
    const m = metric || 'fold';
    const { rows } = ddIn || ddCompute(run);
    const genes = uniq(rows.map((r) => r.target));
    const groups = uniq(rows.map((r) => r.group));
    const width = {};
    for (const g of groups) width[g] = Math.max(1, ...rows.filter((r) => r.group === g).map((r) => r.reps.length));
    const val = (p) => {
      const v = m === 'dcq' ? p.dCq : m === 'ddcq' ? p.ddCq : p.fold;
      return v == null || !isFinite(v) ? '' : String(+v.toFixed(m === 'fold' ? 4 : 3));
    };
    const clean = (s) => String(s).replace(/[\t\r\n]+/g, ' ');
    const lines = [['Gene', ...groups.flatMap((g) => Array(width[g]).fill(clean(g)))].join('\t')];
    for (const t of genes) {
      const cells = [clean(t)];
      for (const g of groups) {
        const r = rows.find((x) => x.group === g && x.target === t);
        for (let i = 0; i < width[g]; i++) cells.push(r && r.reps[i] ? val(r.reps[i]) : '');
      }
      lines.push(cells.join('\t'));
    }
    return lines.join('\n');
  }
  /**
   * Plate, Well, Sample, Group, Gene labels — re-importable as a plate layout.
   * "Well Type" / "Excluded" columns are appended only when overrides / exclusions exist.
   */
  function labelsCsv(run) {
    const multi = run.plates.length > 1;
    const withType = Object.keys(run.typeByWell).length > 0;
    const withEx = run.excluded.size > 0;
    const seen = new Set(), wells = [];
    for (const r of run.records) { if (!seen.has(r.well)) { seen.add(r.well); wells.push(r); } }
    wells.sort((a, b) => String(a.plate).localeCompare(String(b.plate), undefined, { numeric: true }) || a.row - b.row || a.colIdx - b.colIdx);
    const out = [[...(multi ? ['Plate'] : []), 'Well', 'Sample', 'Group', 'Gene', ...(withType ? ['Well Type'] : []), ...(withEx ? ['Excluded'] : [])]];
    for (const r of wells) {
      const w = r.well;
      const sample = run.sampleByWell[w] || '';
      const group = run.userGroup[w] || '';         // only explicit overrides; derived groups re-derive on import
      let gene = '';
      for (const rr of run.records) {
        if (rr.well !== w) continue;
        const g = run.targetByKey[w + '|' + rr.dye];
        if (g) { gene = g; break; }
      }
      const exDyes = withEx ? run.records.filter((rr) => rr.well === w && isExcluded(run, rr)).map((rr) => rr.dye).join(';') : '';
      out.push([...(multi ? [r.plate] : []), r.wellLabel, sample, group, gene,
        ...(withType ? [run.typeByWell[w] || ''] : []), ...(withEx ? [exDyes] : [])]);
    }
    return toCsv(out);
  }

  // ── Workbench ───────────────────────────────────────────────────────────────
  /** qpcr-results payload (schema unchanged). gene now reads the WELL|DYE override (v1 key bug). */
  function serialize(run) {
    const wells = {};
    run.wellsPresent.forEach((w) => {
      const sample = run.sampleByWell[w] || '';
      let gene = '';
      for (const r of run.records) {
        if (r.well !== w) continue;
        const g = run.targetByKey[w + '|' + r.dye];
        if (g) { gene = g; break; }
      }
      const group = run.userGroup[w] || '';
      if (sample || gene || group) wells[w] = { sample, gene, group };
    });
    return {
      expName: run.expName,
      plateCount: run.plates.length,
      dyes: run.dyes.slice(),
      targets: run.targets.slice(),
      wellCount: run.records.length,
      wells,
      notes: run.notes,
    };
  }
  /**
   * Apply a Workbench item. plate-layout: per-well sample / gene / group labels
   * (category ids such as 'c1' are resolved through data.categoriesByField);
   * sample-list: names assigned to wells in load order (v1 behaviour).
   * Records are re-derived afterwards; only wells that received a non-empty
   * name are marked user-named.
   * @returns {number} number of wells labelled
   */
  function applyWorkbench(run, data, type) {
    let n = 0;
    if (type === 'plate-layout') {
      const fields = Array.isArray(data && data.fields) ? data.fields : [];
      const cats = (data && data.categoriesByField) || {};
      const fieldFor = (role) => {
        const f = fields.find((x) => x && (x.key === role || x.id === role)) ||
          fields.find((x) => x && new RegExp('^' + role, 'i').test(String(x.name || '')));
        return f ? f.id : role;
      };
      const roles = { sample: fieldFor('sample'), gene: fieldFor('gene'), group: fieldFor('group') };
      const resolve = (fieldId, v) => {
        if (v == null) return '';
        const list = cats[fieldId];
        if (Array.isArray(list)) {
          const c = list.find((x) => x && x.id === v);
          if (c) return String(c.name == null ? '' : c.name);
        }
        return String(v);
      };
      const samples = new Map(), genes = new Map(), groups = new Map();
      const multiSrc = (data.plates || []).length > 1;
      (data.plates || []).forEach((plate) => {
        const assignments = plate.assignments || {};
        Object.keys(assignments).forEach((wellId) => {
          const a = assignments[wellId] || {};
          // With several source plates, match by plate name when the run has a plate of that name.
          const k = multiSrc && run.plates.includes(plate.name) ? plate.name + PSEP + wellId : wellId;
          const s = resolve(roles.sample, a[roles.sample]).trim();
          const g = resolve(roles.gene, a[roles.gene]).trim();
          const gr = resolve(roles.group, a[roles.group]).trim();
          if (s) samples.set(k, s);
          if (g) genes.set(k, g);
          if (gr) groups.set(k, gr);
        });
      });
      const touched = new Set();
      const each = (map, fn) => { for (const [k, v] of map) resolveWellKey(run, k).forEach((u) => { touched.add(u); fn(u, v); }); };
      each(samples, (u, v) => { run.sampleByWell[u] = v; run.userNamed.add(u); });
      each(groups, (u, v) => { run.userGroup[u] = v; });
      each(genes, (u, v) => { for (const r of run.records) if (r.well === u) run.targetByKey[u + '|' + r.dye] = v; });
      n = touched.size;
    } else if (type === 'sample-list') {
      const samples = (data && data.samples) || [];
      const wellIds = Array.from(run.wellsPresent);
      samples.forEach((s, i) => {
        if (i >= wellIds.length) return;
        const name = String((s && s.name) || '').trim();
        run.sampleByWell[wellIds[i]] = name;
        if (name) { run.userNamed.add(wellIds[i]); n++; } else run.userNamed.delete(wellIds[i]);
      });
    }
    applySampleNames(run);
    applyTargetNames(run);
    recomputeTargets(run);
    return n;
  }

  /** Feedback for a typed sample name: the group / replicate the naming convention reads. */
  function annotationHint(name) {
    const a = parseSampleAnnotation(name);   // eslint-disable-line no-undef
    return { group: a.group, bioRep: a.bioRep };
  }

  root.QpcrCore = {
    PSEP, CONTROL_RE, CONTAM_RE, HOUSEKEEPING, CONTROL_GROUP_RE, WELL_TYPES, E_MIN, E_MAX, FILE_LABELS,
    createRun, recKey, isExcluded, wellTypeCat, isControlRec,
    splitLines, detectType, parsePlateLayout, parseTabular, parseAmplification, parsePlateSetup,
    parseThermal, parseNotes, stripSuffix, fmtDur, parseFiles, applyLayoutMaps, resolveWellKey,
    applySampleNames, applyTargetNames, applyWellTypes, recomputeTargets,
    computeCq, refreshDyeCq, dyeHasSeries, setThreshold, resetThreshold, bestDye,
    assignLabels, setSample, setExcluded,
    groupKey, buildGroups, outlierKeys, mean, sd, median, uniq,
    cqIsND, targetsWithCq, namedSamples, cqsFor, meanCqFor, effValueToE, effInfo, effForGenes,
    refCqFor, plateOfSample, crossPlateSamples, ddSamples, groupOf, ddGroupMap, autoControlGroup,
    holmAdjust, stdPointsByGene, stdCurveByGene, genormForRefs, interPlateOffsets, ddCompute,
    syncDdDefaults, ddGateMessage, replicationWarning,
    isSybr, qcChecks, qcVerdict, miqeChecks, buildMethodsText,
    fmtP, sigStars, fmtFold, filterSortRows,
    exportName, resultsCsv, ddCsv, replicateCsv, prismTsv, labelsCsv,
    serialize, applyWorkbench, annotationHint,
  };
})(typeof window !== 'undefined' ? window : globalThis);

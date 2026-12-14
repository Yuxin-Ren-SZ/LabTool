/**
 * RT Calculator — pure logic (rt-core.js)
 * ========================================
 * NanoDrop parsing, per-sample RT volume calculation (incl. Auto 1×/1.5×/2×
 * scale fitting), reagent maps, legacy batch totals, master mix with overage,
 * and export rows. No DOM access anywhere: this file loads in node:vm for the
 * unit tests (tests/unit/rt-core.test.mjs).
 *
 * The parser and calculation are moved verbatim from the v1 page (golden-value
 * tests lock their outputs); only null/0-concentration guards were added.
 *
 * Depends on labtools-common.js for `labtoolsParseNumber` (settings only).
 *
 * The reaction configuration `cfg` used throughout:
 *   { mode: 'super'|'master', baseVol, superMix, masterMix, primer, primerName,
 *     targetRNA, maxRNAVol }   (numbers are per 1× reaction, µL / ng)
 */
'use strict';

/** Volume scales offered per sample. -1 = Auto. */
var RT_SCALES = [
  { label: 'Auto', value: -1 },
  { label: '1×', value: 1 },
  { label: '1.5×', value: 1.5 },
  { label: '2×', value: 2 },
];

/**
 * NEB LunaScript kit presets — standard 20 µL reaction setups.
 *   E3010 SuperMix: 4 µL of 5X SuperMix (primers included).
 *   E3025 MasterMix (primer-free): 4 µL of 5X MasterMix + a separate primer —
 *     Random Primer Mix 60 µM → 1 µL, or Oligo-d(T)23VN 50 µM → 2 µL.
 */
var RT_KIT_PRESETS = {
  e3010: {
    label: 'LunaScript RT SuperMix Kit · NEB E3010',
    mode: 'super', baseVol: 20, superMix: 4,
  },
  e3025_rp: {
    label: 'LunaScript RT MasterMix Kit · NEB E3025 · Random Primer',
    mode: 'master', baseVol: 20, masterMix: 4, primer: 1, primerName: 'Random Primer',
  },
  e3025_dt: {
    label: 'LunaScript RT MasterMix Kit · NEB E3025 · Oligo-d(T)₂₃VN',
    mode: 'master', baseVol: 20, masterMix: 4, primer: 2, primerName: 'Oligo-d(T)',
  },
};

/** Defaults for the editable settings (v1 page defaults + the new overage). */
var RT_DEFAULTS = {
  preset: 'e3010',
  mode: 'super',
  baseVol: 20,
  superMix: 4,
  masterMix: 4,
  primer: 1,
  primerName: 'Random Primer',
  targetRNA: 1000,
  reactions: 1,
  maxRNAVol: 19,
  overageMode: 'percent',   // 'percent' | 'extra'
  overagePct: 10,
  overageExtra: 1,
};

// ─── Reagents ────────────────────────────────────────────────────────────────

/** Per-1× reagent volumes, keyed by display name (insertion order = display order). */
function rtBaseReagents(cfg) {
  if (cfg.mode === 'super') return { 'Super Mix': cfg.superMix };
  var out = { 'Master Mix': cfg.masterMix };
  out[cfg.primerName || 'Random Primer'] = cfg.primer;
  return out;
}

/** Reagent volumes at `scale`, each rounded to 0.1 µL (v1 behaviour). */
function rtReagentMap(cfg, scale) {
  var base = rtBaseReagents(cfg);
  var scaled = {};
  Object.keys(base).forEach(function (name) {
    scaled[name] = +((base[name] * scale).toFixed(1));
  });
  return scaled;
}

/** Sum of the scaled reagent volumes (µL, 0.1 precision). */
function rtTotalReagentVol(cfg, scale) {
  var r = rtReagentMap(cfg, scale);
  return +Object.keys(r).reduce(function (a, k) { return a + r[k]; }, 0).toFixed(1);
}

/** Total reaction volume at `scale` (µL). */
function rtTotalVol(cfg, scale) {
  return cfg.baseVol * scale;
}

/** '1×' | '1.5×' | '2×' for a resolved scale (v1 labels). */
function rtScaleLabel(scale) {
  return scale === 1 ? '1×' : scale === 1.5 ? '1.5×' : '2×';
}

// ─── Per-sample calculation ──────────────────────────────────────────────────

/**
 * RNA / water volumes for one sample (v1 algorithm, unchanged).
 *
 * Fixed scale: needed = target / conc, capped by the free reaction volume and
 * the max RNA volume. Auto: the highest scale (2×, then 1.5×) whose FULL target
 * fits both limits, else 1× (capped if it still doesn't fit).
 *
 * Returns { scale, rnaVol, water, rnaUsed, status: 'ok'|'capped', target,
 *           excess?, cappedBy?: 'limit'|'volume' }.
 * A missing / non-positive concentration returns status 'missing' with null
 * volumes instead of producing NaN/Infinity (v1 crashed on null).
 *
 * @param {number|null} conc ng/µL
 * @param {number} userScale -1 (Auto) | 1 | 1.5 | 2
 * @param {object} cfg reaction configuration
 */
function rtCalcSample(conc, userScale, cfg) {
  var baseTarget = cfg.targetRNA;
  var maxRNAVol = cfg.maxRNAVol;
  if (typeof conc !== 'number' || !isFinite(conc) || conc <= 0) {
    return {
      scale: userScale > 0 ? userScale : 1, rnaVol: null, water: null, rnaUsed: null,
      status: 'missing', target: null,
    };
  }
  var totalRNA = +(conc * maxRNAVol).toFixed(0);  // total ng available in sample

  var s, rxnAvail, target, needed, rnaVol, water, rnaUsed, cappedBy;
  if (userScale > 0) {
    s = userScale;
    rxnAvail = +(rtTotalVol(cfg, s) - rtTotalReagentVol(cfg, s)).toFixed(1);
    target = +(baseTarget * s).toFixed(0);
    needed = +(target / conc).toFixed(1);
    rnaVol = Math.min(needed, rxnAvail, maxRNAVol);
    water = +(rxnAvail - rnaVol).toFixed(1);
    rnaUsed = +(rnaVol * conc).toFixed(0);
    if (needed <= rnaVol + 0.05 && rnaUsed >= target - 0.5) {
      return { scale: s, rnaVol: needed, water: water, rnaUsed: target, status: 'ok', target: target };
    }
    cappedBy = (needed > maxRNAVol || totalRNA < target) && maxRNAVol < rxnAvail ? 'limit' : 'volume';
    return {
      scale: s, rnaVol: rnaVol, water: water, rnaUsed: rnaUsed, status: 'capped',
      excess: +(target - rnaUsed).toFixed(0), cappedBy: cappedBy, target: target,
    };
  }

  // Auto: pick the highest scale whose target actually fits the reaction
  // volume AND the available RNA. A higher scale is only worth committing if
  // its full target fits — otherwise it caps below a lower scale's yield.
  var autoScales = [2, 1.5];
  for (var i = 0; i < autoScales.length; i++) {
    s = autoScales[i];
    rxnAvail = +(rtTotalVol(cfg, s) - rtTotalReagentVol(cfg, s)).toFixed(1);
    target = +(baseTarget * s).toFixed(0);
    needed = +(target / conc).toFixed(1);
    if (needed <= rxnAvail && needed <= maxRNAVol) {
      water = +(rxnAvail - needed).toFixed(1);
      return { scale: s, rnaVol: needed, water: water, rnaUsed: target, status: 'ok', target: target };
    }
  }

  // Fall back to 1× — fit it if possible, otherwise cap at max for the scale.
  s = 1;
  rxnAvail = +(rtTotalVol(cfg, s) - rtTotalReagentVol(cfg, s)).toFixed(1);
  target = +(baseTarget * s).toFixed(0);
  needed = +(target / conc).toFixed(1);
  if (needed <= rxnAvail && needed <= maxRNAVol) {
    water = +(rxnAvail - needed).toFixed(1);
    return { scale: s, rnaVol: needed, water: water, rnaUsed: target, status: 'ok', target: target };
  }
  rnaVol = Math.min(maxRNAVol, rxnAvail);
  water = +(rxnAvail - rnaVol).toFixed(1);
  rnaUsed = +(rnaVol * conc).toFixed(0);
  cappedBy = (needed > maxRNAVol || totalRNA < target) && maxRNAVol < rxnAvail ? 'limit' : 'volume';
  return {
    scale: s, rnaVol: rnaVol, water: water, rnaUsed: rnaUsed, status: 'capped',
    excess: +(target - rnaUsed).toFixed(0), cappedBy: cappedBy, target: target,
  };
}

/** cDNA concentration (ng/µL of RNA input per µL of reaction), v1 rounding. */
function rtCdnaConc(res, cfg) {
  if (!res || res.status === 'missing' || res.rnaUsed === null) return null;
  return +(res.rnaUsed / rtTotalVol(cfg, res.scale)).toFixed(1);
}

/**
 * Flag RNA purity ratios outside the typical NanoDrop range.
 *   A260/A280: pure RNA ≈ 2.0, acceptable 1.8–2.2 (low → protein/contaminant).
 *   A260/A230: ideal 2.0–2.2, acceptable ≥1.8 (low → organic carryover:
 *              phenol/Trizol/guanidine salts).
 * Returns a warning string, or '' when the ratio is in range / missing.
 *
 * @param {'280'|'230'} kind
 * @param {number|null} v
 */
function rtRatioFlag(kind, v) {
  if (v === null || v === undefined || typeof v !== 'number' || isNaN(v)) return '';
  if (kind === '280') {
    if (v < 1.8) return 'Low A260/A280 (' + v.toFixed(2) + ') — possible protein or contaminant carryover. Pure RNA ≈ 2.0 (1.8–2.2).';
    if (v > 2.2) return 'High A260/A280 (' + v.toFixed(2) + ') — unusual for RNA. Pure RNA ≈ 2.0 (1.8–2.2).';
  } else {
    if (v < 1.8) return 'Low A260/A230 (' + v.toFixed(2) + ') — organic carryover (phenol, Trizol, guanidine salts). Ideal 2.0–2.2.';
    if (v > 2.4) return 'High A260/A230 (' + v.toFixed(2) + ') — check blank/measurement. Ideal 2.0–2.2.';
  }
  return '';
}

// ─── NanoDrop parser (v1, unchanged — snapshot nanodrop-rt.json) ─────────────

/**
 * Parse a NanoDrop tab-separated export. The v1 page called this with the
 * textarea value already trimmed; callers should do the same.
 *
 * Returns { samples: [{ name, conc, a260_280, a260_230, scale: -1 }] } or
 * { error: string }.
 *
 * @param {string} text
 */
function rtParseNanodrop(text) {
  // Normalize line endings
  var normalized = String(text === null || text === undefined ? '' : text)
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  var lines = normalized.split('\n').filter(function (l) { return l.trim(); });
  if (lines.length < 2) return { error: 'CSV too short — need at least a header + 1 data row' };

  var header = lines[0].split('\t');
  var colIdx = {};
  for (var i = 0; i < header.length; i++) {
    var h = header[i].trim().toLowerCase().replace(/\s+/g, ' ').replace(/[ ]/g, ' ');
    colIdx[h] = i;
  }
  function col(a, b) { return colIdx[a] !== undefined && colIdx[a] !== null ? colIdx[a] : colIdx[b]; }

  // Detect required column: "Nucleic Acid(ng/uL)" or "Corrected (ng/uL)"
  var nameCol = colIdx['sample name'];
  var concCol = col('nucleic acid(ng/ul)', 'nucleic acid(ng/µl)');
  var correctedCol = col('corrected (ng/ul)', 'corrected (ng/µl)');
  // If main conc column not found, try corrected
  if (concCol === undefined || concCol === null) concCol = correctedCol;

  if (concCol === undefined || concCol === null) {
    return { error: 'Missing concentration column. Found: ' + Object.keys(colIdx).join(', ') +
      '. Need "Nucleic Acid(ng/uL)" or "Corrected (ng/uL)".' };
  }

  var a260_280Col = col('a260/a280', '260/280');
  var a260_230Col = col('a260/a230', '260/230');
  var mainConcCol = col('nucleic acid(ng/ul)', 'nucleic acid(ng/µl)');
  var has = function (c) { return c !== undefined && c !== null; };

  var parsed = [];
  var autoNameIdx = 0;

  for (var r = 1; r < lines.length; r++) {
    var cols = lines[r].split('\t');

    // Try main conc first, then corrected
    var concStr = (cols[concCol] || '').trim();
    // If main column is empty but corrected exists, use corrected
    if (has(mainConcCol) && has(correctedCol)) {
      var mainVal = (cols[mainConcCol] || '').trim();
      if (!mainVal || isNaN(parseFloat(mainVal))) {
        var corrVal = (cols[correctedCol] || '').trim();
        if (corrVal && !isNaN(parseFloat(corrVal))) concStr = corrVal;
      }
    }

    var conc = parseFloat(concStr);
    if (isNaN(conc) || conc <= 0) continue;  // skip empty readings

    // Sample name — auto-generate if empty
    var name = '';
    if (has(nameCol)) name = (cols[nameCol] || '').trim();
    if (!name) {
      autoNameIdx++;
      name = 'Sample ' + autoNameIdx;
    }

    var a260_280 = has(a260_280Col) ? parseFloat(cols[a260_280Col]) || null : null;
    var a260_230 = has(a260_230Col) ? parseFloat(cols[a260_230Col]) || null : null;

    parsed.push({
      name: name,
      conc: conc,
      a260_280: isNaN(a260_280) ? null : a260_280,
      a260_230: isNaN(a260_230) ? null : a260_230,
      scale: -1,  // auto by default
    });
  }

  if (parsed.length === 0) {
    return { error: 'No valid data rows found. Check that the CSV has concentration values.' };
  }
  return { samples: parsed };
}

// ─── Settings ────────────────────────────────────────────────────────────────

/**
 * Normalise raw (string) settings into a numeric reaction config.
 * Empty input falls back to the default (as v1 did); a typed 0 is kept as 0
 * (v1's `|| 4` turned it into 4). Impossible values are reported per field.
 *
 * @param {object} raw { mode, primerName, baseVol, superMix, masterMix, primer,
 *                       targetRNA, reactions, maxRNAVol, overageMode, overageValue }
 * @returns {{ cfg: object, reactions: number,
 *             overage: { mode: 'percent'|'extra', value: number },
 *             errors: Object<string, string> }}
 */
function rtNormalizeSettings(raw) {
  var r = raw || {};
  var errors = {};
  var parse = typeof labtoolsParseNumber === 'function'
    ? labtoolsParseNumber : function (v) { return typeof v === 'number' ? v : parseFloat(v); };
  function num(key, fallback, check) {
    var v = r[key];
    var empty = v === undefined || v === null || String(v).trim() === '';
    var n = empty ? fallback : parse(v);
    if (typeof n !== 'number' || isNaN(n)) { errors[key] = 'Enter a number'; return fallback; }
    var msg = check ? check(n) : '';
    if (msg) errors[key] = msg;
    return n;
  }
  var nonNeg = function (n) { return n < 0 ? 'Must be 0 or more' : ''; };
  var positive = function (n) { return n <= 0 ? 'Must be more than 0' : ''; };

  var mode = r.mode === 'master' ? 'master' : 'super';
  var cfg = {
    mode: mode,
    primerName: r.primerName || RT_DEFAULTS.primerName,
    baseVol: num('baseVol', RT_DEFAULTS.baseVol, positive),
    superMix: num('superMix', RT_DEFAULTS.superMix, nonNeg),
    masterMix: num('masterMix', RT_DEFAULTS.masterMix, nonNeg),
    primer: num('primer', 0, nonNeg),
    targetRNA: num('targetRNA', RT_DEFAULTS.targetRNA, nonNeg),
    maxRNAVol: num('maxRNAVol', RT_DEFAULTS.maxRNAVol, positive),
  };
  var reactions = num('reactions', RT_DEFAULTS.reactions, function (n) {
    return (n < 1 || Math.floor(n) !== n) ? 'Whole number, 1 or more' : '';
  });
  if (!errors.baseVol) {
    var reag = rtTotalReagentVol(cfg, 1);
    if (cfg.baseVol <= reag) errors.baseVol = 'Must be larger than the reagents (' + reag + ' µL)';
  }

  var oMode = r.overageMode === 'extra' ? 'extra' : 'percent';
  var oFallback = oMode === 'extra' ? RT_DEFAULTS.overageExtra : RT_DEFAULTS.overagePct;
  var oValue = num('overageValue', oFallback, nonNeg);

  return { cfg: cfg, reactions: reactions, overage: { mode: oMode, value: oValue }, errors: errors };
}

// ─── Totals ──────────────────────────────────────────────────────────────────

/**
 * v1 "Batch totals": every reagent at each sample's resolved scale plus the
 * per-sample water, all × reactions. Samples without a result are skipped.
 *
 * @param {Array<{conc, scale}>} samples
 * @param {object} cfg
 * @param {number} reactions
 * @returns {Array<[string, number]>} ordered [name, µL] pairs (water last)
 */
function rtBatchTotals(samples, cfg, reactions) {
  var totals = {};
  var order = [];
  function add(name, v) {
    if (!Object.prototype.hasOwnProperty.call(totals, name)) { totals[name] = 0; order.push(name); }
    totals[name] = totals[name] + v;
  }
  (samples || []).forEach(function (s) {
    var res = rtCalcSample(s.conc, s.scale, cfg);
    if (res.status === 'missing') return;
    var rmap = rtReagentMap(cfg, res.scale);
    Object.keys(rmap).forEach(function (name) { add(name, rmap[name] * reactions); });
    add('Nuclease-free Water', res.water * reactions);
  });
  return order.map(function (n) { return [n, totals[n]]; });
}

/**
 * Master mix with overage for the included samples.
 *
 * Reactions are counted in 1× equivalents (a 2× tube needs twice the mix).
 * When every tube uses the same scale the mix is expressed per reaction of
 * that scale; with mixed scales it is expressed per 1× reaction.
 * Overage: 'percent' adds value % of the reactions; 'extra' adds `value`
 * reactions (of the average tube size).
 *
 * @param {Array<{conc, scale, include?}>} samples include === false → skipped
 * @param {object} cfg
 * @param {{ reactions?: number, overage?: {mode: string, value: number} }} [opts]
 * @returns {{
 *   tubes: number, samples: number, skipped: number, missing: number,
 *   rxnEq: number, scale: (number|null), perScale: number, n: number,
 *   overageRxn: number, multiplier: number,
 *   lines: Array<{name: string, perRxn: number, total: number}>,
 *   perRxnTotal: number, total: number, waterTotal: number, rnaTotal: number
 * }}
 */
function rtMasterMix(samples, cfg, opts) {
  var o = opts || {};
  var reactions = o.reactions > 0 ? o.reactions : 1;
  var ov = o.overage || { mode: RT_DEFAULTS.overageMode, value: RT_DEFAULTS.overagePct };
  var list = samples || [];
  var scales = [];
  var rxnEq = 0;
  var waterTotal = 0;
  var rnaTotal = 0;
  var counted = 0;
  var skipped = 0;
  var missing = 0;
  list.forEach(function (s) {
    if (s.include === false) { skipped++; return; }
    var res = rtCalcSample(s.conc, s.scale, cfg);
    if (res.status === 'missing') { missing++; return; }
    counted++;
    if (scales.indexOf(res.scale) === -1) scales.push(res.scale);
    rxnEq += res.scale * reactions;
    waterTotal += res.water * reactions;
    rnaTotal += res.rnaVol * reactions;
  });
  var tubes = counted * reactions;
  var uniform = scales.length === 1 ? scales[0] : null;
  var perScale = uniform || 1;
  var n = tubes ? rxnEq / perScale : 0;
  var value = typeof ov.value === 'number' && isFinite(ov.value) && ov.value > 0 ? ov.value : 0;
  var overageRxn = !tubes ? 0
    : ov.mode === 'extra' ? value * (n / tubes)
      : n * value / 100;
  var multiplier = n + overageRxn;
  var perMap = rtReagentMap(cfg, perScale);
  var lines = Object.keys(perMap).map(function (name) {
    return { name: name, perRxn: perMap[name], total: perMap[name] * multiplier };
  });
  var perRxnTotal = lines.reduce(function (a, l) { return a + l.perRxn; }, 0);
  return {
    tubes: tubes, samples: counted, skipped: skipped, missing: missing,
    rxnEq: rxnEq, scale: uniform, perScale: perScale, n: n,
    overageRxn: overageRxn, multiplier: multiplier,
    lines: lines, perRxnTotal: +perRxnTotal.toFixed(1),
    total: perRxnTotal * multiplier, waterTotal: waterTotal, rnaTotal: rnaTotal,
  };
}

// ─── Export ──────────────────────────────────────────────────────────────────

/** v1 CSV header (column order is a contract; new columns are appended). */
var RT_EXPORT_HEADER = ['Sample', 'Conc (ng/µL)', 'A260/A280', 'A260/A230', 'Scale', 'RNA Vol (µL)',
  'Water (µL)', 'RNA Used (ng)', 'cDNA Conc (ng/µL)', 'Status',
  // v2 additions (appended)
  'Mix (µL)', 'Reactions', 'Included'];

/**
 * Rows for the CSV / TSV export: [header, ...one row per sample]. The first
 * ten columns are formatted exactly as v1 (strings for fixed decimals, plain
 * numbers for RNA used / cDNA conc). Samples without a concentration get
 * empty result cells and the status "No concentration".
 *
 * @param {Array<{name, conc, a260_280, a260_230, scale, include?}>} samples
 * @param {object} cfg
 * @param {{reactions?: number}} [opts]
 * @returns {Array<Array<string|number>>}
 */
function rtExportRows(samples, cfg, opts) {
  var reactions = opts && opts.reactions > 0 ? opts.reactions : 1;
  var fix = function (v, d) { return typeof v === 'number' && isFinite(v) ? v.toFixed(d) : ''; };
  var rows = [RT_EXPORT_HEADER.slice()];
  (samples || []).forEach(function (s) {
    var res = rtCalcSample(s.conc, s.scale, cfg);
    var included = s.include === false ? 'No' : 'Yes';
    var ratios = [
      s.a260_280 !== null && s.a260_280 !== undefined ? fix(s.a260_280, 2) : '',
      s.a260_230 !== null && s.a260_230 !== undefined ? fix(s.a260_230, 2) : '',
    ];
    if (res.status === 'missing') {
      rows.push([s.name, fix(s.conc, 1), ratios[0], ratios[1],
        s.scale > 0 ? rtScaleLabel(s.scale) : 'Auto', '', '', '', '', 'No concentration',
        '', reactions, included]);
      return;
    }
    var scaleLabel = rtScaleLabel(res.scale);
    var status = res.status === 'ok' ? 'OK ' + scaleLabel : 'Capped (' + (res.cappedBy || 'volume') + ')';
    rows.push([s.name, s.conc.toFixed(1), ratios[0], ratios[1], scaleLabel,
      res.rnaVol.toFixed(1), res.water.toFixed(1), res.rnaUsed, rtCdnaConc(res, cfg), status,
      rtTotalReagentVol(cfg, res.scale).toFixed(1), reactions, included]);
  });
  return rows;
}

// ─── Workbench helpers ───────────────────────────────────────────────────────

/** Factor to convert a concentration in `unit` to ng/µL (unknown units → 1, as v1). */
function rtUnitFactor(unit) {
  var u = String(unit || '').trim().toLowerCase().replace(/μ/g, 'µ').replace(/\s+/g, '');
  if (u === 'mg/ml' || u === 'µg/µl' || u === 'ug/ul') return 1000;
  if (u === 'ng/ml') return 0.001;
  return 1;   // µg/mL = ng/µL, and anything unrecognised is taken as-is (v1)
}

/**
 * Match conc-data results to samples: by name first (trimmed, case-insensitive),
 * then by index for samples left unmatched (only results not already claimed
 * by a name match). Results with a null concentration are ignored.
 *
 * @param {Array<{name: string}>} samples
 * @param {Array<{sample?: string, conc?: number|null, unit?: string}>} results
 * @param {string} [defaultUnit] payload-level unit
 * @returns {Array<{index: number, conc: number, by: 'name'|'index'}>}
 */
function rtMatchConcResults(samples, results, defaultUnit) {
  var list = Array.isArray(results) ? results : [];
  var key = function (s) { return String(s === null || s === undefined ? '' : s).trim().toLowerCase(); };
  var byName = {};
  list.forEach(function (r, i) {
    var k = key(r && r.sample);
    if (k && !Object.prototype.hasOwnProperty.call(byName, k)) byName[k] = i;
  });
  var claimed = {};
  var out = [];
  var unmatched = [];
  (samples || []).forEach(function (s, i) {
    var k = key(s.name);
    if (k && Object.prototype.hasOwnProperty.call(byName, k) && !claimed[byName[k]]) {
      claimed[byName[k]] = true;
      out.push({ index: i, ri: byName[k], by: 'name' });
    } else {
      unmatched.push(i);
    }
  });
  unmatched.forEach(function (i) {
    if (i < list.length && !claimed[i]) {
      claimed[i] = true;
      out.push({ index: i, ri: i, by: 'index' });
    }
  });
  return out.map(function (m) {
    var r = list[m.ri] || {};
    var f = rtUnitFactor(r.unit || defaultUnit);
    var c = typeof r.conc === 'number' && isFinite(r.conc)
      ? (f === 1 ? r.conc : +(r.conc * f).toPrecision(12)) : null;
    return { index: m.index, conc: c, by: m.by };
  }).filter(function (m) { return m.conc !== null; })
    .sort(function (a, b) { return a.index - b.index; });
}

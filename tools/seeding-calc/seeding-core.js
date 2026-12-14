/**
 * Cell Seeding — pure logic (tools/seeding-calc/seeding-core.js)
 *
 * No DOM; loads in node:vm for unit tests (tests/unit/hemocytometer.test.mjs).
 * Globals: SC_VESSELS, scVessel(id), scSeedPlan(input), scSolveDilution(input),
 *          scFormatVolume(mL), scFormatNum(n), SC_CONC_UNITS, SC_VOL_UNITS.
 */
'use strict';

/**
 * Vessel presets (A-06): TYPICAL growth area and working volume per well or
 * vessel, from manufacturer cell-culture reference tables (Thermo Fisher /
 * Corning typical values). Users edit them to match their own vessel; the
 * README lists the values and their typical ranges.
 * kind: 'well' (multi-well plate) | 'vessel' (dish / flask).
 */
var SC_VESSELS = [
  { id: '96',   name: '96-well',  short: '96-well', kind: 'well',   areaCm2: 0.32, volML: 0.1 },
  { id: '48',   name: '48-well',  short: '48-well', kind: 'well',   areaCm2: 1.1,  volML: 0.3 },
  { id: '24',   name: '24-well',  short: '24-well', kind: 'well',   areaCm2: 1.9,  volML: 0.5 },
  { id: '12',   name: '12-well',  short: '12-well', kind: 'well',   areaCm2: 3.5,  volML: 1 },
  { id: '6',    name: '6-well',   short: '6-well',  kind: 'well',   areaCm2: 9.6,  volML: 2 },
  { id: 'd35',  name: '35 mm dish',  short: '35 mm',  kind: 'vessel', areaCm2: 8,    volML: 2 },
  { id: 'd60',  name: '60 mm dish',  short: '60 mm',  kind: 'vessel', areaCm2: 21,   volML: 4 },
  { id: 'd100', name: '100 mm dish', short: '100 mm', kind: 'vessel', areaCm2: 55,   volML: 10 },
  { id: 't25',  name: 'T25 flask',   short: 'T25',    kind: 'vessel', areaCm2: 25,   volML: 5 },
  { id: 't75',  name: 'T75 flask',   short: 'T75',    kind: 'vessel', areaCm2: 75,   volML: 12 },
  { id: 't175', name: 'T175 flask',  short: 'T175',   kind: 'vessel', areaCm2: 175,  volML: 35 },
  { id: 'custom', name: 'Custom',    short: 'Custom', kind: 'well',   areaCm2: null, volML: null },
];

/** Concentration display units (cells per mL). */
var SC_CONC_UNITS = {
  cells: { label: 'cells/mL', mult: 1 },
  K:     { label: 'K/mL',     mult: 1e3 },
  M:     { label: 'M/mL',     mult: 1e6 },
  B:     { label: 'B/mL',     mult: 1e9 },   // read for v1 compatibility; not offered as a pill
};

/** Volume display units (mL). */
var SC_VOL_UNITS = {
  uL: { label: 'µL', mult: 1e-3 },
  mL: { label: 'mL', mult: 1 },
  L:  { label: 'L',  mult: 1e3 },
};

/** @returns {object|null} preset by id */
function scVessel(id) {
  for (var i = 0; i < SC_VESSELS.length; i++) if (SC_VESSELS[i].id === String(id)) return SC_VESSELS[i];
  return null;
}

/** Best concentration pill (cells / K / M) for a cells/mL value. */
function scBestConcUnit(cellsPerML) {
  if (!(cellsPerML > 0)) return 'M';
  if (cellsPerML >= 1e6) return 'M';
  if (cellsPerML >= 1e3) return 'K';
  return 'cells';
}

/**
 * Format a number to `sig` significant figures without exponent noise:
 * 1234.5 → '1,235' (≥ 1000 rounds to an integer with separators), 0.04567 → '0.0457'.
 */
function scFormatNum(n, sig) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n === 0) return '0';
  var s = sig || 3;
  var abs = Math.abs(n);
  if (abs >= 1000) return Math.round(n).toLocaleString('en-US');
  if (abs < 1e-3) return n.toExponential(s - 1);
  return String(Number(n.toPrecision(s)));
}

/**
 * Human-readable volume from mL: < 1 mL → µL, ≥ 1000 mL → L.
 * @returns {string} e.g. '370 µL', '6.3 mL'
 */
function scFormatVolume(mL, sig) {
  if (typeof mL !== 'number' || !Number.isFinite(mL)) return '—';
  var abs = Math.abs(mL);
  if (abs === 0) return '0 µL';
  if (abs < 1) return scFormatNum(mL * 1000, sig || 3) + ' µL';
  if (abs >= 1000) return scFormatNum(mL / 1000, sig || 3) + ' L';
  return scFormatNum(mL, sig || 3) + ' mL';
}

/**
 * Seeding plan for N wells/vessels from a stock suspension.
 *
 * @param {{
 *   stockConc: number,          cells/mL
 *   stockVolML?: number,        available suspension (optional; enables the "enough cells" check)
 *   count: number,              wells or vessels to seed
 *   areaCm2?: number,           growth area per well (needed for cells/cm²)
 *   volPerWellML: number,       medium volume per well
 *   targetMode: 'well'|'mL'|'cm2',
 *   target: number,             cells/well, cells/mL or cells/cm²
 *   overagePct?: number         extra volume (default 10)
 * }} input
 * @returns {{
 *   ok: boolean, errors: Object<string,string>, problems: Array<{code,message}>, warnings: Array<{code,message}>,
 *   cellsPerWell: number, seedConc: number, factor: number, nEff: number,
 *   totalVolML: number, totalCells: number, suspVolML: number, mediumVolML: number,
 *   cellsAvailable: number, stockUsedPct: number, dilutionFold: number
 * }}
 *   errors: field → message (missing/invalid inputs; nothing computed)
 *   problems: blocking plan problems (stock too dilute, not enough cells)
 */
function scSeedPlan(input) {
  var i = input || {};
  var errors = {};
  var problems = [];
  var warnings = [];
  var num = function (v) { return typeof v === 'number' && Number.isFinite(v) ? v : NaN; };
  var stock = num(i.stockConc);
  var stockVol = num(i.stockVolML);
  var count = num(i.count);
  var area = num(i.areaCm2);
  var vol = num(i.volPerWellML);
  var target = num(i.target);
  var overage = i.overagePct === undefined || i.overagePct === null || i.overagePct === '' ? 10 : num(i.overagePct);
  var mode = i.targetMode === 'mL' || i.targetMode === 'cm2' ? i.targetMode : 'well';

  if (!(stock > 0)) errors.stock = 'Enter a stock concentration in step 1.';
  if (!(count > 0)) errors.count = 'Enter how many wells or vessels to seed.';
  else if (!Number.isInteger(count)) errors.count = 'Use a whole number.';
  if (!(vol > 0)) errors.vol = 'Enter the medium volume per well.';
  if (!(target > 0)) errors.target = 'Enter a seeding target.';
  if (mode === 'cm2' && !(area > 0)) errors.area = 'Enter the growth area to seed by cells/cm².';
  if (!(overage >= 0)) errors.overage = 'Overage must be 0 or more.';

  var out = {
    ok: false, errors: errors, problems: problems, warnings: warnings,
    cellsPerWell: NaN, seedConc: NaN, factor: NaN, nEff: NaN, totalVolML: NaN, totalCells: NaN,
    suspVolML: NaN, mediumVolML: NaN, cellsAvailable: NaN, stockUsedPct: NaN, dilutionFold: NaN,
  };
  if (Object.keys(errors).length) return out;

  var cellsPerWell = mode === 'well' ? target : mode === 'mL' ? target * vol : target * area;
  var seedConc = cellsPerWell / vol;
  var factor = 1 + overage / 100;
  var nEff = count * factor;
  var totalVolML = nEff * vol;
  var totalCells = cellsPerWell * nEff;
  var suspVolML = totalCells / stock;
  var mediumVolML = totalVolML - suspVolML;

  out.cellsPerWell = cellsPerWell;
  out.seedConc = seedConc;
  out.factor = factor;
  out.nEff = nEff;
  out.totalVolML = totalVolML;
  out.totalCells = totalCells;
  out.suspVolML = suspVolML;
  out.mediumVolML = mediumVolML;
  out.dilutionFold = stock / seedConc;

  if (seedConc > stock) {
    problems.push({ code: 'stock-too-dilute',
      message: 'The stock (' + scFormatNum(stock) + ' cells/mL) is more dilute than the seeding concentration (' +
        scFormatNum(seedConc) + ' cells/mL). Spin the cells down and resuspend in a smaller volume, or seed fewer cells per well.' });
  }
  if (stockVol > 0) {
    out.cellsAvailable = stock * stockVol;
    out.stockUsedPct = suspVolML / stockVol * 100;
    if (suspVolML > stockVol) {
      problems.push({ code: 'not-enough-cells',
        message: 'Not enough cells: the plan needs ' + scFormatVolume(suspVolML) + ' of suspension but only ' +
          scFormatVolume(stockVol) + ' is available. Seed fewer wells, fewer cells per well, or less overage.' });
    } else if (out.stockUsedPct >= 90) {
      warnings.push({ code: 'low-stock',
        message: 'The plan uses ' + Math.round(out.stockUsedPct) + '% of your suspension — little margin for pipetting loss.' });
    }
  }
  if (!problems.length && suspVolML > 0 && suspVolML < 0.002) {
    warnings.push({ code: 'tiny-volume',
      message: 'Only ' + scFormatVolume(suspVolML) + ' of suspension — too small to pipette accurately. ' +
        'Make an intermediate dilution (e.g. 1:10) first, or prepare more wells.' });
  }
  if (overage === 0) {
    warnings.push({ code: 'no-overage', message: 'No overage: pipetting losses may leave the last well short.' });
  } else if (overage > 100) {
    warnings.push({ code: 'high-overage', message: 'Overage above 100% is unusual — check the percentage.' });
  }
  out.ok = problems.length === 0;
  return out;
}

/**
 * C₁V₁ = C₂V₂ solver. Concentrations in cells/mL, volumes in mL.
 * `solve` names the unknown ('v1' | 'v2' | 'c2'); C₁ is always the stock.
 *
 * @param {{solve: string, c1: number, c2?: number, v1?: number, v2?: number}} input
 * @returns {{ok: boolean, value: number, values: {c1,c2,v1,v2}, mediumML: number,
 *            errors: Object<string,string>, problem: (string|null)}}
 */
function scSolveDilution(input) {
  var i = input || {};
  var solve = ['v1', 'v2', 'c2'].indexOf(i.solve) !== -1 ? i.solve : 'v1';
  var v = { c1: i.c1, c2: i.c2, v1: i.v1, v2: i.v2 };
  var errors = {};
  ['c1', 'c2', 'v1', 'v2'].forEach(function (k) {
    if (k === solve) return;
    var x = v[k];
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      errors[k] = k === 'c1' ? 'Enter a stock concentration in step 1.' : 'Enter a value.';
    } else if (x <= 0) {
      errors[k] = 'Must be greater than 0.';
    }
  });
  var out = { ok: false, solve: solve, value: NaN, values: v, mediumML: NaN, errors: errors, problem: null };
  if (Object.keys(errors).length) return out;
  var r;
  if (solve === 'v1') r = v.c2 * v.v2 / v.c1;
  else if (solve === 'v2') r = v.c1 * v.v1 / v.c2;
  else r = v.c1 * v.v1 / v.v2;
  var values = { c1: v.c1, c2: v.c2, v1: v.v1, v2: v.v2 };
  values[solve] = r;
  out.value = r;
  out.values = values;
  out.mediumML = values.v2 - values.v1;
  if (values.c2 > values.c1 * (1 + 1e-9)) {
    out.problem = 'The target is more concentrated than the stock — a dilution can’t concentrate cells. ' +
      'Spin down and resuspend in a smaller volume.';
  } else if (values.v1 > values.v2 * (1 + 1e-9)) {
    out.problem = 'The stock volume is larger than the final volume — check V₁ and V₂.';
  }
  out.ok = Number.isFinite(r) && r > 0 && !out.problem;
  return out;
}

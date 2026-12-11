'use strict';

/**
 * BCA Assay — pure calculation + parsing core (no DOM).
 *
 * Loads as a plain browser script (publishes `window.BcaCore`) and in a Node
 * `vm` context for unit tests (tests/unit/bca-core.test.mjs). Uses
 * `labtoolsParseNumber` from labtools-common.js when it is loaded, otherwise
 * `parseFloat`.
 *
 * Units: standard concentrations are entered in the preset's native unit
 * (µg/mL, or µg/well for the Basic preset). Before fitting they are normalised
 * to µg/mL (µg/well ÷ well volume in mL), so every fitted x value, every
 * interpolated concentration and every exported number is in µg/mL. Display
 * units (mg/mL, µg/µL) are a presentation-only conversion.
 *
 * The maths below was moved from the v1 page unchanged, except:
 *  - quadratic inversion always takes the root on the rising branch of the
 *    curve, so an OD below the blank no longer returns the far root beyond the
 *    apex (v1 reported thousands of µg/mL for such samples);
 *  - an OD above the apex of a concave-down quadratic is flagged
 *    'above-curve' (v1 flagged it 'below-det', shown as "Low");
 *  - replicates are kept individually (any n), so CV and the replicate
 *    outlier work for n > 3.
 */
(function (root) {
  const PLATE_ROWS = 8;
  const PLATE_COLS = 12;
  const ROW_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  /**
   * Manual-entry standard presets. Pierce follows the Thermo Scientific Pierce
   * BCA Protein Assay Kit manual's BSA dilution series (vials A–I).
   */
  const PRESETS = Object.freeze({
    pierce: Object.freeze({ name: 'Pierce BCA', unit: 'µg/mL', concs: Object.freeze([2000, 1500, 1000, 750, 500, 250, 125, 25, 0]) }),
    basic: Object.freeze({ name: 'Basic', unit: 'µg/well', concs: Object.freeze([4, 2, 1, 0.5, 0]) }),
    custom: Object.freeze({ name: 'Custom', unit: 'µg/mL', concs: Object.freeze([]) }),
  });

  /** Plate-layout standard templates. Pierce uses the same 9-point series as PRESETS.pierce. */
  const PLATE_TEMPLATES = Object.freeze([
    Object.freeze({ id: 'basic', name: 'Basic (0–4 µg/well)', unit: 'µg/well', concs: Object.freeze([4, 2, 1, 0.5, 0]) }),
    Object.freeze({ id: 'pierce', name: 'Pierce BCA (2000–0 µg/mL)', unit: 'µg/mL', concs: Object.freeze([2000, 1500, 1000, 750, 500, 250, 125, 25, 0]) }),
  ]);

  const DISPLAY_UNITS = Object.freeze(['µg/mL', 'mg/mL', 'µg/µL']);

  const FLAG_LABELS = Object.freeze({
    extrap: 'Extrapolated',
    'below-det': 'Below detection',
    'above-curve': 'Above curve',
  });

  // ── Numbers ────────────────────────────────────────────────────────────────

  /** Parse a user value: numbers pass through; strings use labtoolsParseNumber when loaded. */
  function toNum(v) {
    if (typeof v === 'number') return v;
    if (v === null || v === undefined) return NaN;
    if (typeof root.labtoolsParseNumber === 'function') return root.labtoolsParseNumber(String(v));
    return parseFloat(v);
  }

  /** Replicate cells of a row: `row.ods` (any length) or the legacy od1/od2/od3 fields. */
  function replicateCells(row) {
    if (!row) return [];
    if (Array.isArray(row.ods)) return row.ods;
    return [row.od1, row.od2, row.od3];
  }

  /** Finite replicate values of a row, in column order. */
  function replicateValues(row) {
    return replicateCells(row).map(toNum).filter((v) => Number.isFinite(v));
  }

  /** Mean of the replicate ODs (NaN when there are none). */
  function avgOD(row) {
    const vs = replicateValues(row);
    return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : NaN;
  }

  /** Sample standard deviation of the replicate ODs (null when < 2 values). */
  function sdOD(row) {
    const vs = replicateValues(row);
    if (vs.length < 2) return null;
    const m = vs.reduce((a, b) => a + b, 0) / vs.length;
    return Math.sqrt(vs.reduce((s, v) => s + (v - m) ** 2, 0) / (vs.length - 1));
  }

  /** CV % = SD / |mean| × 100 (null for < 2 values or a zero mean). */
  function cvPct(row) {
    const m = avgOD(row);
    if (isNaN(m) || m === 0) return null;
    const s = sdOD(row);
    return s != null ? (s / Math.abs(m)) * 100 : null;
  }

  /**
   * Column index (into the row's replicate cells) of the replicate farthest
   * from the mean; null with fewer than 3 values.
   */
  function outlierIndex(row) {
    const cells = replicateCells(row).map(toNum);
    const idx = [];
    cells.forEach((v, i) => { if (Number.isFinite(v)) idx.push(i); });
    if (idx.length < 3) return null;
    const m = idx.reduce((s, i) => s + cells[i], 0) / idx.length;
    let worst = idx[0];
    let dev = 0;
    for (const i of idx) {
      const d = Math.abs(cells[i] - m);
      if (d > dev) { dev = d; worst = i; }
    }
    return worst;
  }

  // ── Fits ───────────────────────────────────────────────────────────────────

  /** Least-squares line OD = slope·C + intercept. null when all x are equal. */
  function linearRegression(pts) {
    const n = pts.length;
    const sx = pts.reduce((s, p) => s + p.x, 0);
    const sy = pts.reduce((s, p) => s + p.y, 0);
    const sxy = pts.reduce((s, p) => s + p.x * p.y, 0);
    const sx2 = pts.reduce((s, p) => s + p.x * p.x, 0);
    const den = n * sx2 - sx * sx;
    if (den === 0) return null;
    const slope = (n * sxy - sx * sy) / den;
    const intercept = (sy - slope * sx) / n;
    const ym = sy / n;
    const sst = pts.reduce((s, p) => s + (p.y - ym) ** 2, 0);
    const ssr = pts.reduce((s, p) => s + (p.y - (slope * p.x + intercept)) ** 2, 0);
    return { type: 'linear', slope, intercept, r2: sst === 0 ? 1 : 1 - ssr / sst };
  }

  function det3(m) {
    return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
      - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
      + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  }

  /** Solve a 3×3 linear system by Cramer's rule; null when singular. */
  function solve3(M, V) {
    const det = det3(M);
    if (Math.abs(det) < 1e-15) return null;
    const col = (j) => M.map((r, i) => r.map((v, k) => (k === j ? V[i] : v)));
    return [det3(col(0)) / det, det3(col(1)) / det, det3(col(2)) / det];
  }

  /** Least-squares parabola OD = a·C² + b·C + c via the 3×3 normal equations. */
  function quadraticFit(pts) {
    const n = pts.length;
    if (n < 3) return null;
    let Sx = 0, Sx2 = 0, Sx3 = 0, Sx4 = 0, Sy = 0, Sxy = 0, Sx2y = 0;
    for (const p of pts) {
      const x = p.x, y = p.y, x2 = x * x;
      Sx += x; Sx2 += x2; Sx3 += x2 * x; Sx4 += x2 * x2; Sy += y; Sxy += x * y; Sx2y += x2 * y;
    }
    const sol = solve3([[Sx4, Sx3, Sx2], [Sx3, Sx2, Sx], [Sx2, Sx, n]], [Sx2y, Sxy, Sy]);
    if (!sol) return null;
    const [a, b, c] = sol;
    const ym = Sy / n;
    let sst = 0, ssr = 0;
    for (const p of pts) {
      const pred = a * p.x * p.x + b * p.x + c;
      ssr += (p.y - pred) ** 2;
      sst += (p.y - ym) ** 2;
    }
    return { type: 'quadratic', a, b, c, r2: sst === 0 ? 1 : 1 - ssr / sst };
  }

  /** OD predicted by the fit at concentration x. */
  function predictOD(x, model) {
    return model.type === 'quadratic' ? model.a * x * x + model.b * x + model.c : model.slope * x + model.intercept;
  }

  /**
   * Invert the fit: concentration (µg/mL, before DF) for an OD.
   * Quadratic: the root where the curve is rising, (−b + √disc) / 2a; NaN when
   * the OD is beyond the vertex (see isAboveCurve).
   */
  function interpolate(od, model) {
    if (model.type === 'quadratic') {
      const { a, b, c } = model;
      if (Math.abs(a) < 1e-12) return (!Number.isFinite(b) || Math.abs(b) < 1e-12) ? NaN : (od - c) / b;
      const disc = b * b - 4 * a * (c - od);
      if (disc < 0) return NaN;
      return (-b + Math.sqrt(disc)) / (2 * a);
    }
    if (!Number.isFinite(model.slope) || Math.abs(model.slope) < 1e-12) return NaN;
    return (od - model.intercept) / model.slope;
  }

  /** True when an OD lies above the apex of a concave-down quadratic (no real solution). */
  function isAboveCurve(od, model) {
    if (!model || model.type !== 'quadratic') return false;
    const { a, b, c } = model;
    if (!(a < 0) || Math.abs(a) < 1e-12) return false;
    return b * b - 4 * a * (c - od) < 0;
  }

  /** OD at the apex of a concave-down quadratic (null otherwise). */
  function apexOD(model) {
    if (!model || model.type !== 'quadratic' || !(model.a < 0) || Math.abs(model.a) < 1e-12) return null;
    return model.c - (model.b * model.b) / (4 * model.a);
  }

  /** RMS and max |residual| over the fitted points. */
  function residualStats(pts, model) {
    const res = pts.map((p) => p.y - predictOD(p.x, model));
    const rms = res.length ? Math.sqrt(res.reduce((s, e) => s + e * e, 0) / res.length) : 0;
    const maxR = res.length ? Math.max(...res.map(Math.abs)) : 0;
    return { rms, maxR, res };
  }

  /** Is a residual an outlier: |r| > 2 × RMS (and RMS > 0). */
  function isResidualOutlier(r, rms) {
    const thr = 2 * rms;
    return thr > 0 && Math.abs(r) > thr;
  }

  /**
   * Quality flag for a sample.
   *  'below-det'   OD gives a negative (or no) concentration below the curve
   *  'above-curve' OD above the apex of a concave-down quadratic
   *  'extrap'      OD outside the OD range of the fitted standards
   *  ''            in range
   */
  function sampleFlag(od, rawConc, actConc, model, minOD, maxOD) {
    if (!Number.isFinite(rawConc)) return isAboveCurve(od, model) ? 'above-curve' : 'below-det';
    if (actConc < 0 || rawConc < 0) return 'below-det';
    if (od < minOD || od > maxOD) return 'extrap';
    return '';
  }

  /** Native standard concentration → µg/mL (µg/well ÷ well volume in mL). */
  function normStdConc(conc, unit, wellVolumeML) {
    return unit === 'µg/well' ? conc / wellVolumeML : conc;
  }

  // ── Analysis pipeline ─────────────────────────────────────────────────────

  /**
   * Fit the standards and interpolate the samples.
   *
   * @param {{
   *   standards: Array<{conc: *, ods?: Array, od1?: *, od2?: *, od3?: *, excl?: boolean, key?: string, wells?: string[]}>,
   *   samples: Array<{name?: string, ods?: Array, df?: *, wells?: string[]}>,
   *   fitModel?: 'linear'|'quadratic',
   *   unit?: string,            native standard unit ('µg/mL' | 'µg/well')
   *   wellVolume?: number       mL, for µg/well standards (default 0.2)
   * }} input
   * @returns {object} { status: 'ok'|'insufficient'|'nofit', … }
   */
  function analyze(input) {
    const o = input || {};
    const fitModel = o.fitModel === 'quadratic' ? 'quadratic' : 'linear';
    const unit = o.unit || 'µg/mL';
    const wellVolume = Number(o.wellVolume) > 0 ? Number(o.wellVolume) : 0.2;

    const allPts = (o.standards || []).map((r, i) => {
      const native = toNum(r.conc);
      const vals = replicateValues(r);
      return {
        key: r.key != null ? String(r.key) : String(i),
        index: i,
        native,
        x: normStdConc(native, unit, wellVolume),
        y: avgOD(r),
        n: vals.length,
        sd: sdOD(r),
        cv: cvPct(r),
        excl: !!r.excl,
        wells: Array.isArray(r.wells) ? r.wells.slice() : null,
      };
    }).filter((p) => !isNaN(p.x) && !isNaN(p.y));
    const pts = allPts.filter((p) => !p.excl);

    const minNeed = fitModel === 'quadratic' ? 3 : 2;
    if (pts.length < minNeed) {
      return { status: 'insufficient', fitModel, need: minNeed, n: pts.length, allPts, unit: 'µg/mL' };
    }
    const model = fitModel === 'quadratic' ? quadraticFit(pts) : linearRegression(pts);
    if (!model) return { status: 'nofit', fitModel, allPts, unit: 'µg/mL' };

    const minOD = Math.min(...pts.map((p) => p.y));
    const maxOD = Math.max(...pts.map((p) => p.y));
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    model.maxX = maxX;
    model.minX = minX;
    const resid = residualStats(pts, model);
    allPts.forEach((p) => {
      p.resid = p.excl ? null : p.y - predictOD(p.x, model);
      p.outlier = p.resid != null && isResidualOutlier(p.resid, resid.rms);
    });

    const sampleResults = (o.samples || []).map((r) => {
      const od = avgOD(r);
      const dfRaw = toNum(r.df);
      const df = (Number.isFinite(dfRaw) && dfRaw > 0) ? dfRaw : 1;
      const cv = cvPct(r);
      const n = replicateValues(r).length;
      const wells = Array.isArray(r.wells) ? r.wells.slice() : null;
      const name = r.name || '—';
      if (isNaN(od)) return { name, od, df, conc: NaN, rawConc: NaN, flag: '', cv, n, wells };
      const rawConc = interpolate(od, model);
      const conc = rawConc * df;
      return { name, od, df, conc, rawConc, flag: sampleFlag(od, rawConc, conc, model, minOD, maxOD), cv, n, wells };
    }).filter((r) => r.name !== '—' || !isNaN(r.od));

    return {
      status: 'ok', fitModel, model, allPts, pts, minOD, maxOD, minX, maxX,
      rms: resid.rms, maxR: resid.maxR, sampleResults, unit: 'µg/mL',
      apexOD: apexOD(model),
    };
  }

  /** Map an R² to a tone + message (thresholds unchanged from v1). */
  function fitQuality(r2, isBasic) {
    if (r2 >= 0.99) return { tone: 'good', message: 'Good fit' };
    if (r2 >= 0.95) return { tone: 'warn', message: 'Acceptable fit — review standards' };
    if (isBasic && r2 >= 0.88) return { tone: 'warn', message: 'Marginal — low-end non-linearity expected' };
    return { tone: 'bad', message: isBasic ? 'Poor fit — check standards' : 'Poor fit — results may be unreliable' };
  }

  /** CV tone: 'bad' above 2 × threshold, 'warn' above threshold, '' otherwise. */
  function cvTone(cv, thr) {
    if (cv == null || !isFinite(cv)) return '';
    if (cv > thr * 2) return 'bad';
    if (cv > thr) return 'warn';
    return '';
  }

  // ── Units ─────────────────────────────────────────────────────────────────

  /** Divisor from µg/mL to a display unit. */
  function unitDivisor(unit) {
    return unit === 'mg/mL' || unit === 'µg/µL' ? 1000 : 1;
  }

  /** µg/mL → display unit (non-finite passes through as NaN). */
  function toDisplayConc(val, unit) {
    if (val === null || val === undefined || !Number.isFinite(val)) return NaN;
    return val / unitDivisor(unit);
  }

  /** Normalise a display unit name (anything unknown → µg/mL). */
  function displayUnit(unit) {
    return DISPLAY_UNITS.indexOf(unit) !== -1 ? unit : 'µg/mL';
  }

  // ── Loading calculator ────────────────────────────────────────────────────

  /**
   * Volumes to load `massUg` µg of protein in `volumeUL` µL per sample.
   * Concentrations are µg/mL (= ng/µL): sample µL = mass × 1000 / conc.
   *
   * @returns {{ ok: boolean, rows: Array<{name, conc, sampleVol, diluentVol, total, status}> }}
   *   status: 'ok' | 'too-dilute' (sample volume exceeds the final volume) | 'no-conc'
   */
  function loadingPlan(sampleResults, massUg, volumeUL) {
    const mass = toNum(massUg);
    const vol = toNum(volumeUL);
    if (!(mass > 0) || !(vol > 0)) return { ok: false, rows: [] };
    const rows = (sampleResults || []).map((r) => {
      const conc = r.conc;
      if (conc === null || conc === undefined || !Number.isFinite(conc) || conc <= 0) {
        return { name: r.name, conc: !Number.isFinite(conc) ? NaN : conc, flag: r.flag || '', sampleVol: null, diluentVol: null, total: null, status: 'no-conc' };
      }
      const sampleVol = (mass / conc) * 1000;
      const diluentVol = vol - sampleVol;
      const ok = sampleVol > 0 && sampleVol <= vol;
      return {
        name: r.name, conc, flag: r.flag || '', sampleVol, diluentVol: ok ? diluentVol : null,
        total: ok ? sampleVol + diluentVol : null, status: ok ? 'ok' : 'too-dilute',
      };
    });
    return { ok: true, rows, mass, volume: vol };
  }

  // ── Exports ───────────────────────────────────────────────────────────────

  /** Sample result rows for CSV/TSV (column order frozen; new columns appended). */
  function resultTable(result, unit) {
    const u = displayUnit(unit);
    const header = ['Sample Name', 'Avg OD', 'Dilution Factor', `Protein Conc (${u})`, 'CV %', 'Flag', 'Replicates', 'Wells'];
    const rows = ((result && result.sampleResults) || []).map((r) => [
      r.name || '',
      !Number.isFinite(r.od) ? '' : r.od.toFixed(4),
      r.df,
      !Number.isFinite(r.conc) ? '' : toDisplayConc(r.conc, u).toFixed(2),
      (r.cv != null && Number.isFinite(r.cv)) ? r.cv.toFixed(1) : '',
      FLAG_LABELS[r.flag] || '',
      r.n != null ? r.n : '',
      r.wells && r.wells.length ? r.wells.join(' ') : '',
    ]);
    return { header, rows };
  }

  /** CSV rows: comment block, blank line, header, samples (v1 format). */
  function csvRows(result, unit) {
    const m = result.model;
    const fit = m.type === 'quadratic'
      ? [['# Model', 'Quadratic'], ['# a', m.a.toExponential(6)], ['# b', m.b.toExponential(6)],
        ['# c', m.c.toFixed(6)], ['# R2', m.r2.toFixed(6)]]
      : [['# Model', 'Linear'], ['# Slope', m.slope.toExponential(6)],
        ['# Intercept', m.intercept.toFixed(6)], ['# R2', m.r2.toFixed(6)]];
    const t = resultTable(result, unit);
    return [['# BCA Assay Results'], ...fit, [], t.header, ...t.rows];
  }

  /** Tab-separated table for pasting into spreadsheets (with D-18 formula guard). */
  function tsv(result, unit) {
    const t = resultTable(result, unit);
    const isNumStr = (s) => /^[+\-−]?(?:\d+(?:[.,]\d+)*|\d*[.,]\d+)(?:[eE][+-]?\d+)?%?$/.test(s.trim());
    const clean = (v) => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
      let s = String(v).replace(/[\t\r\n]+/g, ' ');
      if (/^[=+\-@]/.test(s) && s !== '-' && s !== '+' && !isNumStr(s)) s = "'" + s;
      return s;
    };
    return [t.header, ...t.rows].map((r) => r.map(clean).join('\t')).join('\n');
  }

  // ── Formatting ────────────────────────────────────────────────────────────

  /** Compact coefficient: 4 significant digits, exponent for tiny/huge values. */
  function fmtCoef(v) {
    if (!isFinite(v)) return '—';
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a < 1e-3 || a >= 1e5) {
      const [m, e] = v.toExponential(3).split('e');
      return `${m}e${Number(e) < 0 ? '−' : ''}${Math.abs(Number(e))}`.replace(/^-/, '−');
    }
    return String(Number(v.toPrecision(4))).replace(/^-/, '−');
  }

  /**
   * Fit equation in the given display unit, e.g. "OD = 0.8003·C + 0.0598".
   * `divisor` rescales coefficients so C is in the display unit.
   */
  function equationText(model, divisor) {
    const d = Number(divisor) > 0 ? Number(divisor) : 1;
    const term = (v, suffix, first) => {
      const sign = v < 0 ? '−' : '+';
      const body = fmtCoef(Math.abs(v)) + suffix;
      return first ? (v < 0 ? '−' : '') + body : ` ${sign} ${body}`;
    };
    if (model.type === 'quadratic') {
      return 'OD = ' + term(model.a * d * d, '·C²', true) + term(model.b * d, '·C') + term(model.c, '');
    }
    return 'OD = ' + term(model.slope * d, '·C', true) + term(model.intercept, '');
  }

  /** Concentration for tables: 2 decimals in µg/mL, 3 significant decimals for small display units. */
  function fmtConc(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 100) return v.toFixed(1);
    if (a >= 1) return v.toFixed(2);
    return v.toFixed(3);
  }

  /** "Lysate 3" → "Lysate 4", "S9" → "S10"; names without a trailing number get " 2". */
  function nextSampleName(name) {
    const s = String(name || '').trim();
    if (!s) return '';
    const m = /^(.*?)(\d+)$/.exec(s);
    if (!m) return s + ' 2';
    const width = m[2].length;
    const next = String(Number(m[2]) + 1);
    return m[1] + (m[2][0] === '0' && next.length < width ? next.padStart(width, '0') : next);
  }

  // ── Plate parsing (moved verbatim from v1; outputs locked by snapshots) ───

  /** SoftMax Pro / SpectraMax plate-format .txt export → 8×12 OD matrix. Throws on error. */
  function parsePlateRaw(text) {
    const N_R = PLATE_ROWS, N_C = PLATE_COLS, PL_ROWS = ROW_LABELS;
    const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
    const hi = lines.findIndex((l) => l.includes('Temperature'));
    if (hi < 0) throw new Error('Could not find "Temperature" header line. Is this a SoftMax Pro export?');
    const dl = lines.slice(hi + 1).filter((l) => l.trim() && !l.startsWith('~'));
    if (dl.length < N_R) throw new Error(`Expected ${N_R} data rows, found ${dl.length}.`);
    return dl.slice(0, N_R).map((line, ri) => {
      const cols = line.split('\t').slice(2, 2 + N_C);
      if (cols.length < N_C) throw new Error(`Row ${PL_ROWS[ri]}: expected 12 columns, found ${cols.length}.`);
      return cols.map((v, ci) => {
        const n = parseFloat(v.trim());
        if (isNaN(n)) throw new Error(`Row ${PL_ROWS[ri]}, col ${ci + 1}: "${v}" is not a number.`);
        return n;
      });
    });
  }

  /** Pasted 8×12 OD block (tab/comma separated, extra rows/cols ignored) → matrix. Throws on error. */
  function parsePlateGrid(text) {
    const N_R = PLATE_ROWS, N_C = PLATE_COLS;
    const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length);
    const dl = lines.filter((l) => { const f = l.split(/[\t,]/)[0].trim(); return !isNaN(parseFloat(f)) || f === ''; })
      .filter((l) => l.split(/[\t,]/).map((v) => parseFloat(v.trim())).filter((v) => !isNaN(v)).length >= N_C);
    if (dl.length < 1) throw new Error('No rows with 12+ numeric values found.');
    if (dl.length < N_R) throw new Error(`Found ${dl.length} row(s) — need ${N_R}.`);
    return dl.slice(0, N_R).map((line) => line.split(/[\t,]/).map((v) => parseFloat(v.trim())).filter((v) => !isNaN(v)).slice(0, N_C));
  }

  /**
   * Parse plate text for a mode. 'raw' tries the SoftMax parser and falls back
   * to the grid parser (re-throwing the SoftMax error when both fail).
   */
  function parsePlateText(text, mode) {
    const t = String(text == null ? '' : text).trim();
    if (!t) throw new Error('No content to parse.');
    if (mode === 'raw') {
      try { return parsePlateRaw(t); } catch (rawErr) {
        try { return parsePlateGrid(t); } catch (_) { throw rawErr; }
      }
    }
    return parsePlateGrid(t);
  }

  /** Well id for 0-based indices (8×12). */
  function wellKey(r, c) { return ROW_LABELS[r] + (c + 1); }

  /**
   * Group assigned wells (row-major) into standard groups (sorted by
   * concentration, ascending) and sample groups (first-seen order, keyed by
   * name + DF). Every replicate well is kept.
   *
   * @param {number[][]} matrix 8×12 ODs
   * @param {Object<string, {type: 'std', conc: number}|{type: 'smp', name: string, df: number}>} assigns
   */
  function groupPlate(matrix, assigns) {
    const std = new Map();
    const smp = new Map();
    let unassigned = 0;
    for (let r = 0; r < PLATE_ROWS; r++) {
      for (let c = 0; c < PLATE_COLS; c++) {
        const k = wellKey(r, c);
        const a = assigns && assigns[k];
        if (!a) { unassigned++; continue; }
        const od = matrix && matrix[r] ? matrix[r][c] : NaN;
        if (a.type === 'std') {
          if (!std.has(a.conc)) std.set(a.conc, { conc: a.conc, ods: [], wells: [] });
          std.get(a.conc).ods.push(od);
          std.get(a.conc).wells.push(k);
        } else {
          const kk = a.name + '||' + a.df;
          if (!smp.has(kk)) smp.set(kk, { name: a.name, df: a.df, ods: [], wells: [] });
          smp.get(kk).ods.push(od);
          smp.get(kk).wells.push(k);
        }
      }
    }
    return {
      standards: [...std.values()].sort((a, b) => a.conc - b.conc),
      samples: [...smp.values()],
      unassigned,
    };
  }

  /** Min / max of a matrix (for the OD heat scale). */
  function matrixRange(matrix) {
    const all = [].concat(...(matrix || [])).filter((v) => Number.isFinite(v));
    if (!all.length) return { min: 0, max: 0 };
    return { min: Math.min(...all), max: Math.max(...all) };
  }

  root.BcaCore = Object.freeze({
    PLATE_ROWS, PLATE_COLS, ROW_LABELS, PRESETS, PLATE_TEMPLATES, DISPLAY_UNITS, FLAG_LABELS,
    toNum, replicateCells, replicateValues, avgOD, sdOD, cvPct, outlierIndex,
    linearRegression, quadraticFit, det3, solve3, predictOD, interpolate, isAboveCurve, apexOD,
    residualStats, isResidualOutlier, sampleFlag, normStdConc, analyze, fitQuality, cvTone,
    unitDivisor, toDisplayConc, displayUnit, loadingPlan, resultTable, csvRows, tsv,
    fmtCoef, equationText, fmtConc, nextSampleName,
    parsePlateRaw, parsePlateGrid, parsePlateText, wellKey, groupPlate, matrixRange,
  });
})(typeof window !== 'undefined' ? window : globalThis);

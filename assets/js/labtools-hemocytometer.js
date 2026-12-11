/**
 * LabTools — Shared Hemocytometer Component (labtools-hemocytometer.js)
 * =====================================================================
 * One implementation of the hemocytometer counting UI and its maths, used by
 * Cell Count (tools/cell-count) and Cell Seeding (tools/seeding-calc) — D-13.
 *
 * Two sections:
 *
 *   1. PURE (no DOM; loads in node:vm for unit tests)
 *        labtoolsHemoCalc(input) → result          counts → concentration
 *        labtoolsFormatSci(n, sig)  → '2.40 × 10⁶'
 *        labtoolsFormatCompact(n, sig) → '2.40 M'
 *        labtoolsParseCellConc(text) → number       '1.5M', '2e6', '1,500,000'
 *        LABTOOLS_HEMO_SQUARES, LABTOOLS_HEMO_LIMITS
 *
 *   2. DOM (functions only; nothing touches the DOM at load time)
 *        labtoolsMountHemocytometer(el, opts) → controller
 *
 * Depends on labtools-calc.js (MODES, makeDiagram, avgTwo, calcCellDensity,
 * calcTotalCells, calcViabilityPct) at CALL time, and optionally on
 * labtools-common.js (labtoolsParseNumber) and labtools-ui.js
 * (labtoolsSegmented, labtoolsNumberSteppers, labtoolsEnterAdvances).
 * Styles: assets/css/labtools-hemocytometer.css (`lt-hemo-` prefix).
 *
 * Formula (all modes): cells/mL = average count × mode multiplier × DF × 10⁴
 */
'use strict';

// ═════════════════════════════════════════════════════════════════════════════
// 1. PURE SECTION — no DOM access
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Squares counted per counting mode (MODES[].id). Used to express the count
 * per square for the "too dense" sanity check.
 * @type {Object<number, {n: number, kind: 'small'|'large'}>}
 */
var LABTOOLS_HEMO_SQUARES = {
  1: { n: 25, kind: 'small' },   // all 25 small squares of the centre box
  2: { n: 5, kind: 'small' },    // 4 corner + centre small squares
  3: { n: 4, kind: 'large' },    // 4 large corner squares
  4: { n: 1, kind: 'large' },    // 1 large corner square
};

/**
 * Sanity-check thresholds (warnings only — they never block a result).
 * - minCounted: fewer live cells counted than this → Poisson error > ~14 %.
 * - maxPerLarge / maxPerSmall: more cells per counted square than this is too
 *   dense to count reliably → dilute further.
 * - disagreePct: two chamber counts differing by more than this (relative to
 *   their mean) suggests poor mixing.
 */
var LABTOOLS_HEMO_LIMITS = {
  minCounted: 50,
  maxPerLarge: 200,
  maxPerSmall: 40,
  disagreePct: 20,
};

/**
 * Parse a numeric input value (string or number). Uses labtoolsParseNumber
 * when loaded (commas, spaces, unicode minus), else parseFloat.
 * '' / null / undefined → NaN.
 * @private
 */
function _labtoolsHemoNum(v) {
  if (v === null || v === undefined) return NaN;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v).trim();
  if (!s) return NaN;
  if (typeof labtoolsParseNumber === 'function') return labtoolsParseNumber(s);
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** True when the raw value is empty (blank string, null, undefined). @private */
function _labtoolsHemoBlank(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

/** Find a counting mode by id in MODES (labtools-calc.js). @private */
function _labtoolsHemoMode(id) {
  if (typeof MODES === 'undefined' || !Array.isArray(MODES)) return null;
  const n = Number(id);
  for (let i = 0; i < MODES.length; i++) if (MODES[i].id === n) return MODES[i];
  return null;
}

/**
 * Compute a hemocytometer result from raw inputs. Never throws.
 *
 * @param {{
 *   modeId?: number,                 MODES[].id (default 1, all 25 small squares — the v1 default)
 *   live1?: (string|number), live2?: (string|number),
 *   dead1?: (string|number), dead2?: (string|number),
 *   df?: (string|number),            dilution factor (> 0)
 *   vol?: (string|number),           resuspension volume in mL (optional)
 *   countAll?: boolean               no Trypan Blue: dead counts ignored
 * }} input
 * @returns {{
 *   ok: boolean,                     true when a finite concentration exists
 *   modeId: number, mode: (object|null), multiplier: number, countAll: boolean,
 *   live: {avg: number, n: number, counted: number},
 *   dead: {avg: number, n: number},
 *   df: number, volML: number,
 *   density: number,                 live (or total, countAll) cells/mL, rounded; NaN when !ok
 *   totalCells: number,              density × volume; NaN without a volume
 *   viability: number,               % (NaN when not computable / countAll)
 *   viabilityTone: ('good'|'warn'|'bad'|null),  ≥ 90 good, 70–90 warn, < 70 bad
 *   perSquare: number, squareKind: ('small'|'large'|null),
 *   errors: Object<string, string>,  field id → message (blocking)
 *   warnings: Array<{code: string, field: (string|null), message: string}>
 * }}
 */
function labtoolsHemoCalc(input) {
  const i = input || {};
  const modeId = Number(i.modeId) || 1;
  const mode = _labtoolsHemoMode(modeId);
  const multiplier = mode ? mode.multiplier : NaN;
  const countAll = !!i.countAll;
  const errors = {};
  const warnings = [];

  const raw = {
    live1: i.live1, live2: i.live2,
    dead1: countAll ? '' : i.dead1, dead2: countAll ? '' : i.dead2,
  };
  const num = {};
  Object.keys(raw).forEach(function (k) {
    const blank = _labtoolsHemoBlank(raw[k]);
    const n = blank ? NaN : _labtoolsHemoNum(raw[k]);
    if (!blank && Number.isNaN(n)) errors[k] = 'Enter a number.';
    else if (n < 0) errors[k] = 'Counts can’t be negative.';
    num[k] = (blank || Number.isNaN(n) || n < 0) ? NaN : n;
  });

  const dfBlank = _labtoolsHemoBlank(i.df);
  const df = dfBlank ? NaN : _labtoolsHemoNum(i.df);
  if (dfBlank) errors.df = 'Enter a dilution factor.';
  else if (Number.isNaN(df)) errors.df = 'Enter a number.';
  else if (df <= 0) errors.df = 'Dilution factor must be greater than 0.';

  const volBlank = _labtoolsHemoBlank(i.vol);
  const volML = volBlank ? NaN : _labtoolsHemoNum(i.vol);
  if (!volBlank && Number.isNaN(volML)) errors.vol = 'Enter a number.';
  else if (!volBlank && volML <= 0) errors.vol = 'Volume must be greater than 0.';

  const liveAvg = avgTwo(num.live1, num.live2);
  const deadAvg = avgTwo(num.dead1, num.dead2);
  const counted = (Number.isNaN(num.live1) ? 0 : num.live1) + (Number.isNaN(num.live2) ? 0 : num.live2);

  const countError = !!(errors.live1 || errors.live2 || errors.dead1 || errors.dead2);
  const dfOk = !errors.df;
  const density = (countError || !dfOk || !mode) ? NaN : calcCellDensity(liveAvg.val, multiplier, df);
  const ok = Number.isFinite(density);
  const totalCells = ok && !errors.vol ? calcTotalCells(density, volML) : NaN;

  const hasDead = !countAll && deadAvg.n > 0;
  const viability = (!countError && hasDead) ? calcViabilityPct(liveAvg.val, deadAvg.val) : NaN;
  let viabilityTone = null;
  if (Number.isFinite(viability)) viabilityTone = viability >= 90 ? 'good' : viability >= 70 ? 'warn' : 'bad';

  const sq = LABTOOLS_HEMO_SQUARES[modeId] || null;
  const perSquare = sq && liveAvg.n > 0 ? liveAvg.val / sq.n : NaN;

  // ── Sanity warnings (never block) ─────────────────────────────────────────
  const L = LABTOOLS_HEMO_LIMITS;
  if (ok) {
    if (counted > 0 && counted < L.minCounted) {
      const pct = Math.round(100 / Math.sqrt(counted));
      warnings.push({
        code: 'low-count', field: 'live1',
        message: 'Only ' + counted + ' live cells counted — counting error is about ±' + pct +
          '%. Count more squares or both chambers, or use a lower dilution.',
      });
    } else if (counted === 0 && liveAvg.n > 0) {
      warnings.push({
        code: 'zero-count', field: 'live1',
        message: 'No live cells counted — check the sample and the counting mode.',
      });
    }
    if (sq && Number.isFinite(perSquare)) {
      const max = sq.kind === 'large' ? L.maxPerLarge : L.maxPerSmall;
      if (perSquare > max) {
        warnings.push({
          code: 'dense', field: 'live1',
          message: 'About ' + Math.round(perSquare) + ' cells per ' + sq.kind +
            ' square — too dense to count accurately. Dilute further and recount' +
            (sq.kind === 'large' ? ', or count small squares instead.' : '.'),
        });
      }
    }
  }
  if (liveAvg.n === 2) {
    const mean = (num.live1 + num.live2) / 2;
    if (mean > 0) {
      const diff = Math.abs(num.live1 - num.live2) / mean * 100;
      if (diff > L.disagreePct) {
        warnings.push({
          code: 'disagree', field: 'live2',
          message: 'Count 1 and Count 2 differ by ' + Math.round(diff) +
            '% — mix the suspension well and recount.',
        });
      }
    }
  }
  if (dfOk && df < 1) {
    warnings.push({
      code: 'df-below-1', field: 'df',
      message: 'A dilution factor below 1 means the sample was concentrated — check it ' +
        '(a 1:1 Trypan Blue mix is DF 2).',
    });
  }

  return {
    ok: ok,
    modeId: modeId, mode: mode, multiplier: multiplier, countAll: countAll,
    live: { avg: liveAvg.val, n: liveAvg.n, counted: counted },
    dead: { avg: deadAvg.val, n: deadAvg.n },
    df: dfOk ? df : NaN,
    volML: errors.vol ? NaN : volML,
    density: ok ? density : NaN,
    totalCells: totalCells,
    viability: viability,
    viabilityTone: viabilityTone,
    perSquare: perSquare,
    squareKind: sq ? sq.kind : null,
    errors: errors,
    warnings: warnings,
  };
}

var _LABTOOLS_SUPERSCRIPT = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };

/**
 * Split |n| into a mantissa in [1, 10) rounded to `sig` significant figures
 * and a power-of-ten exponent. @private
 */
function _labtoolsSciParts(n, sig) {
  const s = Math.max(1, Math.min(10, sig || 3));
  let exp = Math.floor(Math.log10(Math.abs(n)));
  let m = Number((n / Math.pow(10, exp)).toPrecision(s));
  if (Math.abs(m) >= 10) { m /= 10; exp += 1; }
  return { m: m, exp: exp, sig: s };
}

/**
 * Scientific notation with unicode superscripts, e.g. 2400000 → '2.40 × 10⁶'.
 * Values with |n| < 1000 are printed plainly (to `sig` significant figures,
 * integers unchanged). Non-finite → '—'.
 *
 * @param {number} n
 * @param {number} [sig=3] significant figures
 * @returns {string}
 */
function labtoolsFormatSci(n, sig) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n === 0) return '0';
  const s = sig || 3;
  if (Math.abs(n) < 1000) {
    if (Number.isInteger(n)) return String(n);
    return String(Number(n.toPrecision(s)));
  }
  const p = _labtoolsSciParts(n, s);
  const exp = String(p.exp).split('').map(function (c) { return _LABTOOLS_SUPERSCRIPT[c] || c; }).join('');
  return p.m.toFixed(s - 1) + ' × 10' + exp;
}

/**
 * Compact K / M / B form, e.g. 2400000 → '2.40 M', 850000 → '850 K'.
 * Values below 1000 are printed plainly. Non-finite → '—'.
 *
 * @param {number} n
 * @param {number} [sig=3] significant figures
 * @returns {string}
 */
function labtoolsFormatCompact(n, sig) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const s = sig || 3;
  const abs = Math.abs(n);
  const scales = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (let i = 0; i < scales.length; i++) {
    if (abs >= scales[i][0]) {
      let v = Number((n / scales[i][0]).toPrecision(s));
      // 999.6 K rounds to 1000 K → promote to the next scale
      if (Math.abs(v) >= 1000 && i > 0) {
        v = Number((n / scales[i - 1][0]).toPrecision(s));
        return _labtoolsTrimSig(v, s) + ' ' + scales[i - 1][1];
      }
      return _labtoolsTrimSig(v, s) + ' ' + scales[i][1];
    }
  }
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(s)));
}

/** Format v to `sig` significant figures keeping trailing zeros (2.40). @private */
function _labtoolsTrimSig(v, sig) {
  if (v === 0) return '0';
  const digits = Math.floor(Math.log10(Math.abs(v))) + 1;
  const decimals = Math.max(0, sig - digits);
  return v.toFixed(decimals);
}

/**
 * Parse a cell number/concentration typed by a user: plain numbers with
 * thousands separators, exponent notation and K / M / B suffixes
 * ('1.5M' → 1500000, '250k' → 250000, '2e6' → 2000000, '1,500,000').
 * Returns NaN for empty or unparseable input.
 *
 * @param {(string|number)} value
 * @returns {number}
 */
function labtoolsParseCellConc(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value === null || value === undefined) return NaN;
  const s = String(value).trim();
  if (!s) return NaN;
  const m = /^(.*?)\s*([kKmMbB])$/.exec(s);
  if (m && m[1]) {
    const base = _labtoolsHemoNum(m[1]);
    if (Number.isNaN(base)) return NaN;
    const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()];
    return base * mult;
  }
  return _labtoolsHemoNum(s);
}


// ═════════════════════════════════════════════════════════════════════════════
// 2. DOM SECTION — functions only; nothing runs at load time
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Render the shared counting UI into `el` and keep it live.
 *
 * Element ids are `<idPrefix>live1`, `live2`, `dead1`, `dead2`, `df`, `vol`,
 * `count-all-toggle`, `dead-block`, `mode-desc`, `live-hint` (Cell Count uses
 * an empty prefix so the test-contract ids `#live1 #dead1 #df #vol` hold).
 *
 * Validation is gentle (D-06): a field shows its error only after the user
 * has interacted with it (input/blur) or after `setState` filled it.
 *
 * @param {HTMLElement} el container (rendered into; never replaced)
 * @param {{
 *   idPrefix?: string,
 *   state?: object,                    initial state (see getState)
 *   defaults?: {modeId?: number, df?: string},
 *   showVolume?: boolean,              default true
 *   volumeLabel?: string,              default 'Resuspension volume'
 *   volumeHelp?: string,
 *   docsHref?: string,                 link to docs/counting-modes.html
 *   onChange?: function(object, object): void   (result, state) after every change
 * }} [opts]
 * @returns {{
 *   getState: function(): {modeId: number, live1: string, live2: string, dead1: string,
 *                          dead2: string, df: string, vol: string, countAll: boolean},
 *   setState: function(object, {silent?: boolean}=): void,
 *   getResult: function(): object,
 *   update: function(): object,        re-read the inputs, re-render, fire onChange
 *   selectMode: function(number): void,
 *   reset: function({keep?: string[]}=): void,   keep e.g. ['modeId', 'df', 'vol']
 *   focus: function(): void,
 *   isEmpty: function(): boolean
 * }}
 */
function labtoolsMountHemocytometer(el, opts) {
  const o = opts || {};
  const p = o.idPrefix || '';
  const defaults = { modeId: 1, df: '20' };
  if (o.defaults) {
    if (o.defaults.modeId) defaults.modeId = Number(o.defaults.modeId);
    if (o.defaults.df !== undefined) defaults.df = String(o.defaults.df);
  }
  const showVolume = o.showVolume !== false;
  const root = typeof el === 'string' ? document.querySelector(el) : el;
  if (!root) { console.error('labtoolsMountHemocytometer: container not found', el); return null; }

  const esc = typeof labtoolsEscapeHtml === 'function' ? labtoolsEscapeHtml : function (s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  const id = function (name) { return p + name; };
  const docsHref = o.docsHref || ((typeof labtoolsRootPrefix === 'function' ? labtoolsRootPrefix() : '../../') +
    'docs/counting-modes.html');

  const SHORT = { 1: 'All 25 small', 2: '5 small', 3: '4 corners', 4: '1 corner' };
  const LONG = { 1: 'All 25 small squares', 2: '5 small squares', 3: '4 large corner squares', 4: '1 large corner square' };

  function countField(name, label, opt) {
    return '<div class="lt-field lt-hemo-field" data-hemo-field="' + name + '">' +
      '<label class="lt-label" for="' + id(name) + '">' + label +
      (opt ? ' <span class="lt-opt">' + opt + '</span>' : '') + '</label>' +
      '<div class="lt-number lt-hemo-number">' +
        '<button type="button" data-step="-1" tabindex="-1" aria-label="Decrease ' + esc(label) + '">−</button>' +
        '<input class="lt-input lt-input-int" id="' + id(name) + '" type="text" inputmode="numeric" ' +
          'autocomplete="off" min="0" step="1" placeholder="' + (opt ? '—' : 'e.g. 80') + '" ' +
          'aria-describedby="' + id(name) + '-msg" />' +
        '<button type="button" data-step="1" tabindex="-1" aria-label="Increase ' + esc(label) + '">+</button>' +
      '</div>' +
      '<p class="lt-field-msg" id="' + id(name) + '-msg" aria-live="polite"></p>' +
    '</div>';
  }

  const modes = (typeof MODES !== 'undefined' && Array.isArray(MODES)) ? MODES : [];
  const tiles = modes.map(function (m) {
    const diagram = typeof makeDiagram === 'function' ? makeDiagram(m.largeHL, m.smallHL) : '';
    return '<button type="button" class="lt-tile lt-hemo-mode" data-value="' + m.id + '" ' +
      'aria-label="' + esc(LONG[m.id] || m.tag.replace(/\n/g, ' ')) + '">' +
      '<span class="lt-hemo-diagram" aria-hidden="true">' + diagram + '</span>' +
      '<span class="lt-tile-title">' + esc(SHORT[m.id] || m.tag.replace(/\n/g, ' ')) + '</span>' +
      '<span class="lt-tile-sub" aria-hidden="true">× ' + m.multiplier + '</span>' +
    '</button>';
  }).join('');

  root.classList.add('lt-hemo');
  root.innerHTML =
    '<div class="lt-field lt-hemo-mode-field">' +
      '<span class="lt-label" id="' + id('hemo-mode-label') + '">Counting mode</span>' +
      '<div class="lt-tile-group lt-tile-group--4 lt-hemo-modes" id="' + id('mode-selector') + '" ' +
        'aria-labelledby="' + id('hemo-mode-label') + '">' + tiles + '</div>' +
      '<p class="lt-help lt-hemo-mode-desc" id="' + id('mode-desc') + '"></p>' +
    '</div>' +
    '<fieldset class="lt-hemo-group lt-hemo-group--live" id="' + id('live-block') + '">' +
      '<legend class="lt-hemo-legend"><span class="lt-hemo-dot" aria-hidden="true"></span>Live cells</legend>' +
      '<div class="lt-hemo-counts">' +
        countField('live1', 'Count 1', '') +
        countField('live2', 'Count 2', 'optional') +
      '</div>' +
      '<p class="lt-help lt-hemo-hint" id="' + id('live-hint') + '"></p>' +
      '<label class="lt-checkbox-row lt-hemo-countall">' +
        '<input type="checkbox" id="' + id('count-all-toggle') + '" />' +
        '<span>Count all cells <span class="lt-opt">no Trypan Blue · dead counts off</span></span>' +
      '</label>' +
    '</fieldset>' +
    '<fieldset class="lt-hemo-group lt-hemo-group--dead" id="' + id('dead-block') + '">' +
      '<legend class="lt-hemo-legend"><span class="lt-hemo-dot" aria-hidden="true"></span>Dead cells ' +
        '<span class="lt-opt">optional · Trypan Blue viability</span></legend>' +
      '<div class="lt-hemo-counts">' +
        countField('dead1', 'Count 1', 'optional') +
        countField('dead2', 'Count 2', 'optional') +
      '</div>' +
    '</fieldset>' +
    '<div class="lt-grid-2 lt-hemo-params">' +
      '<div class="lt-field lt-hemo-field" data-hemo-field="df">' +
        '<label class="lt-label" for="' + id('df') + '">Dilution factor</label>' +
        '<div class="lt-input-group">' +
          '<input class="lt-input lt-input-float" id="' + id('df') + '" type="text" inputmode="decimal" ' +
            'autocomplete="off" aria-describedby="' + id('df') + '-help ' + id('df') + '-msg" />' +
          '<span class="lt-input-addon" aria-hidden="true">×</span>' +
        '</div>' +
        '<p class="lt-help" id="' + id('df') + '-help">Total dilution before loading — e.g. 1:10 in medium, then 1:1 Trypan Blue = 20.</p>' +
        '<p class="lt-field-msg" id="' + id('df') + '-msg" aria-live="polite"></p>' +
      '</div>' +
      (showVolume ?
      '<div class="lt-field lt-hemo-field" data-hemo-field="vol">' +
        '<label class="lt-label" for="' + id('vol') + '">' + esc(o.volumeLabel || 'Resuspension volume') +
          ' <span class="lt-opt">optional</span></label>' +
        '<div class="lt-input-group">' +
          '<input class="lt-input lt-input-float" id="' + id('vol') + '" type="text" inputmode="decimal" ' +
            'autocomplete="off" placeholder="e.g. 1.5" aria-describedby="' + id('vol') + '-help ' + id('vol') + '-msg" />' +
          '<span class="lt-input-addon" aria-hidden="true">mL</span>' +
        '</div>' +
        '<p class="lt-help" id="' + id('vol') + '-help">' + esc(o.volumeHelp || 'Volume of the tube you counted — gives total cells.') + '</p>' +
        '<p class="lt-field-msg" id="' + id('vol') + '-msg" aria-live="polite"></p>' +
      '</div>' : '') +
    '</div>';

  const $ = function (name) { return document.getElementById(id(name)); };
  const inputs = {
    live1: $('live1'), live2: $('live2'), dead1: $('dead1'), dead2: $('dead2'),
    df: $('df'), vol: showVolume ? $('vol') : null,
  };
  const countAllEl = $('count-all-toggle');
  const deadBlock = $('dead-block');
  const touched = {};
  let modeId = defaults.modeId;
  let lastResult = null;

  inputs.df.value = defaults.df;

  const seg = typeof labtoolsSegmented === 'function'
    ? labtoolsSegmented($('mode-selector'), { value: String(modeId), onChange: function (v) { setMode(Number(v)); } })
    : null;
  if (!seg) {
    $('mode-selector').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-value]');
      if (btn) setMode(Number(btn.getAttribute('data-value')));
    });
  }
  if (typeof labtoolsNumberSteppers === 'function') labtoolsNumberSteppers(root);

  function renderMode() {
    const m = _labtoolsHemoMode(modeId);
    if (!m) return;
    if (seg) seg.set(String(modeId), { silent: true });
    else {
      root.querySelectorAll('.lt-hemo-mode').forEach(function (b) {
        const on = Number(b.getAttribute('data-value')) === modeId;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    // m.desc is trusted static markup from labtools-calc.js (MODES).
    $('mode-desc').innerHTML = m.desc + ' <span class="lt-hemo-formula">' + esc(m.formulaNote) + '</span> ' +
      '<a class="lt-hemo-docs" href="' + esc(docsHref) + '">How to count</a>';
    $('live-hint').textContent = m.hint + '. Count 2 is the second chamber; the counts are averaged.';
  }

  function setMode(idNum) {
    if (!_labtoolsHemoMode(idNum)) return;
    modeId = idNum;
    renderMode();
    update();
  }

  function getState() {
    return {
      modeId: modeId,
      live1: inputs.live1.value, live2: inputs.live2.value,
      dead1: inputs.dead1.value, dead2: inputs.dead2.value,
      df: inputs.df.value,
      vol: inputs.vol ? inputs.vol.value : '',
      countAll: !!countAllEl.checked,
    };
  }

  function renderFields(result) {
    Object.keys(inputs).forEach(function (name) {
      const input = inputs[name];
      if (!input) return;
      const field = input.closest('.lt-field');
      const msgEl = document.getElementById(id(name) + '-msg');
      let msg = touched[name] ? (result.errors[name] || '') : '';
      // An empty dilution factor is only flagged once touched; other blanks are fine.
      let tone = msg ? 'invalid' : '';
      if (!msg && touched[name]) {
        const w = result.warnings.filter(function (x) { return x.field === name && x.code === 'df-below-1'; })[0];
        if (w) { msg = 'Below 1 — check the dilution.'; tone = 'warning'; }
      }
      if (field) {
        field.classList.toggle('is-invalid', tone === 'invalid');
        field.classList.toggle('is-warning', tone === 'warning');
      }
      if (tone === 'invalid') input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      if (msgEl) msgEl.textContent = msg;
    });
  }

  function update() {
    const state = getState();
    deadBlock.disabled = state.countAll;
    deadBlock.classList.toggle('is-off', state.countAll);
    lastResult = labtoolsHemoCalc(state);
    renderFields(lastResult);
    if (typeof o.onChange === 'function') {
      try { o.onChange(lastResult, state); } catch (err) { console.error('hemocytometer onChange failed:', err); }
    }
    return lastResult;
  }

  function setState(s, setOpts) {
    const st = s || {};
    if (st.modeId && _labtoolsHemoMode(st.modeId)) modeId = Number(st.modeId);
    ['live1', 'live2', 'dead1', 'dead2', 'df', 'vol'].forEach(function (k) {
      if (!inputs[k]) return;
      if (st[k] === undefined) return;
      inputs[k].value = st[k] === null ? '' : String(st[k]);
      touched[k] = String(inputs[k].value).trim() !== '';
    });
    if (st.countAll !== undefined) countAllEl.checked = !!st.countAll;
    renderMode();
    if (setOpts && setOpts.silent) {
      deadBlock.disabled = countAllEl.checked;
      deadBlock.classList.toggle('is-off', countAllEl.checked);
      lastResult = labtoolsHemoCalc(getState());
      renderFields(lastResult);
      return;
    }
    update();
  }

  function reset(resetOpts) {
    const keep = (resetOpts && resetOpts.keep) || [];
    const prev = getState();
    const next = { modeId: defaults.modeId, live1: '', live2: '', dead1: '', dead2: '', df: defaults.df, vol: '', countAll: false };
    keep.forEach(function (k) { if (k in prev) next[k] = prev[k]; });
    setState(next, resetOpts);
  }

  function isEmpty() {
    const s = getState();
    return !s.live1.trim() && !s.live2.trim() && !s.dead1.trim() && !s.dead2.trim() && !(s.vol || '').trim();
  }

  // ── Events ────────────────────────────────────────────────────────────────
  root.addEventListener('input', function (e) {
    const t = e.target;
    if (!t || !t.id) return;
    const name = t.id.slice(p.length);
    if (name in inputs) touched[name] = true;
    if (t === countAllEl) return;
    update();
  });
  root.addEventListener('change', function (e) {
    if (e.target === countAllEl) {
      if (countAllEl.checked) { inputs.dead1.value = ''; inputs.dead2.value = ''; }
      update();
    }
  });
  root.addEventListener('focusout', function (e) {
    const t = e.target;
    if (!t || !t.id) return;
    const name = t.id.slice(p.length);
    if (name in inputs && !touched[name] && String(t.value).trim() !== '') {
      touched[name] = true;
      renderFields(lastResult || labtoolsHemoCalc(getState()));
    }
  });
  // ArrowUp / ArrowDown step whole counts (text inputs don't do this natively).
  root.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const t = e.target;
    if (!t || !t.closest || !t.closest('.lt-hemo-number')) return;
    const btn = t.parentNode.querySelector('[data-step="' + (e.key === 'ArrowUp' ? '1' : '-1') + '"]');
    if (btn) { e.preventDefault(); btn.click(); }
  });
  if (typeof labtoolsEnterAdvances === 'function') labtoolsEnterAdvances(root);

  renderMode();
  if (o.state) setState(o.state, { silent: true });
  else { lastResult = labtoolsHemoCalc(getState()); }

  return {
    getState: getState,
    setState: setState,
    getResult: function () { return lastResult || labtoolsHemoCalc(getState()); },
    update: update,
    selectMode: setMode,
    reset: reset,
    focus: function () { inputs.live1.focus(); },
    isEmpty: isEmpty,
  };
}

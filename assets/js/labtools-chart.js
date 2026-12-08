'use strict';

/**
 * LabTools — minimal shared chart helpers (DESIGN-GUIDE §6.6, D-11).
 *
 * Plain script, no dependencies, no DOM access at load time (loads in node:vm).
 * Internals live in an IIFE; only the public names below become globals.
 * Chart DRAWING stays in each tool; this file provides ticks, scales, a
 * categorical palette and SVG → string / SVG file / PNG export that resolves
 * CSS variables and stylesheet rules from the live page (no token maps).
 *
 * LABTOOLS_PALETTE — 10 colour-blind-friendly categorical colours, mirrored by
 * the --viz-1 … --viz-10 tokens in labtools.css. Okabe–Ito (Okabe & Ito 2008)
 * plus two Paul Tol "muted" extras (wine, olive). Yellow is last because its
 * contrast on white is low — prefer it for fills, not thin lines.
 *
 *   --viz-1   #0072B2  blue            (Okabe–Ito)
 *   --viz-2   #E69F00  orange          (Okabe–Ito)
 *   --viz-3   #009E73  bluish green    (Okabe–Ito)
 *   --viz-4   #D55E00  vermillion      (Okabe–Ito)
 *   --viz-5   #CC79A7  reddish purple  (Okabe–Ito)
 *   --viz-6   #56B4E9  sky blue        (Okabe–Ito)
 *   --viz-7   #882255  wine            (Tol muted)
 *   --viz-8   #999933  olive           (Tol muted)
 *   --viz-9   #000000  black           (Okabe–Ito)
 *   --viz-10  #F0E442  yellow          (Okabe–Ito)
 *
 * API
 *   labtoolsNiceTicks(min, max, count = 5) → { ticks, step, min, max }
 *   labtoolsScaleLinear([d0, d1], [r0, r1]) → fn  (fn.invert, fn.domain, fn.range, fn.ticks)
 *   labtoolsScaleLog([d0, d1], [r0, r1], base = 10) → fn  (same methods)
 *   labtoolsFormatTick(v, step) → string
 *   labtoolsSvgToString(svgEl, { background }) → string
 *   labtoolsExportSvg(svgEl, filename, opts) → string
 *   labtoolsSvgToPng(svgEl, { scale = 2, background = '#ffffff', maxArea = 16777216 }) → Promise<Blob>
 *   labtoolsExportPng(svgEl, filename, opts) → Promise<Blob>
 */
(function (root) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';
  const XML_NS = 'http://www.w3.org/XML/1998/namespace';
  const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
  const MAX_TICK_COUNT = 50;
  const PNG_MAX_SIDE = 16384;
  const PNG_MAX_AREA = 16777216;        // 4096², the iOS Safari canvas limit
  const DATA_URL_MAX_CHARS = 1000000;   // larger SVGs render through a blob: URL

  /** @type {ReadonlyArray<string>} */
  const LABTOOLS_PALETTE = Object.freeze([
    '#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7',
    '#56B4E9', '#882255', '#999933', '#000000', '#F0E442',
  ]);

  /** Round away binary noise: 0.30000000000000004 → 0.3, -0 → 0. */
  function clean(v, step) {
    if (!Number.isFinite(v)) return v;
    let r = v;
    if (step > 0 && Number.isFinite(step)) {
      r = Math.round(v / step) * step;
      if (!Number.isFinite(r)) r = v;
    }
    const out = Number(r.toPrecision(12));
    return out === 0 ? 0 : out;
  }

  /** 1, 2, 5 × 10^k step closest to `raw` (d3-style thresholds); always finite and > 0. */
  function niceStep(raw) {
    if (!(raw > 0)) return Number.MIN_VALUE;
    if (!Number.isFinite(raw)) return Number.MAX_VALUE;
    const power = Math.floor(Math.log10(raw));
    const base = Math.pow(10, power);
    const err = raw / base;
    const mult = err >= Math.sqrt(50) ? 10 : err >= Math.sqrt(10) ? 5 : err >= Math.sqrt(2) ? 2 : 1;
    const step = mult * base;
    return Number.isFinite(step) && step > 0 ? step : (Number.isFinite(base) && base > 0 ? base : Number.MAX_VALUE);
  }

  const finiteOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);

  /**
   * "Nice" axis ticks. The returned min/max are the niced domain (always
   * containing the input range) and `ticks` run from min to max inclusive in
   * steps of 1, 2 or 5 × 10^k. Filter `ticks` if you want only those inside
   * the data range.
   *
   * - min > max is swapped; min === max is padded by ±10 % (±1 around 0).
   * - Non-finite bounds are ignored (one finite bound behaves like min === max;
   *   none → 0…1). count is clamped to 1…50. Never throws; ticks, step, min and
   *   max are always finite (extreme ranges near ±1.8e308 included).
   *
   * @param {number} min
   * @param {number} max
   * @param {number} [count=5]  approximate number of intervals (hint)
   * @returns {{ ticks: number[], step: number, min: number, max: number }}
   */
  function labtoolsNiceTicks(min, max, count) {
    let lo = Number(min);
    let hi = Number(max);
    const cn = Number(count);
    const n = Number.isFinite(cn) && cn >= 1 ? Math.min(MAX_TICK_COUNT, Math.round(cn)) : 5;
    if (!Number.isFinite(lo) && !Number.isFinite(hi)) { lo = 0; hi = 1; }
    else if (!Number.isFinite(lo)) lo = hi;
    else if (!Number.isFinite(hi)) hi = lo;
    if (lo > hi) { const t = lo; lo = hi; hi = t; }
    if (lo === hi) {
      const pad = lo === 0 ? 1 : Math.max(Math.abs(lo) * 0.1, Number.MIN_VALUE * 2);
      lo = finiteOr(lo - pad, -Number.MAX_VALUE);
      hi = finiteOr(hi + pad, Number.MAX_VALUE);
    }
    const step = niceStep(hi / n - lo / n);   // halves avoid overflow at ±MAX_VALUE
    const niceMin = finiteOr(clean(Math.floor(lo / step + 1e-9) * step, step), lo);
    const niceMax = finiteOr(clean(Math.ceil(hi / step - 1e-9) * step, step), hi);
    const ticks = [];
    const total = Math.round(niceMax / step - niceMin / step);
    const k0 = niceMin / step;   // (k0 + i) * step never overflows where niceMin + i * step could
    for (let i = 0; i <= total && i <= MAX_TICK_COUNT * 4; i++) {
      const v = clean((k0 + i) * step, step);
      if (Number.isFinite(v)) ticks.push(v);
    }
    if (!ticks.length || ticks[ticks.length - 1] < niceMax) ticks.push(niceMax);
    return { ticks, step, min: niceMin, max: niceMax };
  }

  /**
   * Linear scale. fn(v) maps domain → range; fn.invert(px) maps back.
   * A degenerate domain (d0 === d1) maps everything to the range midpoint.
   * fn.ticks(count) → nice ticks INSIDE the domain.
   *
   * @param {[number, number]} domain
   * @param {[number, number]} range
   * @returns {((v: number) => number) & { invert(px: number): number,
   *   domain(): number[], range(): number[], ticks(count?: number): number[] }}
   */
  function labtoolsScaleLinear(domain, range) {
    const d0 = Number(domain && domain[0]);
    const d1 = Number(domain && domain[1]);
    const r0 = Number(range && range[0]);
    const r1 = Number(range && range[1]);
    const dd = d1 - d0;
    const rr = r1 - r0;
    const fn = (v) => (dd === 0 ? (r0 + r1) / 2 : r0 + ((Number(v) - d0) / dd) * rr);
    fn.invert = (px) => (rr === 0 ? d0 : d0 + ((Number(px) - r0) / rr) * dd);
    fn.domain = () => [d0, d1];
    fn.range = () => [r0, r1];
    fn.ticks = (count) => {
      const a = Math.min(d0, d1);
      const b = Math.max(d0, d1);
      const t = labtoolsNiceTicks(a, b, count);
      const eps = t.step * 1e-9;
      return t.ticks.filter((x) => x >= a - eps && x <= b + eps);
    };
    return fn;
  }

  /**
   * Logarithmic scale (e.g. qPCR standard-curve quantities). Values ≤ 0 map to
   * NaN — filter them before plotting. A domain with a non-positive bound makes
   * every output NaN.
   *
   * @param {[number, number]} domain   both > 0
   * @param {[number, number]} range
   * @param {number} [base=10]
   * @returns {((v: number) => number) & { invert(px: number): number,
   *   domain(): number[], range(): number[], ticks(count?: number): number[] }}
   */
  function labtoolsScaleLog(domain, range, base) {
    const b = Number(base) > 0 && Number(base) !== 1 ? Number(base) : 10;
    const d0 = Number(domain && domain[0]);
    const d1 = Number(domain && domain[1]);
    const valid = d0 > 0 && d1 > 0;
    const lg = (v) => Math.log(v) / Math.log(b);
    const inner = labtoolsScaleLinear(valid ? [lg(d0), lg(d1)] : [0, 1], range);
    const fn = (v) => (valid && Number(v) > 0 ? inner(lg(Number(v))) : NaN);
    fn.invert = (px) => (valid ? clean(Math.pow(b, inner.invert(px))) : NaN);
    fn.domain = () => [d0, d1];
    fn.range = () => inner.range();
    fn.ticks = (count) => {
      if (!valid) return [];
      const lo = Math.min(d0, d1);
      const hi = Math.max(d0, d1);
      const k0 = Math.floor(lg(lo) + 1e-9);
      const k1 = Math.ceil(lg(hi) - 1e-9);
      const inRange = (x) => x >= lo * (1 - 1e-9) && x <= hi * (1 + 1e-9);
      const want = Number(count) >= 1 ? Math.min(MAX_TICK_COUNT, Number(count)) : 5;
      let ticks = [];
      for (let k = k0; k <= k1 && ticks.length < 1000; k++) {
        const p = clean(Math.pow(b, k));
        if (inRange(p)) ticks.push(p);
      }
      if (ticks.length < Math.min(3, want) && b === 10) {
        ticks = [];
        for (let k = k0 - 1; k <= k1; k++) {
          for (const m of [1, 2, 5]) {
            const v = clean(m * Math.pow(10, k));
            if (inRange(v)) ticks.push(v);
          }
        }
      } else if (ticks.length > want * 2) {
        const every = Math.ceil(ticks.length / want);
        ticks = ticks.filter((_, i) => i % every === 0);
      }
      return ticks;
    };
    return fn;
  }

  /** Decimals needed to print multiples of `step` (0.25 → 2, 20 → 0, 1/3 → 3, 1e-5 → 5). */
  function stepDecimals(step) {
    const str = String(Number(step.toPrecision(3)));
    const em = /e-(\d+)$/.exec(str);
    if (em) return Math.min(20, Number(em[1]) + (str.split('e')[0].split('.')[1] || '').length);
    return Math.min(20, (str.split('.')[1] || '').length);
  }

  /** Decimals of the step's mantissa (2.5e5 → 1, 2e5 → 0). */
  function mantissaDecimals(step) {
    const m = step / Math.pow(10, Math.floor(Math.log10(step)));
    return ((String(Number(m.toPrecision(3)))).split('.')[1] || '').length;
  }

  function expString(x, digits) {
    const parts = x.toExponential(Math.max(0, Math.min(20, digits))).split('e');
    const mant = parts[0].indexOf('.') >= 0 ? parts[0].replace(/0+$/, '').replace(/\.$/, '') : parts[0];
    return mant + 'e' + Number(parts[1]);
  }

  /**
   * Format a tick value. With a step, prints the decimals the step needs
   * (step 0.25 → '1.25', 0.5 → '1.0', 20 → '40', 1/3 → '0.333'), and compact
   * exponent notation ('2e5', '1.2e6', '7.5e5', '5e-5') when the step is ≥ 1e5
   * or < 1e-4 — so every tick on one axis shares a notation. Without a step:
   * up to 6 significant digits, exponent when the rounded |v| ≥ 1e6 or < 1e-4
   * (999999.7 → '1e6'). Non-finite → '—'.
   *
   * @param {number} v
   * @param {number} [step]
   * @returns {string}
   */
  function labtoolsFormatTick(v, step) {
    const x = Number(v);
    if (!Number.isFinite(x)) return '—';
    const s = Number(step);
    const hasStep = Number.isFinite(s) && s > 0;
    if (hasStep) {
      const useExp = s >= 1e5 || s < 1e-4;
      if (x === 0) return useExp ? '0' : (0).toFixed(stepDecimals(s));
      if (useExp) {
        const digits = Math.floor(Math.log10(Math.abs(x))) - Math.floor(Math.log10(s)) + mantissaDecimals(s);
        return expString(x, digits);
      }
      const out = x.toFixed(stepDecimals(s));
      return /^-0(\.0+)?$/.test(out) ? out.slice(1) : out;
    }
    if (x === 0) return '0';
    const rounded = Number(x.toPrecision(6));
    const ar = Math.abs(rounded);
    if (ar >= 1e6 || ar < 1e-4) return expString(rounded, 5);
    return String(rounded);
  }

  // ── SVG export ──────────────────────────────────────────────────────────────

  /** Presentation properties considered for inlining; `own` = non-inherited, with initial values. */
  const INHERITED_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
    'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing',
    'visibility', 'paint-order', 'shape-rendering'];
  const OWN_PROPS = { opacity: '1', 'stop-color': 'rgb(0, 0, 0)', 'stop-opacity': '1', 'dominant-baseline': 'auto' };
  const ROOT_INITIAL = {
    fill: 'rgb(0, 0, 0)', 'fill-opacity': '1', 'fill-rule': 'nonzero', stroke: 'none', 'stroke-width': '1px',
    'stroke-opacity': '1', 'stroke-dasharray': 'none', 'stroke-dashoffset': '0px', 'stroke-linecap': 'butt',
    'stroke-linejoin': 'miter', 'stroke-miterlimit': '4', 'font-style': 'normal', 'font-weight': '400',
    'text-anchor': 'start', 'letter-spacing': 'normal', 'paint-order': 'normal', 'shape-rendering': 'auto',
  };

  /** Export size: numeric width/height attrs → viewBox → layout box → 300×150. */
  function measureSvg(svgEl) {
    const num = (a) => {
      const v = svgEl.getAttribute(a);
      return v && /^\s*[\d.]+(px)?\s*$/.test(v) ? parseFloat(v) : NaN;
    };
    let w = num('width');
    let h = num('height');
    const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const hasViewBox = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
    if (!(w > 0) || !(h > 0)) {
      if (hasViewBox) {
        if (w > 0) h = (w * vb[3]) / vb[2];
        else if (h > 0) w = (h * vb[2]) / vb[3];
        else { w = vb[2]; h = vb[3]; }
      } else if (typeof svgEl.getBoundingClientRect === 'function') {
        const r = svgEl.getBoundingClientRect();
        if (!(w > 0)) w = r.width;
        if (!(h > 0)) h = r.height;
      }
    }
    if (!(w > 0)) w = 300;
    if (!(h > 0)) h = 150;
    return { width: w, height: h, hasViewBox };
  }

  /** Replace var(--x[, fallback]) with the custom properties computed on `cs`. */
  function resolveVarText(text, cs) {
    let out = String(text);
    for (let guard = 0; guard < 10 && out.indexOf('var(') >= 0; guard++) {
      const next = out.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g, (m, name, fb) => {
        const v = cs ? cs.getPropertyValue(name).trim() : '';
        return v || (fb != null ? fb.trim() : '');
      });
      if (next === out) break;
      out = next;
    }
    return out;
  }

  /**
   * Normalizes presentation-attribute values to computed form inside a shadow
   * root (page stylesheets cannot reach it), so '#f00' compares equal to
   * 'rgb(255, 0, 0)'.
   */
  function makeAttrNormalizer(doc, view) {
    let host = null;
    let probe = null;
    const cache = new Map();
    return {
      norm(prop, value) {
        const key = prop + '\u0000' + value;
        if (cache.has(key)) return cache.get(key);
        if (!probe) {
          host = doc.createElement('div');
          host.style.cssText = 'position:fixed;left:-100000px;top:0;width:0;height:0;overflow:hidden;';
          const shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
          const svg = doc.createElementNS(SVG_NS, 'svg');
          probe = doc.createElementNS(SVG_NS, 'g');
          svg.appendChild(probe);
          shadow.appendChild(svg);
          doc.body.appendChild(host);
        }
        probe.setAttribute(prop, value);
        const v = view.getComputedStyle(probe).getPropertyValue(prop);
        probe.removeAttribute(prop);
        cache.set(key, v);
        return v;
      },
      dispose() { if (host) host.remove(); host = null; probe = null; },
    };
  }

  /** Fix attributes created with setAttribute('xmlns…' / 'xlink:…' / 'xml:…') in an HTML document. */
  function fixNamespaces(el) {
    for (const a of Array.from(el.attributes)) {
      if (a.namespaceURI !== null) continue;
      if (a.name === 'xmlns' || a.name.indexOf('xmlns:') === 0) {
        el.removeAttribute(a.name);      // XMLSerializer declares what it needs
      } else if (a.name.indexOf('xlink:') === 0) {
        el.removeAttribute(a.name);
        el.setAttributeNS(XLINK_NS, a.name, a.value);
      } else if (a.name.indexOf('xml:') === 0) {
        el.removeAttribute(a.name);
        el.setAttributeNS(XML_NS, a.name, a.value);
      }
    }
  }

  /** Clone + inline + serialize. Returns the text and the size it declares. */
  function serializeSvg(svgEl, opts) {
    const o = opts || {};
    const doc = svgEl.ownerDocument || document;
    const view = doc.defaultView || window;
    let host = null;
    const origParent = svgEl.parentNode;
    const origNext = svgEl.nextSibling;
    if (!svgEl.isConnected) {
      host = doc.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none;';
      doc.body.appendChild(host);
      host.appendChild(svgEl);
    }
    const normalizer = makeAttrNormalizer(doc, view);
    try {
      const size = measureSvg(svgEl);
      const clone = svgEl.cloneNode(true);
      const liveAll = [svgEl].concat(Array.from(svgEl.querySelectorAll('*')));
      const cloneAll = [clone].concat(Array.from(clone.querySelectorAll('*')));
      const csCache = new Map();
      const csOf = (el) => {
        if (!csCache.has(el)) csCache.set(el, view.getComputedStyle(el));
        return csCache.get(el);
      };
      const probeStyle = doc.documentElement.style;
      const isCssProp = (name) => name !== 'style'
        && (name in probeStyle || name.replace(/-([a-z])/g, (m, c) => c.toUpperCase()) in probeStyle);

      for (let i = 0; i < liveAll.length && i < cloneAll.length; i++) {
        const live = liveAll[i];
        const copy = cloneAll[i];
        const cs = csOf(live);
        fixNamespaces(copy);
        // 1) attributes / inline style using var()
        for (const attr of Array.from(live.attributes)) {
          if (attr.value.indexOf('var(') < 0) continue;
          if (attr.name === 'style') {
            for (let k = 0; k < live.style.length; k++) {
              const prop = live.style[k];
              if (live.style.getPropertyValue(prop).indexOf('var(') >= 0) {
                copy.style.setProperty(prop, cs.getPropertyValue(prop), live.style.getPropertyPriority(prop));
              }
            }
            const rest = copy.getAttribute('style') || '';
            if (rest.indexOf('var(') >= 0) copy.setAttribute('style', resolveVarText(rest, cs));
          } else if (isCssProp(attr.name) && cs.getPropertyValue(attr.name)) {
            copy.setAttribute(attr.name, cs.getPropertyValue(attr.name));
          } else {
            copy.setAttribute(attr.name, resolveVarText(attr.value, cs));
          }
        }
        // 2) values coming from stylesheets/inheritance. Only inline style counts
        //    as explicit; a presentation attribute is kept only if it still wins.
        const isRoot = i === 0;
        const explicitInline = (prop) => {
          const v = copy.style ? copy.style.getPropertyValue(prop) : '';
          return !!v && v.indexOf('var(') < 0;
        };
        const attrMatches = (prop, v) => {
          const a = copy.getAttribute(prop);
          return a != null && a !== '' && normalizer.norm(prop, a) === v;
        };
        const pcs = isRoot || !live.parentElement ? null : csOf(live.parentElement);
        for (const prop of INHERITED_PROPS) {
          if (isRoot && prop === 'visibility') continue;     // forced below
          const v = cs.getPropertyValue(prop);
          if (!v || explicitInline(prop) || attrMatches(prop, v)) continue;
          const hasAttr = copy.hasAttribute(prop);
          const rootFont = isRoot && (prop === 'font-family' || prop === 'font-size');
          const differs = pcs ? pcs.getPropertyValue(prop) !== v : isRoot && v !== ROOT_INITIAL[prop];
          if (hasAttr || rootFont || differs) copy.style.setProperty(prop, v);
        }
        for (const prop of Object.keys(OWN_PROPS)) {
          const v = cs.getPropertyValue(prop);
          if (!v || explicitInline(prop) || attrMatches(prop, v)) continue;
          if (copy.hasAttribute(prop) || v !== OWN_PROPS[prop]) copy.style.setProperty(prop, v);
        }
        if (!isRoot && cs.getPropertyValue('display') === 'none' && !explicitInline('display')) copy.style.setProperty('display', 'none');
      }

      // <style> blocks inside the SVG: resolve var() against the root's custom properties.
      for (const st of Array.from(clone.querySelectorAll('style'))) {
        if ((st.textContent || '').indexOf('var(') >= 0) st.textContent = resolveVarText(st.textContent, csOf(svgEl));
      }
      for (const el of Array.from(clone.querySelectorAll('[data-export="skip"]'))) el.remove();
      // An SVG inside a visibility:hidden host (off-screen export) must not export blank.
      clone.style.setProperty('visibility', 'visible');
      clone.setAttributeNS(XMLNS_NS, 'xmlns', SVG_NS);
      const fmtN = (n) => String(Math.round(n * 100) / 100);
      clone.setAttribute('width', fmtN(size.width));
      clone.setAttribute('height', fmtN(size.height));
      if (!size.hasViewBox) clone.setAttribute('viewBox', '0 0 ' + fmtN(size.width) + ' ' + fmtN(size.height));
      if (o.background && o.background !== 'transparent') {
        const vb = clone.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number);
        const bg = doc.createElementNS(SVG_NS, 'rect');
        bg.setAttribute('x', String(vb[0]));
        bg.setAttribute('y', String(vb[1]));
        bg.setAttribute('width', String(vb[2]));
        bg.setAttribute('height', String(vb[3]));
        bg.setAttribute('fill', String(o.background));
        clone.insertBefore(bg, clone.firstChild);
      }
      return { text: new XMLSerializer().serializeToString(clone), width: size.width, height: size.height };
    } finally {
      normalizer.dispose();
      if (host) {
        if (origParent) origParent.insertBefore(svgEl, origNext);
        else host.removeChild(svgEl);
        host.remove();
      }
    }
  }

  const isSvgEl = (el) => !!el && el.nodeType === 1 && typeof document !== 'undefined';

  /**
   * Serialize an SVG element to a standalone SVG document string.
   *
   * - Clones the element (the live SVG is never modified).
   * - Attributes / inline styles using var(--x) get the value computed on the
   *   LIVE element (getComputedStyle), so scoped overrides and themes resolve
   *   exactly as on screen.
   * - Presentation properties set by stylesheets (classes, descendant
   *   selectors) are inlined, including where a class rule overrides a
   *   presentation attribute. The root gets the page font and visibility:visible
   *   (exports from a visibility:hidden host are not blank).
   * - Fixes xmlns / xlink: / xml: attributes created with setAttribute; adds
   *   xmlns, absolute width/height and a viewBox when missing.
   * - Elements with data-export="skip" (hover marks, focus rings) are dropped.
   * - A detached SVG is attached off-screen for the call and put back.
   *
   * @param {SVGSVGElement} svgEl
   * @param {{ background?: string }} [opts]  optional background rect (e.g. '#ffffff')
   * @returns {string} '' when svgEl is not an element
   */
  function labtoolsSvgToString(svgEl, opts) {
    if (!isSvgEl(svgEl)) return '';
    return serializeSvg(svgEl, opts).text;
  }

  /** Blob download without labtools-common.js. */
  function downloadBlob(filename, blob) {
    if (typeof labtoolsDownloadBlob === 'function') {
      labtoolsDownloadBlob(filename, blob);   // eslint-disable-line no-undef
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /**
   * Download an SVG element as a standalone .svg file (XML prolog included).
   * Uses labtoolsDownloadText from labtools-common.js when present.
   *
   * @param {SVGSVGElement} svgEl
   * @param {string} [filename='figure.svg']
   * @param {{ background?: string }} [opts]
   * @returns {string} the SVG text downloaded ('' if nothing to export)
   */
  function labtoolsExportSvg(svgEl, filename, opts) {
    const body = labtoolsSvgToString(svgEl, opts);
    if (!body) return '';
    const text = '<?xml version="1.0" encoding="UTF-8"?>\n' + body;
    const name = filename || 'figure.svg';
    const mime = 'image/svg+xml;charset=utf-8';
    if (typeof labtoolsDownloadText === 'function') labtoolsDownloadText(name, text, mime);   // eslint-disable-line no-undef
    else downloadBlob(name, new Blob([text], { type: mime }));
    return text;
  }

  /**
   * Render an SVG element to a PNG Blob (Image + canvas).
   *
   * Size = the export size (same measurement as labtoolsSvgToString) × scale,
   * clamped so neither side exceeds 16384 px and the area stays ≤ maxArea
   * (default 16,777,216 px = 4096², the iOS Safari canvas limit). SVGs over
   * ~1 MB are loaded through a blob: URL, smaller ones through a data: URL.
   * Web fonts are not available inside an SVG image; text uses the system
   * fonts named in the computed font-family.
   *
   * @param {SVGSVGElement} svgEl
   * @param {{ scale?: number, background?: string|null, maxArea?: number }} [opts]
   *   background default '#ffffff'; null/'transparent' keeps transparency
   * @returns {Promise<Blob>} rejects if the SVG cannot be rendered
   */
  function labtoolsSvgToPng(svgEl, opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      if (!isSvgEl(svgEl)) { reject(new Error('labtoolsSvgToPng: not an SVG element')); return; }
      let out;
      try { out = serializeSvg(svgEl); } catch (err) { reject(err); return; }
      const maxArea = Number(o.maxArea) > 0 ? Number(o.maxArea) : PNG_MAX_AREA;
      let scale = Number(o.scale) > 0 ? Number(o.scale) : 2;
      scale = Math.min(scale, PNG_MAX_SIDE / out.width, PNG_MAX_SIDE / out.height, Math.sqrt(maxArea / (out.width * out.height)));
      let cw = Math.max(1, Math.floor(out.width * scale));
      let ch = Math.max(1, Math.floor(out.height * scale));
      while (cw * ch > maxArea && (cw > 1 || ch > 1)) { cw = Math.max(1, cw - 1); ch = Math.max(1, Math.floor((cw * out.height) / out.width)); }
      const background = o.background === undefined ? '#ffffff' : o.background;
      let blobUrl = null;
      const img = new Image();
      const done = () => { if (blobUrl) URL.revokeObjectURL(blobUrl); };
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (background && background !== 'transparent') {
            ctx.fillStyle = background;
            ctx.fillRect(0, 0, cw, ch);
          }
          ctx.drawImage(img, 0, 0, cw, ch);
          done();
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error('labtoolsSvgToPng: canvas.toBlob returned null (canvas too large?)'));
          }, 'image/png');
        } catch (err) {
          done();
          reject(err);
        }
      };
      img.onerror = () => { done(); reject(new Error('labtoolsSvgToPng: the browser could not render this SVG')); };
      if (out.text.length > DATA_URL_MAX_CHARS) {
        blobUrl = URL.createObjectURL(new Blob([out.text], { type: 'image/svg+xml;charset=utf-8' }));
        img.src = blobUrl;
      } else {
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(out.text);
      }
    });
  }

  /**
   * Render to PNG and download it. Resolves with the Blob; rejects on failure
   * (show a toast from the caller).
   *
   * @param {SVGSVGElement} svgEl
   * @param {string} [filename='figure.png']
   * @param {{ scale?: number, background?: string|null, maxArea?: number }} [opts]
   * @returns {Promise<Blob>}
   */
  function labtoolsExportPng(svgEl, filename, opts) {
    return labtoolsSvgToPng(svgEl, opts).then((blob) => {
      downloadBlob(filename || 'figure.png', blob);
      return blob;
    });
  }

  root.LABTOOLS_PALETTE = LABTOOLS_PALETTE;
  root.labtoolsNiceTicks = labtoolsNiceTicks;
  root.labtoolsScaleLinear = labtoolsScaleLinear;
  root.labtoolsScaleLog = labtoolsScaleLog;
  root.labtoolsFormatTick = labtoolsFormatTick;
  root.labtoolsSvgToString = labtoolsSvgToString;
  root.labtoolsExportSvg = labtoolsExportSvg;
  root.labtoolsSvgToPng = labtoolsSvgToPng;
  root.labtoolsExportPng = labtoolsExportPng;
})(typeof window !== 'undefined' ? window : globalThis);

'use strict';

/**
 * qPCR Plate Planner — pure core (no DOM; loads in node:vm).
 *
 * Optional globals (read at call time, never required):
 *   LABTOOLS_PALETTE   (labtools-chart.js)  gene colours, = --viz-1…10
 *
 * Publishes ONE global: `qppCore`.
 *
 * ── Ported from `origin/dev` (D-21) ─────────────────────────────────────────
 * `buildSamples`, `packPlates` and `toPlateLayout` are the dev functions
 * `qpcrBuildSamples`, `qpcrPackPlates` and `qpcrToPlateLayout`
 * (dev:assets/js/labtools-calc.js §8) with their geometry and output kept
 * byte-for-byte: tests/unit/qpcr-plate-planner.test.mjs checks them well-for-
 * well against tests/fixtures/qpcr-layout-neuronal-8plate.csv. `planBands` is
 * the dev page's band planner (anchor on band 0 of every plate).
 *
 * ── Params (the tool's whole editable state; plain JSON) ───────────────────
 *   {
 *     factors: [{ name, values }],          values: comma/newline-separated text
 *     genes:   [{ name, role }],            role: 'reference' | 'target'
 *     skip:    { [sampleId]: true },        excluded combinations
 *     replicates: 1–4, bandsPerPlate: 1–6, ntc: boolean, plateType: '96'
 *   }
 * Extra keys on factor/gene objects (e.g. the rows component's rowId) are kept
 * by `normalizeParams` and ignored by the planner.
 *
 * ── plan(params) result ─────────────────────────────────────────────────────
 *   { ok, error: { code, message } | null,
 *     allSamples, samples, genes, anchor, colors: { gene → hex },
 *     packed: { plates: [{ name, plateType, cutCorners, assignments }] } | null,
 *     layout: plate-layout payload | null,
 *     stats: { combos, samples, genes, plates, wellsUsed, wellsFree, wellsTotal, capacity, maxBands } }
 */
(function (root) {
  const PLATE_DIMS = Object.freeze({ '96': Object.freeze({ rows: 8, cols: 12 }) });
  const ROLES = Object.freeze(['reference', 'target']);
  const NTC_COLOR = '#9aa0a6';
  const LIMITS = Object.freeze({ replicates: [1, 4], bandsPerPlate: [1, 6] });
  // Same 10 colours as LABTOOLS_PALETTE (labtools-chart.js) for node:vm use.
  const hasOwn = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  /** Skip maps are keyed by user text: only own keys count ("toString" is a valid sample). */
  const isSkipped = (skip, id) => hasOwn(skip, id) && !!skip[id];
  const FALLBACK_PALETTE = Object.freeze([
    '#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7',
    '#56B4E9', '#882255', '#999933', '#000000', '#F0E442',
  ]);

  // ───────────────────────────────────────────────────────────────────────────
  // 1. Ported dev functions (keep identical)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Cartesian product of ordered factors → sample identities. General over any
   * number of factors (e.g. Treatment × Timepoint, or just Sample).
   * (dev: qpcrBuildSamples)
   *
   * @param {Array<{name:string, values:string[]}>} factors  ordered factor lists
   * @param {Object} [opts]
   * @param {string} [opts.sep='_']  joiner for the composite id/label
   * @param {string[]} [opts.skip=[]] sample ids (composite labels) to exclude
   * @returns {Array<{ id:string, label:string, parts:Object<string,string> }>}
   * @example buildSamples([{name:'T',values:['Ctrl','T1']},{name:'TP',values:['1','2']}])
   *   // → Ctrl_1, Ctrl_2, T1_1, T1_2
   */
  function buildSamples(factors, opts) {
    const o = opts || {};
    const sep = o.sep != null ? o.sep : '_';
    const skip = new Set(o.skip || []);
    const lists = (factors || []).filter((f) => f && Array.isArray(f.values) && f.values.length);
    if (!lists.length) return [];
    let combos = [{}];
    for (const f of lists) {
      const next = [];
      for (const partial of combos) {
        for (const v of f.values) {
          next.push(Object.assign({}, partial, { [f.name]: v }));
        }
      }
      combos = next;
    }
    return combos
      .map((parts) => {
        const label = lists.map((f) => parts[f.name]).join(sep);
        return { id: label, label, parts };
      })
      .filter((s) => !skip.has(s.id));
  }

  /**
   * Pack samples × gene bands into one or more plates. Assignment values are
   * LITERAL (gene name, sample label, content role, hex colour).
   * (dev: qpcrPackPlates)
   *
   * Geometry: each non-null band occupies `2 × replicates` columns; samples fill
   * 2 per row down the rows, each sample spanning `replicates` adjacent
   * columns; the last row holds the NTC duplicate.
   *
   * @param {Object} cfg
   * @param {Array<{name:string, bands:Array<{name:string, role:string, color?:string}|null>}>} cfg.plates
   * @param {Array<{label:string}|string>} cfg.samples
   * @param {number} [cfg.replicates=2]
   * @param {string} [cfg.plateType='96']
   * @param {number} [cfg.rows=8]
   * @param {number} [cfg.cols=12]
   * @param {boolean} [cfg.ntc=true]           add an NTC duplicate row per band
   * @param {string[]} [cfg.referenceGenes=[]] anchor genes required on every plate
   * @param {function} [cfg.colorForGene]      (name, role) → hex; optional
   * @param {string} [cfg.ntcColor='#9aa0a6']
   * @returns {{ plates: Array<{name,plateType,cutCorners,assignments}> }}
   * @throws if a plate omits a required reference gene, or samples overflow a band.
   */
  function packPlates(cfg) {
    const c = cfg || {};
    const replicates = c.replicates > 0 ? Math.floor(c.replicates) : 2;
    const plateType = c.plateType || '96';
    const rows = c.rows > 0 ? c.rows : 8;
    const cols = c.cols > 0 ? c.cols : 12;
    const ntc = c.ntc !== false;
    const ntcColor = c.ntcColor || NTC_COLOR;
    const refSet = new Set((c.referenceGenes || []).map((g) => (g && g.name) || g).filter(Boolean));
    const samples = (c.samples || []).map((s) => (typeof s === 'string' ? { label: s } : s));

    const bandWidth = 2 * replicates;                 // columns consumed by one band
    const sampleRows = ntc ? rows - 1 : rows;         // rows available for samples
    const bandCapacity = sampleRows * 2;              // 2 samples per row
    if (samples.length > bandCapacity) {
      throw new Error('qpcrPackPlates: ' + samples.length + ' samples exceed band capacity ' +
        bandCapacity + ' (' + plateType + ', ' + replicates + '× replicates, ntc=' + ntc + ')');
    }

    const rowLabel = (r) => String.fromCharCode(65 + r);   // 0 → 'A'
    const wellId = (r, col) => rowLabel(r) + (col + 1);
    const ntcRow = rows - 1;

    const out = (c.plates || []).map((plate) => {
      const bands = plate.bands || [];
      if (bands.length * bandWidth > cols) {
        throw new Error('qpcrPackPlates: plate "' + plate.name + '" needs ' +
          (bands.length * bandWidth) + ' columns but plate has ' + cols);
      }
      // Reference-anchor invariant: every plate must carry each required reference.
      const present = new Set(bands.filter(Boolean).map((b) => b.name));
      for (const ref of refSet) {
        if (!present.has(ref)) {
          throw new Error('qpcrPackPlates: plate "' + plate.name +
            '" is missing required reference gene "' + ref + '"');
        }
      }

      const assignments = {};
      bands.forEach((gene, b) => {
        if (!gene) return;                            // spare / skipped band
        const base = b * bandWidth;
        const color = gene.color || (c.colorForGene ? c.colorForGene(gene.name, gene.role) : '') || '#666666';
        samples.forEach((sample, s) => {
          const r = Math.floor(s / 2);
          const pair = s % 2;                         // 0 → first replicate block, 1 → second
          const c0 = base + pair * replicates;
          for (let k = 0; k < replicates; k++) {
            assignments[wellId(r, c0 + k)] =
              { gene: gene.name, sample: sample.label, content: gene.role || 'target', color: color };
          }
        });
        if (ntc) {
          for (let k = 0; k < replicates; k++) {
            assignments[wellId(ntcRow, base + k)] =
              { gene: 'NTC', sample: '', content: 'NTC', color: ntcColor };
          }
        }
      });

      return { name: plate.name, plateType: plateType, cutCorners: [], assignments: assignments };
    });

    return { plates: out };
  }

  /**
   * Convert a packPlates result into a Workbench `plate-layout` payload shaped
   * like the Microplate Layout Planner's own export: `gene` becomes a coloured
   * category field (value = category id; name/colour in categoriesByField),
   * while `sample` and `content` stay literal text fields.
   * (dev: qpcrToPlateLayout)
   *
   * @param {{plates:Array}} packed  output of packPlates
   * @returns {{plates:Array, fields:Array, categoriesByField:Object}}
   */
  function toPlateLayout(packed) {
    const fields = [
      { id: 'sample',  key: 'sample',  name: 'Sample ID', kind: 'text' },
      { id: 'gene',    key: 'gene',    name: 'Gene',      kind: 'category' },
      { id: 'content', key: 'content', name: 'Content',   kind: 'text' },
    ];
    const geneCats = [];
    const geneCatByName = new Map();     // gene name → category id
    let catSeq = 1;
    const geneCatId = (name, color) => {
      if (!geneCatByName.has(name)) {
        const id = 'g' + (catSeq++);
        geneCats.push({ id: id, name: name, color: color || '#666666' });
        geneCatByName.set(name, id);
      }
      return geneCatByName.get(name);
    };

    const plates = (packed.plates || []).map((p) => {
      const assignments = {};
      Object.keys(p.assignments).forEach((well) => {
        const a = p.assignments[well];
        const rec = {};
        if (a.sample)  rec.sample = a.sample;
        if (a.gene)    rec.gene = geneCatId(a.gene, a.color);
        if (a.content) rec.content = a.content;
        assignments[well] = rec;
      });
      return { name: p.name, plateType: p.plateType, cutCorners: p.cutCorners || [], assignments: assignments };
    });

    return { plates: plates, fields: fields, categoriesByField: { gene: geneCats } };
  }

  /**
   * Auto-plan gene bands: the anchor (first reference) sits on band 0 of every
   * plate; the remaining genes fill the other bands in order; trailing bands
   * stay empty (null). (dev page: planBands)
   *
   * Deviation from dev: with 1 band per plate dev silently used 2 bands. Here a
   * 1-band plan only holds the anchor, so other genes are an error (the
   * caller reports it) instead of a hidden wider layout.
   *
   * @param {Array<{name:string, role:string}>} genes  active genes, in order
   * @param {number} bandsPerPlate
   * @returns {Array<{name:string, bands:Array<{name:string, role:string}|null>}>}
   * @throws when there is no reference gene, or 1 band leaves no room for the others
   */
  function planBands(genes, bandsPerPlate) {
    const refs = genes.filter((g) => g.role === 'reference');
    if (!refs.length) throw new Error('Add at least one reference gene (the plate anchor).');
    const anchor = refs[0];
    const others = genes.filter((g) => g !== anchor);
    const bands = Math.max(1, Math.floor(bandsPerPlate) || 1);
    if (bands === 1) {
      if (others.length) throw new Error('With 1 band per plate only the anchor fits.');
      return [{ name: 'Plate 1', bands: [anchor] }];
    }
    const perPlate = bands - 1;
    const plates = [];
    const nPlates = Math.max(1, Math.ceil(others.length / perPlate));
    for (let i = 0; i < nPlates; i++) {
      const row = [anchor];
      for (let j = 0; j < perPlate; j++) row.push(others[i * perPlate + j] || null);
      plates.push({ name: 'Plate ' + (i + 1), bands: row });
    }
    return plates;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Params
  // ───────────────────────────────────────────────────────────────────────────

  function clampInt(v, lo, hi, fallback) {
    const n = typeof v === 'number' ? v : parseInt(String(v == null ? '' : v).trim(), 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, Math.round(n)));
  }

  /** The dev tool's starting state. */
  function defaultParams() {
    return {
      factors: [{ name: 'Sample', values: 'S1, S2, S3' }],
      genes: [
        { name: 'HPRT1', role: 'reference' },
        { name: 'GAPDH', role: 'reference' },
        { name: 'MAP2', role: 'target' },
        { name: 'GFAP', role: 'target' },
      ],
      skip: {},
      replicates: 2,
      bandsPerPlate: 3,
      ntc: true,
      plateType: '96',
    };
  }

  /**
   * Sanitize any (possibly stale or hand-edited) params object. Accepts dev's
   * `valuesRaw` spelling for factor values. Unknown keys on rows are kept.
   *
   * @param {*} p
   * @returns {Object} a fresh params object
   */
  function normalizeParams(p) {
    const d = defaultParams();
    const src = p && typeof p === 'object' ? p : {};
    const str = (v) => (v === null || v === undefined ? '' : String(v));
    const factors = Array.isArray(src.factors)
      ? src.factors.filter((f) => f && typeof f === 'object').map((f) => {
        const out = Object.assign({}, f);
        out.name = str(f.name);
        out.values = str(f.values !== undefined ? f.values : f.valuesRaw);
        delete out.valuesRaw;
        return out;
      })
      : d.factors;
    const genes = Array.isArray(src.genes)
      ? src.genes.filter((g) => g && typeof g === 'object').map((g) => {
        const out = Object.assign({}, g);
        out.name = str(g.name);
        out.role = g.role === 'reference' ? 'reference' : 'target';
        return out;
      })
      : d.genes;
    const skip = Object.create(null);
    if (src.skip && typeof src.skip === 'object' && !Array.isArray(src.skip)) {
      Object.keys(src.skip).forEach((k) => { if (isSkipped(src.skip, k)) skip[k] = true; });
    } else if (Array.isArray(src.skip)) {
      src.skip.forEach((k) => { if (typeof k === 'string') skip[k] = true; });
    }
    return {
      factors: factors,
      genes: genes,
      skip: skip,
      replicates: clampInt(src.replicates, LIMITS.replicates[0], LIMITS.replicates[1], d.replicates),
      bandsPerPlate: clampInt(src.bandsPerPlate, LIMITS.bandsPerPlate[0], LIMITS.bandsPerPlate[1], d.bandsPerPlate),
      ntc: typeof src.ntc === 'boolean' ? src.ntc : d.ntc,
      plateType: PLATE_DIMS[str(src.plateType)] ? str(src.plateType) : d.plateType,
    };
  }

  /**
   * Split a factor's value text on commas / newlines, trim, drop blanks and
   * repeats (a repeated value would place the same sample twice).
   *
   * @param {string} raw
   * @returns {{ values: string[], duplicates: string[] }}
   */
  function parseValues(raw) {
    const seen = new Set();
    const values = [];
    const duplicates = [];
    String(raw == null ? '' : raw).split(/[,\n]/).forEach((v) => {
      const t = v.trim();
      if (!t) return;
      if (seen.has(t)) { if (duplicates.indexOf(t) === -1) duplicates.push(t); return; }
      seen.add(t);
      values.push(t);
    });
    return { values, duplicates };
  }

  /**
   * Factors with at least one value, as buildSamples wants them. Names are made
   * unique ("Factor", "Factor 2") because buildSamples keys sample parts by
   * factor name; two factors with one name would overwrite each other.
   */
  function activeFactors(params) {
    const used = new Set();
    return (params.factors || [])
      .map((f) => ({ name: String(f.name || '').trim() || 'Factor', values: parseValues(f.values).values }))
      .filter((f) => f.values.length)
      .map((f) => {
        let name = f.name;
        for (let n = 2; used.has(name); n++) name = f.name + ' ' + n;
        used.add(name);
        return { name: name, values: f.values };
      });
  }

  /** Genes with a name, trimmed. */
  function activeGenes(params) {
    return (params.genes || [])
      .filter((g) => String(g.name || '').trim())
      .map((g) => ({ name: String(g.name).trim(), role: g.role === 'reference' ? 'reference' : 'target' }));
  }

  /** Index of the anchor (first named reference gene) in params.genes, or -1. */
  function anchorIndex(params) {
    const list = params.genes || [];
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].role === 'reference' && String(list[i].name || '').trim()) return i;
    }
    return -1;
  }

  /** Every combination id of the current factors (skips ignored). */
  function comboIds(params) {
    return buildSamples(activeFactors(params)).map((s) => s.id);
  }

  /**
   * Drop skip entries whose combination no longer exists (a factor value was
   * renamed or removed), so stale skips cannot come back later.
   *
   * @param {Object} params
   * @returns {Object<string, true>} a new skip map
   */
  function pruneSkip(params) {
    const valid = new Set(comboIds(params));
    const out = Object.create(null);
    Object.keys(params.skip || {}).forEach((id) => { if (isSkipped(params.skip, id) && valid.has(id)) out[id] = true; });
    return out;
  }

  /**
   * Stable colour per gene. The anchor (first reference) keeps the first
   * palette colour to itself; the other genes cycle through the rest in list
   * order, so the anchor never shares a colour and no plate (≤ 6 bands) shows
   * the same colour twice.
   *
   * @param {Array<{name:string, role?:string}>} genes
   * @param {string[]} [palette]  defaults to LABTOOLS_PALETTE
   * @returns {Object<string,string>}
   */
  function geneColors(genes, palette) {
    const pal = Array.isArray(palette) && palette.length ? palette
      : (Array.isArray(root.LABTOOLS_PALETTE) && root.LABTOOLS_PALETTE.length ? root.LABTOOLS_PALETTE : FALLBACK_PALETTE);
    const anchor = genes.filter((g) => g.role === 'reference')[0] || genes[0];
    const rest = pal.length > 1 ? pal.slice(1) : pal;
    const byName = new Map();
    if (anchor) byName.set(anchor.name, pal[0]);
    let k = 0;
    genes.forEach((g) => {
      if (byName.has(g.name)) return;
      byName.set(g.name, rest[k % rest.length]);
      k++;
    });
    const map = Object.create(null);
    byName.forEach((color, name) => { map[name] = color; });
    return map;
  }

  /** Widest band count that fits the plate at this replicate count. */
  function maxBands(replicates, plateType) {
    const dims = PLATE_DIMS[plateType] || PLATE_DIMS['96'];
    return Math.max(0, Math.floor(dims.cols / (2 * Math.max(1, replicates))));
  }

  /** Samples one band can hold (2 per row; the NTC row is reserved when on). */
  function bandCapacity(ntc, plateType) {
    const dims = PLATE_DIMS[plateType] || PLATE_DIMS['96'];
    return (ntc ? dims.rows - 1 : dims.rows) * 2;
  }

  /**
   * Per-row problems for inline messages: repeated values inside a factor
   * (placed once) and gene names that repeat an earlier row or use "NTC".
   *
   * @param {Object} params
   * @returns {{ factors: Array<{index:number, duplicates:string[]}>,
   *             genes: Array<{index:number, duplicateOf:number}|{index:number, reserved:true}> }}
   */
  function rowIssues(params) {
    const factors = [];
    (params.factors || []).forEach((f, i) => {
      const d = parseValues(f && f.values).duplicates;
      if (d.length) factors.push({ index: i, duplicates: d });
    });
    const genes = [];
    const firstAt = new Map();
    (params.genes || []).forEach((g, i) => {
      const name = String((g && g.name) || '').trim();
      if (!name) return;
      if (name === 'NTC') { genes.push({ index: i, reserved: true }); return; }
      if (firstAt.has(name)) genes.push({ index: i, duplicateOf: firstAt.get(name) });
      else firstAt.set(name, i);
    });
    return { factors: factors, genes: genes };
  }

  /** "Ctrl · 6h": a sample's factor values for display (ids keep the `_` join). */
  function displayLabel(sample, factors) {
    return factors.map((f) => sample.parts[f.name]).join(' · ');
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 3. Plan
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Build the whole plan from params. Never throws: problems come back as
   * `error: { code, message }` (message is user-facing).
   *
   * @param {Object} params
   * @param {Object} [opts]
   * @param {string[]} [opts.palette]       gene colours (default LABTOOLS_PALETTE)
   * @param {function} [opts.colorForGene]  (name, role) → hex; overrides the palette
   * @returns {Object} see the file header
   */
  function plan(params, opts) {
    const o = opts || {};
    const p = normalizeParams(params);
    const dims = PLATE_DIMS[p.plateType];
    const factors = activeFactors(p);
    const allSamples = buildSamples(factors);
    allSamples.forEach((s) => { s.display = displayLabel(s, factors); });
    const samples = allSamples.filter((s) => !isSkipped(p.skip, s.id));
    const genes = activeGenes(p);
    const colors = geneColors(genes, o.palette);
    const refs = genes.filter((g) => g.role === 'reference');
    const anchor = refs.length ? refs[0].name : null;
    const capacity = bandCapacity(p.ntc, p.plateType);
    const result = {
      ok: false,
      error: null,
      params: p,
      allSamples: allSamples,
      samples: samples,
      genes: genes,
      anchor: anchor,
      colors: colors,
      packed: null,
      layout: null,
      stats: {
        combos: allSamples.length,
        samples: samples.length,
        genes: genes.length,
        plates: 0,
        wellsUsed: 0,
        wellsFree: 0,
        wellsTotal: 0,
        capacity: capacity,
        maxBands: maxBands(p.replicates, p.plateType),
      },
    };
    const fail = (code, message) => { result.error = { code: code, message: message }; return result; };

    if (!genes.length) return fail('no-genes', 'Add at least one gene.');
    const seen = new Set();
    for (const g of genes) {
      if (seen.has(g.name)) return fail('duplicate-gene', 'Gene “' + g.name + '” is listed twice. Give each gene a unique name.');
      seen.add(g.name);
    }
    if (seen.has('NTC')) return fail('reserved-gene', '“NTC” is reserved for the no-template-control wells. Rename that gene.');
    if (!anchor) {
      return fail('no-reference', 'Mark at least one gene as reference. The first reference is the anchor placed on every plate.');
    }
    if (!allSamples.length) return fail('no-samples', 'Add sample values to at least one factor.');
    const byId = new Map();
    for (const s of allSamples) {
      if (byId.has(s.id)) {
        return fail('combo-collision', '“' + s.id + '” comes from two combinations (' + byId.get(s.id).display +
          ' and ' + s.display + '). Rename a value so every combination is unique.');
      }
      byId.set(s.id, s);
    }
    if (!samples.length) return fail('all-skipped', 'Every combination is skipped. Include at least one to place it.');
    if (samples.length > capacity) {
      return fail('capacity', samples.length + ' samples don’t fit in a gene band: one band holds ' + capacity +
        ' samples (' + capacity / 2 + ' rows × 2' + (p.ntc ? ', NTC row reserved' : '') + '). ' +
        'Skip combinations' + (p.ntc ? ' or turn off the NTC row' : '') + '.');
    }
    const fit = result.stats.maxBands;
    // Replicates that still leave room for the anchor plus one more band.
    const maxRepTwoBands = Math.floor(dims.cols / 4);
    const tooFewBands = fit < 2 && genes.length > 1;
    const lessReps = 'use ' + maxRepTwoBands + ' or fewer replicates to place the other genes.';
    if (p.bandsPerPlate > fit) {
      return fail('columns', p.bandsPerPlate + ' bands × ' + p.replicates + ' replicates need ' +
        (p.bandsPerPlate * 2 * p.replicates) + ' columns; a ' + p.plateType + '-well plate has ' + dims.cols + '. ' +
        (tooFewBands
          ? 'With ' + p.replicates + ' replicates only the anchor’s band fits, so ' + lessReps
          : 'Use at most ' + fit + ' band' + (fit === 1 ? '' : 's') + ' per plate.'));
    }
    if (p.bandsPerPlate === 1 && genes.length > 1) {
      return fail('one-band', tooFewBands
        ? 'With ' + p.replicates + ' replicates only one band fits, and it holds just the anchor ' + anchor + '. ' +
          lessReps.charAt(0).toUpperCase() + lessReps.slice(1)
        : 'With 1 band per plate only the anchor ' + anchor + ' fits. Use 2 to ' + fit + ' bands.');
    }

    let packed;
    try {
      const plates = planBands(genes, p.bandsPerPlate);
      packed = packPlates({
        plates: plates,
        samples: samples.map((s) => ({ label: s.label })),
        replicates: p.replicates,
        plateType: p.plateType,
        rows: dims.rows,
        cols: dims.cols,
        ntc: p.ntc,
        referenceGenes: [anchor],          // anchor invariant
        colorForGene: typeof o.colorForGene === 'function' ? o.colorForGene : (name) => colors[name],
      });
    } catch (err) {
      return fail('pack', String(err && err.message ? err.message : err).replace(/^qpcrPackPlates: /, ''));
    }

    const wellsPerPlate = dims.rows * dims.cols;
    const used = packed.plates.reduce((n, pl) => n + Object.keys(pl.assignments).length, 0);
    result.ok = true;
    result.packed = packed;
    result.layout = toPlateLayout(packed);
    result.stats.plates = packed.plates.length;
    result.stats.wellsUsed = used;
    result.stats.wellsTotal = packed.plates.length * wellsPerPlate;
    result.stats.wellsFree = result.stats.wellsTotal - used;
    return result;
  }

  /**
   * Genes on one packed plate in band order (null for an empty band).
   *
   * @param {{assignments:Object}} plate  a packed plate (literal assignments)
   * @param {number} replicates
   * @param {number} bandsPerPlate
   * @returns {Array<string|null>}
   */
  function plateBands(plate, replicates, bandsPerPlate) {
    const out = [];
    for (let b = 0; b < bandsPerPlate; b++) {
      const a = plate.assignments['A' + (b * 2 * replicates + 1)];
      out.push(a && a.gene && a.gene !== 'NTC' ? a.gene : null);
    }
    return out;
  }

  /** Default Workbench name (dev wording). */
  function suggestLabel(result, isoDate) {
    const date = isoDate || new Date().toISOString().slice(0, 10);
    return 'qPCR Plan (' + result.samples.length + 's × ' + result.genes.length + 'g, ' +
      result.stats.plates + ' plates) ' + date;
  }

  /** Workbench item metadata (dev keys). */
  function metadata(result) {
    return {
      plateCount: result.stats.plates,
      plateFormat: result.params.plateType,
      wellCount: result.stats.wellsUsed,
    };
  }

  /**
   * Turn a `sample-list` payload into one "Sample" factor (dev behaviour: the
   * factor list is replaced; genes and options are kept).
   *
   * @param {*} data  sample-list payload
   * @returns {{ name: string, values: string } | null}  null when it has no names
   */
  function factorFromSampleList(data) {
    const names = ((data && Array.isArray(data.samples)) ? data.samples : [])
      .map((s) => String((s && s.name) || '').trim())
      .filter(Boolean)
      .map((n) => n.replace(/,/g, ' '));
    if (!names.length) return null;
    return { name: 'Sample', values: names.join(', ') };
  }

  /** True when params plan exactly the default state (nothing to lose). */
  function isDefault(params) {
    const strip = (p) => {
      const n = normalizeParams(p);
      return JSON.stringify({
        f: n.factors.map((f) => [f.name, f.values]),
        g: n.genes.map((g) => [g.name, g.role]),
        s: Object.keys(n.skip).sort(),
        r: n.replicates, b: n.bandsPerPlate, n: n.ntc, t: n.plateType,
      });
    };
    return strip(params) === strip(defaultParams());
  }

  root.qppCore = Object.freeze({
    PLATE_DIMS, ROLES, NTC_COLOR, LIMITS,
    // ported (dev names: qpcrBuildSamples, qpcrPackPlates, qpcrToPlateLayout, planBands)
    buildSamples, packPlates, toPlateLayout, planBands,
    // params
    defaultParams, normalizeParams, parseValues, activeFactors, activeGenes, anchorIndex,
    comboIds, pruneSkip, geneColors, maxBands, bandCapacity, isDefault, factorFromSampleList,
    isSkipped, rowIssues, displayLabel,
    // plan
    plan, plateBands, suggestLabel, metadata,
  });
})(typeof window !== 'undefined' ? window : globalThis);

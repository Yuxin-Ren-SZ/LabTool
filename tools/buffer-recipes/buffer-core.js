/**
 * Buffer Recipes — pure logic (no DOM): search, reagent options, amounts, steps
 * and custom-recipe clean-up. Needs buffer-data.js and the shared dilution core
 * (labtools-dilution.js), which owns all unit and molar ↔ mass conversion (D-26).
 *
 * Reagent choice ids: a form id ('7h2o'), 's:<value>:<unit>' (listed stock),
 * 'custom' (own stock: { form: 'custom', value, unit }), and for a base recipe
 * 's:10:x', 'ready' or 'scratch'. An ingredient with several forms has no
 * default: it is `pending` until the user picks what is on the shelf.
 */
'use strict';

var BR_MIN_MASS_G = 0.01;     // below this, weighing is unreliable on a 0.1 mg–1 mg balance
var BR_MIN_VOLUME_UL = 1;
var BR_CUSTOM_STRENGTHS = [1, 2, 5, 10];
var BR_UNITS = ['M', 'mM', 'uM', 'nM', 'pct_wv', 'g/L', 'mg/mL', 'ug/mL', 'ng/mL', 'pct_vv', 'x', 'U/mL'];

// ── Search ───────────────────────────────────────────────────────────────────
/** Lower case, plain digits, no accents or punctuation: 'Na₂HPO₄' → 'na2hpo4'. */
function brNormalize(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/[×]/g, 'x').replace(/β/g, 'beta ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9.%]+/g, ' ').trim();
}

function brCompName(comp, recipes) {
  if (comp.base) { var b = brFind(recipes || BR_RECIPES, comp.base); return b ? b.name : comp.base; }
  return comp.chem ? BR_CHEMICALS[comp.chem].name : comp.name;
}

function brFind(recipes, id) {
  for (var i = 0; i < recipes.length; i++) if (recipes[i].id === id) return recipes[i];
  return null;
}

function brCategoryName(id) {
  var c = BR_CATEGORIES.filter(function (x) { return x.id === id; })[0];
  return c ? c.name : '';
}

/** Score of one query word in one recipe; 0 = no match. Names match anywhere, ingredients from the start of a word. */
function brScoreWord(word, idx) {
  if (idx.name.indexOf(word) === 0 || idx.nameTight.indexOf(word) === 0) return 100;
  if ((' ' + idx.name).indexOf(' ' + word) >= 0) return 80;
  if (idx.aka.some(function (a) { return a.indexOf(word) === 0 || a.replace(/ /g, '').indexOf(word) === 0; })) return 70;
  if (word.length > 2 && idx.nameTight.indexOf(word) >= 0) return 60;       // 'pbs' in DPBS, but not 'lb' in 'neutral buffered'
  if (idx.aka.some(function (a) { return word.length > 2 ? a.indexOf(word) >= 0 : (' ' + a).indexOf(' ' + word) >= 0; })) return 50;
  if (idx.tags.some(function (t) { return (' ' + t).indexOf(' ' + word) >= 0 || t.replace(/ /g, '').indexOf(word) === 0; })) return 40;
  if ((' ' + idx.cat).indexOf(' ' + word) >= 0) return 30;
  if ((' ' + idx.parts).indexOf(' ' + word) >= 0) return 20;
  return 0;
}

function brIndex(recipe, recipes) {
  var name = brNormalize(recipe.name);
  return {
    name: name, nameTight: name.replace(/ /g, ''),
    aka: (recipe.aka || []).map(brNormalize), tags: (recipe.tags || []).map(brNormalize), cat: brNormalize(brCategoryName(recipe.cat)),
    parts: brNormalize(recipe.comps.map(function (c) { return brCompName(c, recipes) + ' ' + (c.chem ? BR_CHEMICALS[c.chem].search || '' : ''); }).join(' ')),
  };
}

/**
 * Recipes matching every word of a partial query, best first. An empty query
 * keeps the given order.
 * @param {Array} recipes
 * @param {string} query
 * @param {string} [category]  category id; '' = all
 */
function brSearch(recipes, query, category) {
  var pool = recipes.filter(function (r) { return !category || r.cat === category || (category === 'mine' && r.custom); });
  var full = brNormalize(query);
  if (!full) return pool;
  var words = full.split(' ');
  var tight = full.replace(/ /g, '');
  return pool.map(function (r, i) {
    var idx = brIndex(r, recipes);
    var total = 0;
    var every = words.every(function (w) { var s = brScoreWord(w, idx); total += s; return s > 0; });
    var score = every ? total / words.length : 0;
    // 'pbs t', 'tbs-t' and 'tris glycine' also match written together
    if (idx.nameTight === tight || idx.aka.some(function (a) { return a.replace(/ /g, '') === tight; })) score = 200;
    else if (idx.nameTight.indexOf(tight) === 0) score = Math.max(score, 100);
    return { r: r, i: i, s: score };
  }).filter(function (x) { return x.s > 0; })
    .sort(function (a, b) { return b.s - a.s || a.i - b.i; })
    .map(function (x) { return x.r; });
}

// ── Recipe → resolved ingredients ────────────────────────────────────────────
function brVariant(recipe, id) {
  var list = recipe.variants || [];
  var pick = function (v) { return list.filter(function (x) { return x.id === v; })[0]; };
  return pick(id) || pick(recipe.defaultVariant) || list[0] || null;
}

function brStrengths(recipe, variantId) {
  var v = brVariant(recipe, variantId);
  return (v && v.strengths) || recipe.strengths || [1];
}

/** The target pH to show: '7.4', 'Do not adjust', or '' when the recipe has none. */
function brPhTarget(recipe, variantId) {
  var v = brVariant(recipe, variantId);
  var ph = (v && v.ph) || recipe.ph;
  return !ph ? '' : ph.none ? 'Do not adjust' : ph.v;
}

/** The ingredients of one variant, each with a stable key; amounts of 0 drop out. */
function brComponents(recipe, variantId) {
  var v = brVariant(recipe, variantId);
  return recipe.comps.map(function (c, i) {
    var key = c.base ? 'base:' + c.base : c.chem || 'c' + i;
    var amount = v && v.amounts && c.chem && v.amounts[c.chem] !== undefined ? v.amounts[c.chem] : c.amount;
    return Object.assign({}, c, { key: key, amount: amount });
  }).filter(function (c) { return c.amount > 0; });
}

function brFormatNumber(n) { return String(Number(Number(n).toPrecision(4))); }
function brFormatAmount(value, unit) {
  var label = labtoolsDilUnit(unit).label;
  var v = value, u = unit;
  if (unit === 'mM' && value >= 1000) { v = value / 1000; label = 'M'; }
  if (u === 'x') return brFormatNumber(v) + '×';
  return brFormatNumber(v) + (label.charAt(0) === '%' ? '' : ' ') + label;
}

/** A definition with forms, for built-in and free-text ingredients alike. */
function brChemical(comp) {
  if (comp.chem) return BR_CHEMICALS[comp.chem];
  var fam = labtoolsDilUnit(comp.unit).family;
  var forms = [];
  if (fam === 'vv') forms = [{ id: 'neat', label: 'Neat liquid', stock: [100, 'pct_vv'] }];
  else if (fam === 'mass' || (fam === 'molar' && comp.mw > 0)) forms = [{ id: 'solid', label: 'Solid', mw: comp.mw || undefined }];
  return { name: comp.name, forms: forms, stocks: [] };
}

function brStockVolumeFactor(target, unit, stockValue, stockUnit, mw) {
  var c = labtoolsDilConvert(stockValue, stockUnit, unit, { mw: mw });
  return c.ok ? { ok: true, factor: target / c.value } : { ok: false, error: c.error };
}

/**
 * What the user can have on the shelf for one ingredient.
 * @returns {Array<{id: string, label: string, group: 'reagent'|'stock'|'swap'}>}
 */
function brOptions(comp, strength) {
  if (comp.base) {
    var baseName = brFind(BR_RECIPES, comp.base).name;
    return [
      { id: 's:10:x', label: '10× ' + baseName + ' stock', group: 'reagent' },
      { id: 'ready', label: '1× ' + baseName + ', ready to use', group: 'reagent' },
      { id: 'scratch', label: 'Make it from the salts', group: 'reagent' },
    ].filter(function (o) { return o.id !== 'ready' || comp.amount * strength === 1; });
  }
  var chem = brChemical(comp);
  var out = [];
  chem.forms.forEach(function (f) {
    if (comp.only && comp.only.indexOf(f.id) < 0) return;
    out.push({ id: f.id, label: f.label, group: f.swap ? 'swap' : 'reagent' });
  });
  if (comp.only) return out;
  chem.stocks.forEach(function (s) {
    var r = brStockVolumeFactor(comp.amount * strength, comp.unit, s[0], s[1], chem.forms[0] && chem.forms[0].mw);
    if (r.ok && r.factor < 1) out.push({ id: 's:' + s[0] + ':' + s[1], label: brFormatAmount(s[0], s[1]) + ' stock', group: 'stock' });
  });
  out.push({ id: 'custom', label: 'Another stock…', group: 'stock' });
  return out;
}

/** Several real reagents (hydrates, acid/salt, base recipe options) → the user must say which one. */
function brNeedsChoice(comp, strength) {
  var n = brOptions(comp, strength).filter(function (o) { return o.group === 'reagent'; }).length;
  return n !== 1;
}

/** The choice in force: picked here → remembered shelf → the only form → pending (null). */
function brChoice(comp, strength, choices, shelf) {
  var ids = brOptions(comp, strength).map(function (o) { return o.id; });
  var own = choices && choices[comp.pathKey || comp.key];
  if (own && ids.indexOf(own.form) >= 0) return { form: own.form, value: own.value, unit: own.unit, from: 'user' };
  if (!brNeedsChoice(comp, strength)) return { form: ids[0], from: 'only' };
  var kept = shelf && shelf[comp.key];
  if (kept && ids.indexOf(kept) >= 0) return { form: kept, from: 'shelf' };
  return null;
}

/**
 * Work out one batch.
 * @param {object} recipe
 * @param {{variant?: string, strength?: number, volumeML: number, choices?: object, shelf?: object}} o
 * @returns {{ok: boolean, pending: string[], errors: string[], rows: Array, solvent: string, steps: string[], usedUL: number}}
 */
function brCompute(recipe, o) {
  var strengths = brStrengths(recipe, o.variant);
  var strength = strengths.indexOf(o.strength) >= 0 ? o.strength : strengths[0];
  var volUL = o.volumeML * 1000;
  var volOk = typeof o.volumeML === 'number' && Number.isFinite(o.volumeML) && o.volumeML > 0;
  var out = { ok: false, pending: [], errors: [], rows: [], solvent: recipe.solvent || 'water', steps: [], usedUL: 0, strength: strength };
  if (!volOk) out.errors.push('Enter a volume above 0.');

  var variant = brVariant(recipe, o.variant);
  var phValue = ((variant && variant.ph) || recipe.ph || {}).v || '';

  function add(comp, factor, prefix) {
    comp.pathKey = prefix + comp.key;
    var target = comp.amount * factor;
    var chem = comp.base ? null : brChemical(comp);
    var options = brOptions(comp, factor);
    if (comp.buffer && comp.chem && phValue) {
      options.forEach(function (x) { if (x.id.indexOf('s:') === 0) x.label += ', pH ' + phValue; });
    }
    var choice = brChoice(comp, factor, o.choices, o.shelf);
    var row = {
      key: comp.pathKey, shelfKey: comp.key, name: brCompName(comp), target: target, unit: comp.unit, final: brFormatAmount(target, comp.unit),
      options: options, choice: choice, needsChoice: brNeedsChoice(comp, factor), nested: !!prefix, late: !!comp.late, buffer: !!comp.buffer,
      kind: 'pending', grams: null, uL: null, formLabel: '', notes: [], warnings: [], error: '',
    };
    out.rows.push(row);
    if (!choice) { out.pending.push(row.name); return; }
    var opt = options.filter(function (x) { return x.id === choice.form; })[0];
    row.formLabel = opt.label;
    if (choice.form === 'scratch') {
      row.kind = 'group';
      brComponents(brFind(BR_RECIPES, comp.base)).forEach(function (c) {
        c.buffer = comp.buffer && c.buffer;
        c.late = false;
        add(c, target, comp.pathKey + '/');
      });
      return;
    }
    if (choice.form === 'ready') { row.kind = 'solvent'; out.solvent = '1× ' + row.name; return; }

    var form = chem ? chem.forms.filter(function (f) { return f.id === choice.form; })[0] : null;
    var stock = null;
    if (form && form.stock) stock = form.stock;
    else if (choice.form === 'custom') {
      stock = [Number(choice.value), choice.unit || comp.unit];
      if (!(stock[0] > 0) || !Number.isFinite(stock[0])) { row.error = 'Enter the stock concentration.'; out.pending.push(row.name); return; }
      row.formLabel = brFormatAmount(stock[0], stock[1]) + ' stock';
    } else if (choice.form.indexOf('s:') === 0) stock = [Number(choice.form.split(':')[1]), choice.form.split(':').slice(2).join(':')];
    if (form) {
      row.titrate = form.titrate || '';
      if (form.swap) row.warnings.push(form.swap);
      if (form.note) row.notes.push(form.note);
    }
    var refMw = chem && chem.forms[0] ? chem.forms[0].mw : undefined;

    if (stock) {
      row.kind = 'volume';
      row.fromStock = !form;
      var r = brStockVolumeFactor(target, comp.unit, stock[0], stock[1], refMw || comp.mw);
      if (!r.ok) row.error = r.error;
      else if (r.factor > 1 + 1e-9) row.error = 'This stock is weaker than the final concentration (' + row.final + ').';
      else if (volOk) {
        row.uL = r.factor * volUL;
        out.usedUL += row.uL;
        if (row.uL < BR_MIN_VOLUME_UL) row.warnings.push('Too little to pipette accurately. Use a weaker stock or make a larger batch.');
      }
    } else {
      row.kind = 'mass';
      var g = labtoolsDilConvert(target, comp.unit, 'g/L', { mw: form.mw });
      if (!g.ok) row.error = g.error;
      else if (volOk) {
        var perL = g.value;
        // % w/v and g/L name the reference form; keep the moles when the bottle holds another hydrate.
        if (labtoolsDilUnit(comp.unit).family === 'mass' && form.mw && refMw) perL = perL * form.mw / refMw;
        row.grams = perL * o.volumeML / 1000;
        if (row.grams < BR_MIN_MASS_G) row.warnings.push('Too little to weigh accurately. Use a stock solution or make a larger batch.');
      }
    }
    if (row.error) out.errors.push(row.name + ': ' + row.error);
  }

  brComponents(recipe, o.variant).forEach(function (c) { add(c, strength, ''); });
  if (volOk && out.usedUL > volUL * (1 + 1e-9)) {
    out.errors.push('The liquids add up to ' + labtoolsDilFormatVolume(out.usedUL, 3) + ', more than the batch volume. Use solids or stronger stocks.');
  }
  out.ok = !out.pending.length && !out.errors.length;
  if (out.ok) out.steps = brSteps(recipe, o, out, volUL);
  return out;
}

/** '8.01 g', '245 mg': two decimals in grams, three figures in mg and µg. */
function brFormatMass(g) {
  if (typeof g !== 'number' || !Number.isFinite(g)) return '—';
  if (Number(g.toPrecision(3)) >= 1000) return String(Number((g / 1000).toPrecision(4))) + ' kg';
  if (Number(g.toPrecision(3)) >= 100) return String(Number(g.toFixed(1))) + ' g';
  if (Number(g.toPrecision(3)) >= 1) return String(Number(g.toFixed(2))) + ' g';
  if (Number(g.toPrecision(3)) >= 1e-3) return String(Number((g * 1e3).toPrecision(3))) + ' mg';
  return String(Number((g * 1e6).toPrecision(3))) + ' µg';
}

function brRowAmount(row) {
  if (row.kind === 'mass') return brFormatMass(row.grams);
  if (row.kind === 'volume') return row.uL === null ? '—' : labtoolsDilFormatVolume(row.uL, 3);
  if (row.kind === 'solvent') return 'to volume';
  return row.kind === 'group' ? '' : '—';
}

function brList(items) {
  return items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

function brSteps(recipe, o, res, volUL) {
  var fv = function (uL) { return labtoolsDilFormatVolume(uL, 3); };
  var v = brVariant(recipe, o.variant);
  var ph = (v && v.ph) || recipe.ph;
  var after = (v && v.after) || recipe.after || [];
  if (recipe.textSteps) return recipe.textSteps.slice();
  var active = res.rows.filter(function (r) { return r.kind === 'mass' || r.kind === 'volume'; });
  var late = active.filter(function (r) { return r.late; });
  var lateUL = late.reduce(function (s, r) { return s + (r.uL || 0); }, 0) + (recipe.lateFrac || 0) * volUL;
  var steps = [];

  var mainUL = active.reduce(function (s, r) { return s + (r.late ? 0 : r.uL || 0); }, 0);
  var room = volUL - lateUL - mainUL;
  var start = Math.min((recipe.first || 0.8) * volUL, room * 0.9);
  if (start > 0) steps.push('Start with about ' + fv(Number(start.toPrecision(2))) + ' of ' + res.solvent + '.');
  var pfaLiquid = recipe.mixStock && active.some(function (r) { return r.shelfKey === 'pfa' && r.kind === 'volume'; });
  steps.push(pfaLiquid ? recipe.mixStock : recipe.mix || (active.length - late.length > 1 ? 'Add the ingredients one at a time and stir until dissolved.' : 'Add the ingredient and stir until dissolved.'));

  if (ph) {
    if (ph.none) steps.push(ph.none);
    else {
      var setters = res.rows.filter(function (r) { return r.buffer && r.kind !== 'group'; });
      var stocked = setters.length && setters.every(function (r) { return r.fromStock || r.kind === 'solvent'; });
      var titrant = setters.map(function (r) { return r.titrate; }).filter(Boolean)[0] || ph.with;
      if (ph.with === 'NaOH or HCl') titrant = ph.with;
      if (ph.check) steps.push('Check that the pH is ' + ph.v + '. Adjust with HCl or NaOH if it is not.');
      else if (stocked) steps.push('Check that the pH is ' + ph.v + '. The stock should already be at this pH; adjust it if not.');
      else steps.push('Adjust to pH ' + ph.v + ' with ' + titrant + '.');
    }
  }
  steps.push('Bring to ' + fv(volUL - lateUL) + ' with ' + res.solvent + '.');
  if (late.length) {
    var what = brList(late.map(function (r) { return brRowAmount(r) + ' ' + r.name + (r.kind === 'volume' && r.fromStock ? ' (' + r.formLabel + ')' : ''); }));
    steps.push((recipe.lateStep || 'Add {late}.').replace('{late}', what).replace('{latevol}', fv(lateUL)));
  }
  return steps.concat(after);
}

/** Notes that depend on what is in the batch. */
function brNotes(recipe, res) {
  var notes = (recipe.notes || []).slice();
  if (res.rows.some(function (r) { return r.shelfKey === 'tris' && r.buffer; })) {
    notes.push('Tris pH falls by about 0.03 for each °C of warming. Set the pH at the temperature you will use.');
  }
  return notes;
}

// ── Plain text ───────────────────────────────────────────────────────────────
function brTitle(recipe, o, res) {
  var v = brVariant(recipe, o.variant);
  var showStrength = brStrengths(recipe, o.variant).length > 1;
  return (showStrength ? brFormatNumber(res.strength) + '× ' : '') + recipe.name + (v ? ' (' + v.label + ')' : '');
}

function brText(recipe, o, res) {
  var lines = [brTitle(recipe, o, res) + ', ' + labtoolsDilFormatVolume(o.volumeML * 1000, 3), ''];
  res.rows.forEach(function (r) {
    if (r.kind === 'group') return;
    lines.push([r.name + (r.formLabel ? ' (' + r.formLabel + ')' : ''), r.final, brRowAmount(r)].join('\t'));
  });
  lines.push('');
  res.steps.forEach(function (s, i) { lines.push((i + 1) + '. ' + s); });
  if (recipe.store) lines.push('Storage: ' + recipe.store);
  if (recipe.src && recipe.src[1]) lines.push('Source: ' + recipe.src[0] + ', ' + recipe.src[1]);
  else if (recipe.src && recipe.src[0]) lines.push('Source: ' + recipe.src[0]);
  return lines.join('\n');
}

// ── Custom recipes ───────────────────────────────────────────────────────────
/** Known chemical for typed text ('na2hpo4', 'NaCl', 'Tris'), or ''. */
function brMatchChemical(name) {
  var n = brNormalize(name).replace(/ /g, '');
  if (!n) return '';
  return Object.keys(BR_CHEMICALS).filter(function (id) { return brNormalize(BR_CHEMICALS[id].name).replace(/ /g, '') === n; })[0] || '';
}

function brMatchBase(name) {
  var n = brNormalize(name).replace(/ /g, '');
  return n === 'pbs' || n === 'tbs' ? n : '';
}

function brSafeUrl(url) {
  var u = String(url || '').trim();
  return /^https?:\/\/[^\s]+$/i.test(u) ? u : '';
}

/** Validate one custom recipe (from the editor or storage). @returns {{ok, recipe, errors}} */
function brCleanCustom(raw) {
  var errors = [];
  var str = function (x, max) { return typeof x === 'string' ? x.trim().slice(0, max) : ''; };
  var list = function (x) { return Array.isArray(x) ? x : []; };
  if (!raw || typeof raw !== 'object') return { ok: false, recipe: null, errors: ['Not a recipe.'] };
  var name = str(raw.name, 80);
  if (!name) errors.push('Enter a recipe name.');
  var seen = {};
  var comps = [];
  list(raw.comps).forEach(function (c, i) {
    if (!c || typeof c !== 'object') return;
    var label = str(c.name, 80);
    var base = c.base === 'pbs' || c.base === 'tbs' ? c.base : '';
    var chem = !base && typeof c.chem === 'string' && Object.prototype.hasOwnProperty.call(BR_CHEMICALS, c.chem) ? c.chem : '';
    if (!base && !chem && !label) { errors.push('Ingredient ' + (i + 1) + ': enter a name.'); return; }
    var shown = base ? base.toUpperCase() : chem ? BR_CHEMICALS[chem].name : label;
    var amount = Number(c.amount);
    if (!(amount > 0) || !Number.isFinite(amount)) { errors.push(shown + ': enter an amount above 0.'); return; }
    if (BR_UNITS.indexOf(c.unit) < 0) { errors.push(shown + ': choose a unit.'); return; }
    if ((base && c.unit !== 'x')) { errors.push(shown + ': use × as the unit, for example 1×.'); return; }
    if (seen[base || chem]) { errors.push(shown + ' is listed twice.'); return; }
    if (base || chem) seen[base || chem] = true;
    var item = { amount: amount, unit: c.unit };
    if (base) item.base = base;
    else if (chem) {
      item.chem = chem;
      if (Array.isArray(c.only)) {
        var ids = BR_CHEMICALS[chem].forms.map(function (f) { return f.id; });
        var only = c.only.filter(function (x) { return ids.indexOf(x) >= 0; });
        if (only.length) item.only = only;
      }
    } else {
      item.name = label;
      if (Number(c.mw) > 0 && Number.isFinite(Number(c.mw))) item.mw = Number(c.mw);
    }
    comps.push(item);
  });
  if (!comps.length && !errors.length) errors.push('Add at least one ingredient.');
  var strengths = list(raw.strengths).map(Number).filter(function (n) { return n > 0 && Number.isFinite(n); });
  var volume = Number(raw.volume);
  var src = list(raw.src);
  var recipe = {
    id: str(raw.id, 60), name: name, custom: true, cat: 'mine', aka: [],
    tags: list(raw.tags).map(function (t) { return str(t, 30); }).filter(Boolean).slice(0, 12),
    use: str(raw.use, 200), strengths: strengths.length ? strengths : BR_CUSTOM_STRENGTHS.slice(),
    volume: volume > 0 && Number.isFinite(volume) ? volume : 1000, solvent: str(raw.solvent, 60) || 'water',
    comps: comps, textSteps: list(raw.textSteps).map(function (t) { return str(t, 500); }).filter(Boolean),
    src: [str(src[0], 200), brSafeUrl(src[1])], store: str(raw.store, 200),
  };
  if (!recipe.textSteps.length) delete recipe.textSteps;
  return { ok: !errors.length, recipe: recipe, errors: errors };
}

function brCleanCustomList(raw) {
  var ids = {};
  return (Array.isArray(raw) ? raw : []).map(function (r) { return brCleanCustom(r); }).filter(function (x) {
    if (!x.ok || !/^my-/.test(x.recipe.id) || ids[x.recipe.id]) return false;
    ids[x.recipe.id] = true;
    return true;
  }).map(function (x) { return x.recipe; });
}

/** Editable copy of a recipe at 1×, in the chosen variant. Steps stay automatic unless the original has its own. */
function brDuplicate(recipe, variantId) {
  var v = brVariant(recipe, variantId);
  var ph = (v && v.ph) || recipe.ph;
  var steps = recipe.textSteps ? recipe.textSteps.slice() : [recipe.mix || 'Dissolve the ingredients in about 80% of the final volume.']
    .concat(ph ? [ph.none || (ph.check ? 'Check that the pH is ' + ph.v + '.' : 'Adjust to pH ' + ph.v + '.')] : [])
    .concat(['Bring to the final volume.'], (v && v.after) || recipe.after || []);
  return {
    id: '', name: recipe.name + (v ? ' ' + v.label : '') + ' (copy)', tags: (recipe.tags || []).slice(), use: recipe.use || '',
    strengths: brStrengths(recipe, variantId).slice(), volume: recipe.volume || 1000, solvent: recipe.solvent || 'water',
    comps: brComponents(recipe, variantId).map(function (c) {
      return { chem: c.chem, base: c.base, name: brCompName(c), amount: c.amount, unit: c.unit, mw: c.mw, only: c.only };
    }),
    textSteps: steps, src: recipe.custom ? recipe.src.slice() : ['Based on ' + recipe.src[0], recipe.src[1]], store: recipe.store || '',
  };
}

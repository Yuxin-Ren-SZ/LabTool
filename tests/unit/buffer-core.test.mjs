/**
 * Unit tests for tools/buffer-recipes: buffer-data.js + buffer-core.js (D-30).
 * Run: node --test tests/unit/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The three files share globals, so they load into one context (as on the page).
const c = vm.createContext({ console });
for (const f of ['assets/js/labtools-dilution.js', 'tools/buffer-recipes/buffer-data.js', 'tools/buffer-recipes/buffer-core.js']) {
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), c, { filename: f });
}
const { BR_RECIPES: RECIPES, BR_CHEMICALS: CHEMS, BR_CATEGORIES: CATS } = c;
const plain = (v) => JSON.parse(JSON.stringify(v));
const get = (id) => c.brFind(RECIPES, id);
const names = (q, cat) => plain(c.brSearch(RECIPES, q, cat).map((r) => r.id));
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= Math.abs(b) * tol, `${a} ≈ ${b}`);

/** Compute with the first real reagent for everything not chosen. */
function make(id, choices = {}, opts = {}) {
  const r = typeof id === 'string' ? get(id) : id;
  const ch = Object.fromEntries(Object.entries(choices).map(([k, v]) => [k, typeof v === 'string' ? { form: v } : v]));
  let res;
  for (let i = 0; i < 3; i++) {
    res = c.brCompute(r, { variant: '', volumeML: 1000, shelf: {}, ...opts, choices: ch });
    for (const row of res.rows) if (!row.choice) ch[row.key] = { form: row.options[0].id };
  }
  return res;
}
const row = (res, key) => res.rows.find((r) => r.key === key);

test('every recipe is complete: category, tags, source link, known chemicals and units', () => {
  const ids = new Set();
  for (const r of RECIPES) {
    assert.ok(!ids.has(r.id), `duplicate ${r.id}`);
    ids.add(r.id);
    assert.ok(CATS.some((x) => x.id === r.cat), `${r.id} category`);
    assert.ok(r.tags.length >= 1 && r.use, `${r.id} tags/use`);
    assert.ok(r.src[0] && /^https:\/\//.test(r.src[1]), `${r.id} needs a source link`);
    for (const comp of r.comps) {
      assert.ok(comp.base ? get(comp.base) : CHEMS[comp.chem], `${r.id}: ${comp.chem || comp.base}`);
      assert.ok(c.labtoolsDilUnit(comp.unit), `${r.id}: unit ${comp.unit}`);
      for (const f of comp.only || []) assert.ok(CHEMS[comp.chem].forms.some((x) => x.id === f), `${r.id}: form ${f}`);
    }
    for (const v of r.variants || []) for (const k of Object.keys(v.amounts || {})) assert.ok(r.comps.some((x) => x.chem === k), `${r.id}/${v.id}: ${k}`);
  }
});

test('every version, strength and reagent of every recipe computes without an error in the usual form', () => {
  for (const r of RECIPES) {
    for (const v of r.variants || [{ id: '' }]) {
      for (const s of c.brStrengths(r, v.id)) {
        const res = make(r, {}, { variant: v.id, strength: s });
        assert.deepEqual(plain(res.errors), [], `${r.id} ${v.id} ${s}×`);
        assert.ok(res.ok && res.steps.length, `${r.id} ${v.id} ${s}×`);
        for (const x of res.rows) {
          for (const o of x.options.filter((y) => y.group !== 'stock')) {
            const alt = make(r, { [x.key]: o.id }, { variant: v.id, strength: s });
            assert.ok(alt.ok, `${r.id} ${v.id} ${s}× ${x.key}=${o.id}: ${alt.errors}`);
          }
        }
        assert.ok(!res.steps.some((t) => /[{}]|undefined|NaN|—/.test(t)), `${r.id}: ${res.steps}`);
      }
    }
  }
});

test('amounts match the published gram amounts', () => {
  const g = (id, key, form, opts) => row(make(id, form ? { [key]: form } : {}, opts), key).grams;
  near(g('pbs', 'nacl'), 8.0);
  near(g('pbs', 'na2hpo4'), 1.44, 0.02);
  near(g('edta', 'edta'), 186.1, 0.001);
  near(g('tae', 'tris', '', { strength: 50 }), 242, 0.002);
  near(row(make('tae', {}, { strength: 50 }), 'acetic').uL, 57100, 0.002);
  near(g('ssc', 'citrate'), 88.2, 0.001);
  near(g('naoac', 'naoac', '3h2o'), 408.3, 0.001);
  near(g('citrate', 'citrate'), 2.94, 0.001);
  near(g('coating', 'na2co3'), 1.59, 0.001);
  near(g('m9', 'na2hpo4', '7h2o'), 64, 0.002);
  near(g('tgs', 'glycine'), 144, 0.002);
  near(g('p3', 'koac'), 294.5, 0.001);
  near(g('nbf', 'nah2po4', 'h2o'), 4, 0.002);
});

test('hydrates keep the moles; swaps warn; % w/v converts through the reference form', () => {
  const a = row(make('pbs', { na2hpo4: 'anh' }), 'na2hpo4').grams;
  const h = row(make('pbs', { na2hpo4: '12h2o' }), 'na2hpo4').grams;
  near(h / a, 358.14 / 141.96, 1e-9);
  assert.equal(row(make('pbs', { na2hpo4: '12h2o' }), 'na2hpo4').warnings.length, 0);
  assert.match(row(make('pbs', { na2hpo4: 'k' }), 'na2hpo4').warnings[0], /Potassium salt in place of sodium/);
  near(row(make('ypd', { glucose: 'h2o' }), 'glucose').grams, 20 * 198.17 / 180.16, 1e-9);
});

test('nothing is final until every reagent with several forms is chosen', () => {
  const o = { variant: '', volumeML: 1000, choices: {}, shelf: {} };
  let res = c.brCompute(get('pbs'), o);
  assert.equal(res.ok, false);
  assert.deepEqual(plain(res.pending), ['Na₂HPO₄', 'KH₂PO₄'].filter((n) => res.pending.includes(n)));
  assert.ok(res.pending.includes('Na₂HPO₄') && !res.pending.includes('NaCl'));
  assert.equal(res.steps.length, 0);
  res = c.brCompute(get('pbs'), { ...o, shelf: { na2hpo4: '7h2o' } });
  assert.equal(row(res, 'na2hpo4').choice.from, 'shelf');
  assert.ok(res.ok);
  res = c.brCompute(get('pbs'), { ...o, shelf: { na2hpo4: 'gone' }, choices: { na2hpo4: { form: 'nope' } } });
  assert.ok(res.pending.includes('Na₂HPO₄'), 'unknown ids are ignored');
});

test('stocks: volume, own stock, too weak, too much liquid', () => {
  near(row(make('te', { tris: 's:1:M' }), 'tris').uL, 10000, 1e-9);
  near(row(make('te', { tris: { form: 'custom', value: '2', unit: 'M' } }), 'tris').uL, 5000, 1e-9);
  assert.ok(make('te', { tris: { form: 'custom', value: '', unit: 'M' } }).pending.includes('Tris'));
  assert.match(make('te', { tris: { form: 'custom', value: '5', unit: 'mM' } }).errors[0], /weaker than the final/);
  assert.ok(!plain(c.brOptions({ chem: 'nacl', amount: 5, unit: 'M' }, 1)).some((o) => o.id === 's:5:M'), 'a stock at the final strength is no option');
  assert.match(make('ripa', { nacl: { form: 'custom', value: '160', unit: 'mM' }, tris: { form: 'custom', value: '60', unit: 'mM' } }).errors[0], /more than the batch volume/);
  assert.match(row(make('hypotonic', { dtt: 's:1:M' }, { volumeML: 1 }), 'dtt').warnings[0], /Too little to pipette/);
  assert.match(row(make('laemmli', {}, { volumeML: 10 }), 'bpb').warnings[0], /Too little to weigh/);
});

test('base recipes: 10× stock, ready 1×, or from the salts', () => {
  near(row(make('pbst', { 'base:pbs': 's:10:x' }), 'base:pbs').uL, 100000, 1e-9);
  const ready = make('pbst', { 'base:pbs': 'ready' });
  assert.equal(ready.solvent, '1× PBS');
  assert.ok(ready.steps.some((s) => /^Bring to 999 mL with 1× PBS/.test(s)), ready.steps.join('|'));
  near(row(make('pbst', { 'base:pbs': 'scratch' }), 'base:pbs/nacl').grams, 8.006, 0.001);
});

test('pH steps follow the reagent', () => {
  const ph = (id, choices, opts) => make(id, choices, opts).steps.find((s) => /pH/.test(s));
  assert.equal(ph('tris', { tris: 'base' }), 'Adjust to pH 8.0 with HCl.');
  assert.equal(ph('tris', { tris: 'hcl' }), 'Adjust to pH 8.0 with NaOH.');
  assert.match(ph('te', { tris: 's:1:M' }), /^Check that the pH is 8\.0/);
  assert.equal(ph('citrate', { citrate: 'acid' }), 'Adjust to pH 6.0 with NaOH.');
  assert.match(ph('tae', {}), /^Do not adjust/);
  assert.equal(ph('p3', {}), 'Adjust to pH 5.5 with glacial acetic acid.');
  near(row(make('tris', {}, { variant: '8.8' }), 'tris').grams, 181.7, 0.001);
});

test('search: partial names, subscripts, ingredients, tags and categories', () => {
  assert.equal(names('pbst')[0], 'pbst');
  assert.equal(names('pbs-t')[0], 'pbst');
  assert.equal(names('pbs')[0], 'pbs');
  assert.equal(names('tris gly')[0], 'tgs');
  assert.equal(names('laem')[0], 'laemmli');
  assert.deepEqual(names('red blood'), ['ack']);
  assert.ok(names('na2hpo4').includes('pbs') && names('Na₂HPO₄').includes('pbs'));
  assert.ok(names('miniprep').length === 3);
  assert.equal(names('lb')[0], 'lb');
  assert.ok(!names('lb').includes('nbf'), 'two letters do not match inside a word');
  assert.deepEqual(names('zzz'), []);
  assert.equal(names('').length, RECIPES.length);
  assert.ok(names('', 'media').every((id) => get(id).cat === 'media'));
  for (const r of RECIPES) {
    assert.ok(names(r.name).slice(0, 3).includes(r.id), `${r.name} finds itself`);
    for (const t of r.tags) assert.ok(names(t).includes(r.id), `${t} → ${r.id}`);
  }
});

test('mass and volume text', () => {
  assert.equal(c.brFormatMass(8.0063), '8.01 g');
  assert.equal(c.brFormatMass(0.2449), '245 mg');
  assert.equal(c.brFormatMass(0.99999), '1 g');
  assert.equal(c.brFormatMass(121.14), '121.1 g');
  assert.equal(c.brFormatMass(1211.4), '1.211 kg');
  assert.equal(c.brFormatMass(0.00004), '40 µg');
});

test('copied text holds the title, amounts, steps and source link', () => {
  const o = { variant: '', volumeML: 1000 };
  const res = make('pbs');
  const text = c.brText(get('pbs'), o, res);
  assert.match(text, /^1× PBS, 1\.00 L/);
  assert.match(text, /NaCl \(Solid\)\t137 mM\t8\.01 g/);
  assert.match(text, /Source: Promega.*https:\/\/promega\.com/);
});

test('custom recipes: validation, matching, compute, duplicate', () => {
  assert.equal(c.brMatchChemical('na2hpo4'), 'na2hpo4');
  assert.equal(c.brMatchChemical(' nacl '), 'nacl');
  assert.equal(c.brMatchChemical('sucrose'), '');
  const bad = c.brCleanCustom({ name: '', comps: [{ name: 'X', amount: -1, unit: 'mM' }, { name: '', amount: 1, unit: 'mM' }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 3);
  assert.equal(c.brCleanCustom({ name: 'a', comps: [{ chem: '__proto__', name: 'a', amount: 1, unit: 'mM' }], src: ['x', 'javascript:alert(1)'] }).recipe.src[1], '');
  assert.match(c.brCleanCustom({ name: 'a', comps: [{ chem: 'nacl', amount: 1, unit: 'mM' }, { chem: 'nacl', amount: 2, unit: 'mM' }] }).errors[0], /listed twice/);
  const own = c.brCleanCustom({ id: 'my-1', name: 'Sucrose buffer', comps: [{ name: 'Sucrose', amount: 250, unit: 'mM', mw: 342.3 }, { chem: 'tris', name: 'Tris', amount: 10, unit: 'mM' }] });
  assert.ok(own.ok, own.errors.join());
  near(row(make(own.recipe), 'c0').grams, 85.575, 1e-6);
  assert.equal(c.brCleanCustomList([own.recipe, own.recipe, null, { id: 'pbs', name: 'x', comps: [] }]).length, 1);
  assert.equal(c.brCleanCustomList('junk').length, 0);
  for (const r of RECIPES) {
    const d = c.brCleanCustom(plain(c.brDuplicate(r, '')));
    assert.ok(d.ok, `${r.id}: ${d.errors}`);
    const orig = make(r, {}, { strength: 1 });
    const copy = make(d.recipe, {}, { strength: 1 });
    if (orig.strength === 1) assert.deepEqual(plain(copy.rows.map((x) => [x.key, x.grams, x.uL])), plain(orig.rows.map((x) => [x.key, x.grams, x.uL])), r.id);
  }
});

test('target pH: the version wins, "Do not adjust" where titration is wrong, empty when there is none', () => {
  assert.equal(c.brPhTarget(get('pbs'), ''), '7.4');
  assert.equal(c.brPhTarget(get('tris'), get('tris').variants[0].id), '6.8');
  assert.equal(c.brPhTarget(get('tbe'), ''), 'Do not adjust');
  assert.equal(c.brPhTarget(get('nacl'), ''), '');
});

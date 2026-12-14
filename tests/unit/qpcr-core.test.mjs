/**
 * qPCR core — golden-value tests (DESIGN-DELIVERY D-16: statistics are frozen).
 *
 * tests/unit/fixtures-qpcr/golden.json was captured from the v1 page (inline
 * script at git 08dd289..aecbc2d) by driving every scenario in scenarios.json
 * headlessly. These tests replay the same scenarios through
 * tools/qpcr-analysis/qpcr-core.js in node:vm and require identical outputs,
 * except for the documented, sanctioned changes (efficiency guard, serialize
 * gene key, std-curve cache invalidation), which have their own assertions.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = join(ROOT, 'tests', 'unit', 'fixtures-qpcr');
const golden = JSON.parse(readFileSync(join(FIX, 'golden.json'), 'utf8')).scenarios;
const scenarios = JSON.parse(readFileSync(join(FIX, 'scenarios.json'), 'utf8'));

function loadCore() {
  const ctx = loadBrowserJs('assets/js/labtools-calc.js');
  for (const f of ['assets/js/labtools-common.js', 'tools/qpcr-analysis/qpcr-core.js']) {
    vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}
const ctx = loadCore();
const C = ctx.window.QpcrCore || ctx.QpcrCore;
const J = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const readFix = (f) => readFileSync(join(ROOT, 'tests', f.dir === 'fixtures' ? 'fixtures' : 'unit/fixtures-qpcr', f.file), 'utf8');

/** Replay a scenario exactly like the v1 UI did (sync = v1 renderDDControls). */
function runScenario(sc) {
  const res = C.parseFiles(sc.files.map((f) => ({ name: f.as, text: readFix(f) })));
  assert.equal(res.error, '', sc.id + ': parse error');
  const run = res.run;
  C.syncDdDefaults(run);
  const uid = (w) => (w.indexOf(C.PSEP) >= 0 ? w : run.plates[0] + C.PSEP + w);
  const out = {};
  for (const st of sc.steps) {
    if (st.assign) {
      C.assignLabels(run, st.assign.wells.map(uid), st.assign.field, st.assign.name, st.assign.dye || C.bestDye(run));
      C.syncDdDefaults(run);
    } else if (st.set) {
      for (const [k, v] of Object.entries(st.set)) run[k] = k === 'ddRefs' ? new Set(v) : v;
    } else if (st.sync) {
      C.syncDdDefaults(run);
    } else if (st.threshold) {
      out.stdBefore = J(C.stdCurveByGene(run));
      assert.ok(C.setThreshold(run, st.threshold.dye, st.threshold.value));
      out.stdAfter = J(C.stdCurveByGene(run));
      C.syncDdDefaults(run);
    }
  }
  return { run, out };
}

function snapshot(run) {
  const refs = Array.from(run.ddRefs);
  const goi = C.targetsWithCq(run).filter((t) => !run.ddRefs.has(t));
  const dd = J(C.ddCompute(run));
  for (const r of dd.rows) delete r.reps;            // additive v2 field
  return J({
    expName: run.expName, plates: run.plates, dyes: run.dyes, targets: run.targets,
    sampleByWell: J(run.sampleByWell), userNamed: Array.from(run.userNamed).sort(),
    userGroup: J(run.userGroup), targetByKey: J(run.targetByKey), thresholds: J(run.thresholds),
    customThr: J(run.customThr), ddRefs: refs, ddControlGroup: run.ddControlGroup, interPlateCal: run.interPlateCal,
    targetsWithCq: C.targetsWithCq(run), ddSamples: C.ddSamples(run), groupMap: J(Array.from(C.ddGroupMap(run).entries())),
    crossPlate: C.crossPlateSamples(run), dd, std: J(C.stdCurveByGene(run)),
    eff: { refs: C.effForGenes(run, refs), perGene: Object.fromEntries(run.targets.map((t) => [t, C.effForGenes(run, [t])])) },
    offsets: Object.fromEntries(goi.map((t) => [t, J(C.interPlateOffsets(run, t, refs))])),
    genorm: J(C.genormForRefs(run)),
    groups: Array.from(C.buildGroups(run).values()).map((g) => ({ sample: g.sample, target: g.target, dye: g.dye, n: g.n,
      nPos: g.nPos, meanCq: g.meanCq, sdCq: g.sdCq, wells: g.recs.map((r) => r.well) })),
    outliers: Array.from(C.outlierKeys(run)).sort(),
    qc: J(C.qcChecks(run)), miqe: J(C.miqeChecks(run)), methods: C.buildMethodsText(run, ''),
    resultsCsv: C.resultsCsv(run), ddCsv: C.ddCsv(run), labelsCsv: C.labelsCsv(run),
    hookState: { expName: run.expName, plates: run.plates.slice(), wellCount: run.records.length, namedWells: Object.keys(run.sampleByWell).length },
  });
}

/**
 * Deep equality where numbers may differ by ≤ 1e-12 relative: node's V8 and
 * Chrome's V8 can differ in the last ulp of Math.exp/log/pow (seen in the
 * incomplete-beta p-values). Strings, keys and structure must match exactly;
 * the e2e spec re-checks the same goldens in Chrome.
 */
function assertClose(actual, expected, path) {
  if (typeof expected === 'number' && typeof actual === 'number') {
    const ok = actual === expected || Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
    assert.ok(ok, `${path}: ${actual} !== ${expected}`);
    return;
  }
  if (expected === null || typeof expected !== 'object') { assert.equal(actual, expected, path); return; }
  assert.equal(Array.isArray(actual), Array.isArray(expected), path + ' (array?)');
  assert.ok(actual && typeof actual === 'object', path + ' (object)');
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), path + ' (keys)');
  for (const k of Object.keys(expected)) assertClose(actual[k], expected[k], path + '.' + k);
}

const FIELDS = ['well', 'wellLabel', 'plate', 'row', 'colIdx', 'wellType', 'wellName', 'dye', 'target', 'replicate',
  'cq', 'call', 'threshold', 'blStart', 'blEnd', 'quantity', 'eff', 'cqAvg', 'cqSd', 'tm', 'sampleName',
  'cq0', 'call0', 'threshold0', 'target0'];
// Keys whose values legitimately change because of a sanctioned v2 fix.
const GUARDED = ['dd', 'eff', 'ddCsv', 'miqe', 'qc', 'methods'];

for (const sc of scenarios) {
  test(`golden: ${sc.id} matches v1 outputs`, () => {
    const g = golden[sc.id];
    assert.ok(g, 'missing golden for ' + sc.id);
    assert.deepEqual(g.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'legacy capture had page errors');
    const { run, out } = runScenario(sc);
    const snap = snapshot(run);
    if (g.records) {
      const recs = J(run.records.map((r) => { const x = {}; for (const f of FIELDS) x[f] = r[f] === undefined ? null : r[f]; x.seriesLen = r.series ? r.series.length : 0; return x; }));
      assertClose(recs, g.records, 'records');
    }
    for (const [k, v] of Object.entries(snap)) {
      if (sc.effGuard && GUARDED.includes(k)) continue;     // checked in the efficiency-guard tests
      // eff report differs whenever the export's Efficiency column is not in percent (aria fixture: 2.00;
      // synth3-frac: 0.98) — results only depend on it with Pfaffl on (effGuard scenarios).
      if (k === 'eff' && sc.files.some((f) => f.dir === 'fixtures' || /frac/.test(f.file))) continue;
      assertClose(v, g[k], `${sc.id}.${k}`);
    }
    if (out.stdBefore) {
      assertClose(out.stdBefore, g.stdBeforeThreshold, 'stdBefore');
      // v1 bug: the cache returned the pre-threshold fit (g.stdStaleLegacy). v2 refits:
      assertClose(out.stdAfter, g.std, 'std curve refit after threshold change');
      assert.notDeepEqual(out.stdAfter, g.stdStaleLegacy);
    }
  });
}

test('serialize: v1 shape and samples/groups preserved; gene now filled from WELL|DYE labels', () => {
  for (const sc of scenarios) {
    const { run } = runScenario(sc);
    const s = J(C.serialize(run));
    const g = golden[sc.id].serialize;
    assert.deepEqual(Object.keys(s).sort(), Object.keys(g).sort());
    for (const k of ['expName', 'plateCount', 'dyes', 'targets', 'wellCount', 'notes']) assert.deepEqual(s[k], g[k], k);
    for (const [w, v] of Object.entries(g.wells)) {
      assert.equal(s.wells[w].sample, v.sample); assert.equal(s.wells[w].group, v.group);
      assert.equal(v.gene, '', 'v1 never filled gene (bug)');
    }
    for (const [key, gene] of Object.entries(run.targetByKey)) {
      if (!gene) continue;
      const w = key.slice(0, key.lastIndexOf('|'));
      assert.equal(s.wells[w].gene, gene, 'gene label for ' + w);
    }
  }
});

const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
function assertRowsNear(a, b) {
  assert.equal(a.length, b.length);
  a.forEach((r, i) => {
    for (const k of ['meanDCq', 'ddCq', 'meanFold', 'ciLoFold', 'ciHiFold']) {
      if (r[k] == null) assert.equal(b[i][k], null, k); else assert.ok(near(r[k], b[i][k]), `${k} ${r[k]} vs ${b[i][k]}`);
    }
  });
}

test('efficiency guard: fractional Efficiency (0.982) reads as E 1.982, same results as 98.2 %', () => {
  const pct = runScenario(scenarios.find((s) => s.id === 'synth3-effcorr')).run;
  const frac = runScenario(scenarios.find((s) => s.id === 'synth3-frac-effcorr')).run;
  assert.ok(near(C.effForGenes(frac, ['GAPDH']), 1.982));
  assert.ok(near(C.effForGenes(frac, ['TNF']), 2.013));
  assert.equal(golden['synth3-frac-effcorr'].eff.perGene.GAPDH, 1.00982, 'v1 misread 0.982 as 0.982 %');
  assertRowsNear(C.ddCompute(frac).rows, C.ddCompute(pct).rows);
  assert.equal(C.effInfo(frac, ['GAPDH']).format, 'fraction');
  assert.equal(C.effInfo(frac, ['IL6']).source, 'standard');
});

test('efficiency guard: percent exports unchanged; E-style 2.00 → 2.0; fallback + range reported', () => {
  assert.equal(C.effValueToE(98.2).E, 1 + 98.2 / 100);
  assert.equal(C.effValueToE(1.95).E, 1.95);
  assert.equal(C.effValueToE(0.95).E, 1.95);
  assert.equal(C.effValueToE(0), null);
  const fx = runScenario(scenarios.find((s) => s.id === 'fixture-effcorr')).run;
  assert.equal(C.effForGenes(fx, ['MAP2']), 2);
  assert.equal(golden['fixture-effcorr'].eff.perGene.MAP2, 1.02, 'v1 read 2.00 as 2 %');
  // With E = 2 the Pfaffl result equals the plain 2^-ΔΔCq result of the v1 golden.
  assertRowsNear(J(C.ddCompute(fx).rows), golden.fixture.dd.rows);
  const multi = runScenario(scenarios.find((s) => s.id === 'multi')).run;
  const info = C.effInfo(multi, ['IL6']);
  assert.equal(info.source, 'default'); assert.equal(info.E, 2); assert.equal(info.outOfRange, false);
  const fracRun = runScenario(scenarios.find((s) => s.id === 'synth3-frac')).run;
  fracRun.records.forEach((r) => { if (r.target === 'TNF') r.eff = 140; });
  assert.equal(C.effInfo(fracRun, ['TNF']).outOfRange, true);
});

test('exclusion: opt-in, honoured in cqsFor / groups / std curve / outliers / QC', () => {
  const { run } = runScenario(scenarios.find((s) => s.id === 'synth3'));
  const outl = Array.from(C.outlierKeys(run));
  assert.equal(outl.length, 2);
  const before = J(C.ddCompute(run).rows);
  C.setExcluded(run, outl, true);
  assert.equal(C.outlierKeys(run).size, 0, 'outliers recomputed without excluded wells');
  const g = Array.from(C.buildGroups(run).values()).find((x) => x.excludedRecs.length);
  assert.equal(g.n, 2);
  const after = J(C.ddCompute(run).rows);
  assert.notDeepEqual(after, before);
  assert.ok(C.qcChecks(run).some((i) => i.name === 'Excluded wells'));
  assert.match(C.resultsCsv(run).split('\n')[0], /,Excluded$/);
  // excluding a standard refits the curve
  const std0 = C.stdCurveByGene(run).IL6.slope;
  const stdWell = run.records.find((r) => /standard/i.test(r.wellType));
  C.setExcluded(run, [C.recKey(stdWell)], true);
  assert.notEqual(C.stdCurveByGene(run).IL6.slope, std0);
  // un-excluding restores identical v1 outputs
  C.setExcluded(run, [...run.excluded], false);
  const back = J(C.ddCompute(run).rows); back.forEach((r) => delete r.reps);
  assertClose(back, golden.synth3.dd.rows, 'rows');
});

test('labels CSV round-trip carries exclusions and well-type overrides', () => {
  const { run } = runScenario(scenarios.find((s) => s.id === 'synth3'));
  const w = run.records[0];
  C.setExcluded(run, [C.recKey(w)], true);
  C.assignLabels(run, [run.records[5].well], 'type', 'NTC', 'SYBR');
  const csv = C.labelsCsv(run);
  assert.match(csv.split('\n')[0], /^Well,Sample,Group,Gene,Well Type,Excluded$/);
  const res = C.parseFiles([{ name: 'synth3 - Tabular Results.txt', text: readFix({ dir: 'fixtures-qpcr', file: 'synth3 - Tabular Results.txt' }) },
    { name: 'labels.csv', text: csv }]);
  assert.ok(res.run.excluded.has(C.recKey(w)));
  assert.equal(res.run.records[5].wellType, 'NTC');
  assertClose(J(res.run.sampleByWell), J(run.sampleByWell), 'names');
});

test('workbench apply: plate-layout resolves category ids, re-derives records, no blanket user-named', () => {
  const res = C.parseFiles([{ name: 'aria-mx-tabular.txt', text: readFix({ dir: 'fixtures', file: 'aria-mx-tabular.txt' }) }]);
  const run = res.run;
  const layout = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/plate-layout-96.json'), 'utf8'));
  C.applyWorkbench(run, layout, 'plate-layout');
  const a1 = run.records.find((r) => r.wellLabel === 'A1');
  assert.equal(run.userGroup[a1.well], 'Control', "group id 'c1' resolved to its name");
  assert.equal(a1.sampleName, 'Control_1', 'records re-derived');
  assert.equal(a1.target, 'HPRT1');
  const b1 = run.records.find((r) => r.wellLabel === 'B1');   // NTC, not in the layout
  assert.equal(run.userNamed.has(b1.well), false, 'unlabelled control wells are not marked user-named');
  // sample-list: names by load order, records re-derived
  const r2 = C.parseFiles([{ name: 'x.txt', text: readFix({ dir: 'fixtures', file: 'aria-mx-tabular.txt' }) }]).run;
  C.applyWorkbench(r2, { samples: [{ name: 'S1' }, { name: '' }] }, 'sample-list');
  assert.equal(r2.records[0].sampleName, 'S1');
  assert.equal(r2.userNamed.has(r2.records[1].well), false);
});

test('CSV injection guard: text cells guarded, negative numbers untouched', () => {
  const { run } = runScenario(scenarios.find((s) => s.id === 'fixture'));
  C.assignLabels(run, [run.records[0].well], 'sample', '=HYPERLINK("x")', 'SYBR');
  const csv = C.resultsCsv(run);
  assert.match(csv, /'=HYPERLINK/);
  const dd = C.ddCsv(golden && runScenario(scenarios.find((s) => s.id === 'synth3')).run);
  assert.match(dd, /,-1\.559,/, 'negative ΔΔCq stays a number');
  assert.doesNotMatch(dd, /'-/);
});

test('new exports: per-replicate CSV and Prism TSV', () => {
  const { run } = runScenario(scenarios.find((s) => s.id === 'synth3'));
  const rep = C.replicateCsv(run).split('\n');
  assert.equal(rep[1], 'Group,Gene,Sample,Target Cq,Reference Cq,dCq,ddCq,Fold (2^-ddCq),Is control');
  assert.equal(rep.length, 2 + 18);
  const tsv = C.prismTsv(run, 'fold').split('\n');
  assert.equal(tsv[0], 'Gene\tVehicle\tVehicle\tVehicle\tDrugA\tDrugA\tDrugA\tDrugB\tDrugB\tDrugB');
  assert.equal(tsv.length, 3);
  assert.equal(tsv[1].split('\t')[0], 'IL6');
});

test('detectType + parsers', () => {
  assert.equal(C.detectType('Well,Sample,Group\nA1,x,y'), 'platelayout');
  assert.equal(C.detectType(readFix({ dir: 'fixtures', file: 'aria-mx-tabular.txt' })), 'tabular');
  assert.equal(C.detectType(readFix({ dir: 'fixtures-qpcr', file: 'synth3 - Amplification Plots.txt' })), 'amplification');
  assert.equal(C.detectType(readFix({ dir: 'fixtures', file: 'aria-mx-platesetup.txt' })), 'platesetup');
  assert.equal(C.computeCq([{ cycle: 1, fluor: 0 }, { cycle: 2, fluor: 100 }], 50), 1.5);
  const lay = C.parsePlateLayout('Well,Sample,Group\nA1,"a, b",G\n');
  assert.equal(lay.samples.get('A1'), 'a, b');
});

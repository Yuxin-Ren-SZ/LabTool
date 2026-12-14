/**
 * Unit tests for the pure helpers in assets/js/labtools-export-dir.js.
 * Run: node --test tests/unit/export-dir.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserJs } from './helpers.mjs';

const ctx = loadBrowserJs('assets/js/labtools-export-dir.js');
const { labtoolsExportSafePart, labtoolsExportFlatName, labtoolsExportAltName, labtoolsExportDir } = ctx;

test('flat names fold the folder path into the file name with "__"', () => {
  assert.equal(
    labtoolsExportFlatName('drug-dosage', 'logs', 'drug-dosage-log-a-20261213-1405.csv'),
    'LabTools__drug-dosage__logs__drug-dosage-log-a-20261213-1405.csv',
  );
  assert.equal(labtoolsExportFlatName('drug-dosage', '', 'x.json'), 'LabTools__drug-dosage__x.json');
});

test('path parts never contain the separator or reserved characters', () => {
  assert.equal(labtoolsExportSafePart('a__b___c'), 'a_b_c');
  assert.equal(labtoolsExportSafePart('a/b\\c:d'), 'a-b-c-d');
  assert.equal(labtoolsExportSafePart('  .hidden. '), 'hidden');
  assert.equal(labtoolsExportSafePart(''), 'file');
  assert.equal(labtoolsExportFlatName('t', 'logs', 'my__file.csv').split('__').length, 4);
});

test('alternative names insert suffix / counter before the extension', () => {
  assert.equal(labtoolsExportAltName('log.csv', '', 2), 'log (2).csv');
  assert.equal(labtoolsExportAltName('p.json', '-20261213-1405', 1), 'p-20261213-1405.json');
  assert.equal(labtoolsExportAltName('p.json', '-20261213-1405', 3), 'p-20261213-1405 (3).json');
  assert.equal(labtoolsExportAltName('README', '', 2), 'README (2)');
});

test('without the File System Access API the module reports unsupported and downloads', async () => {
  assert.equal(labtoolsExportDir.supported(), false);
  const s = await labtoolsExportDir.status('drug-dosage');
  assert.equal(s.mode, 'unsupported');
  const r = await labtoolsExportDir.write('drug-dosage', 'logs', 'a.csv', 'x');
  assert.equal(r.how, 'download');
  assert.equal(r.path, 'LabTools__drug-dosage__logs__a.csv');
  assert.equal(r.reason, 'unsupported');
});

test('labtools-sort.command files flat downloads into folders without overwriting', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { execFileSync } = await import('node:child_process');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dir = mkdtempSync(join(tmpdir(), 'labtools-sort-'));
  writeFileSync(join(dir, 'LabTools__drug-dosage__logs__log a.csv'), 'one');
  writeFileSync(join(dir, 'LabTools__drug-dosage__protocols__p.json'), 'two');
  writeFileSync(join(dir, 'unrelated.txt'), 'keep');
  execFileSync('sh', [join(root, 'assets/scripts/labtools-sort.command'), dir]);
  assert.equal(readFileSync(join(dir, 'LabTools/drug-dosage/logs/log a.csv'), 'utf8'), 'one');
  assert.equal(readFileSync(join(dir, 'LabTools/drug-dosage/protocols/p.json'), 'utf8'), 'two');
  assert.ok(existsSync(join(dir, 'unrelated.txt')));
  writeFileSync(join(dir, 'LabTools__drug-dosage__logs__log a.csv'), 'three');
  execFileSync('sh', [join(root, 'assets/scripts/labtools-sort.command'), dir]);
  assert.deepEqual(readdirSync(join(dir, 'LabTools/drug-dosage/logs')).sort(), ['log a (2).csv', 'log a.csv']);
  assert.equal(readFileSync(join(dir, 'LabTools/drug-dosage/logs/log a.csv'), 'utf8'), 'one');
});

/**
 * Drug Dosage e2e tests (DESIGN-DELIVERY D-22):
 *   - responsibility acknowledgement: shown in the initial state, valid 2 h
 *   - protocol editor: grey defaults, strict-mode validation, save, Step 2
 *   - logging locks the protocol; Edit as new copy; file import rules
 *   - violations need an override with a reason; highlighted in the log + CSV
 *   - age tiers with day→month conversion
 *   - export guard before clearing unexported entries; Workbench round-trip
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { startServer } from './server.mjs';
import { waitFor, feedFile } from './harness.mjs';

const TOOL = 'drug-dosage';
const ACK_KEY = 'labtools:drug-dosage:acknowledged:v1';
let server = null;
let browser = null;

before(async () => {
  server = await startServer();
  browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
});

after(async () => {
  if (browser) await browser.close();
  if (server) await server.close();
});

/**
 * Open the tool in a fresh browser context (isolated storage, so autosaved
 * sessions never leak between tests). `ackAgoMs` pre-sets the
 * acknowledgement (null = none).
 */
async function openTool({ ackAgoMs = 0 } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/i.test(m.text())) return;
    errors.push('console.error: ' + m.text());
  });
  if (ackAgoMs !== null) {
    await page.evaluateOnNewDocument((key, ago) => {
      if (!sessionStorage.getItem('dd-test-ack')) {
        localStorage.setItem(key, JSON.stringify(Date.now() - ago));
        sessionStorage.setItem('dd-test-ack', '1');
      }
    }, ACK_KEY, ackAgoMs);
  }
  await page.goto(`${server.baseURL}/tools/${TOOL}/index.html`, { waitUntil: 'load' });
  await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
  page.close = ((orig) => async () => { await orig.call(page); await context.close(); })(page.close);
  return { page, errors };
}

const hook = (page, name, ...args) => page.evaluate((t, n, a) => window.__labtoolsTestHooks[t][n](...a), TOOL, name, args);
const ackOpen = (page) => page.evaluate(() => !!document.querySelector('dialog.dd-dialog[open]'));

async function clickDialogButton(page, label) {
  await waitFor(page, (l) => [...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent.trim() === l), label);
  await page.evaluate((l) => [...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === l).click(), label);
}

async function setValue(page, selector, value) {
  await page.evaluate((sel, v) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error('missing ' + sel);
    el.focus();
    el.value = v;
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }, selector, value);
}

const drugSel = (n, field) => `#dd-drug-body tr:nth-child(${n}) [data-field="${field}"]`;

/** Meloxicam 0.001–0.005 mg/g (target 0.002), SC + estimated eye drops 1–2 drops fixed. */
async function buildProtocol(page, name = 'Mouse post-op') {
  await setValue(page, '#dd-name', name);
  await setValue(page, drugSel(1, 'name'), 'Meloxicam');
  await setValue(page, drugSel(1, 'route'), 'sc');
  await setValue(page, drugSel(1, 'tier.0.min'), '0.001');
  await setValue(page, drugSel(1, 'tier.0.target'), '0.002');
  await setValue(page, drugSel(1, 'tier.0.max'), '0.005');
  await page.click('#dd-add-drug');
  await setValue(page, drugSel(2, 'name'), 'Eye drops');
  await setValue(page, drugSel(2, 'basis'), 'fixed');
  await setValue(page, drugSel(2, 'measurement'), 'estimated');
  await setValue(page, drugSel(2, 'tier.0.min'), '1');
  await setValue(page, drugSel(2, 'tier.0.max'), '2');
}

async function goDose(page) {
  await page.click('#dd-continue');
  await waitFor(page, () => !document.getElementById('panel-dose').hidden);
}

test('drug-dosage: acknowledgement shows in the initial state and lasts 2 hours', async () => {
  const fresh = await openTool({ ackAgoMs: null });
  try {
    assert.equal(await ackOpen(fresh.page), true, 'no acknowledgement yet → dialog');
    await clickDialogButton(fresh.page, 'I understand');
    await waitFor(fresh.page, (k) => !document.querySelector('dialog[open]') && !!localStorage.getItem(k), ACK_KEY);
    const stored = await fresh.page.evaluate((k) => JSON.parse(localStorage.getItem(k)), ACK_KEY);
    assert.ok(Math.abs(Date.now() - stored) < 60_000);
    await fresh.page.reload({ waitUntil: 'load' });
    await waitFor(fresh.page, (t) => !!window.__labtoolsTestHooks?.[t], TOOL);
    assert.equal(await ackOpen(fresh.page), false, 'still valid after reload');
    assert.deepEqual(fresh.errors, []);
  } finally { await fresh.page.close(); }

  const expired = await openTool({ ackAgoMs: 2 * 60 * 60 * 1000 + 1000 });
  try {
    assert.equal(await ackOpen(expired.page), true, 'expired after 2 h');
  } finally { await expired.page.close(); }
});

test('drug-dosage: defaults are grey; strict mode blocks incomplete drugs; save → dose → log locks protocol', async () => {
  const { page, errors } = await openTool();
  try {
    assert.equal(await ackOpen(page), false);
    const defaults = await page.evaluate(() => ({
      basisDefault: document.querySelector('#dd-drug-body [data-field="basis"]').classList.contains('dd-is-default'),
      unitPlaceholder: document.querySelector('#dd-drug-body [data-field="amountUnit"]').placeholder,
      tolPlaceholder: document.getElementById('dd-tolerance').placeholder,
      wbButtons: !!document.getElementById('wb-load-btn') && !!document.getElementById('wb-save-btn'),
    }));
    assert.deepEqual(defaults, { basisDefault: true, unitPlaceholder: 'mg', tolPlaceholder: '10', wbButtons: true });

    await buildProtocol(page);
    // Strict: Eye drops (estimated range) is fine; clearing Meloxicam's target is not.
    await page.click('#dd-mode [data-value="strict"]');
    await setValue(page, drugSel(1, 'tier.0.target'), '');
    await page.click('#dd-continue');
    await waitFor(page, () => document.querySelector('#dd-drug-body tr:nth-child(1) [data-dd-f="tier.0.target"]').classList.contains('is-invalid'));
    assert.equal(await page.evaluate(() => document.getElementById('panel-dose').hidden), true, 'blocked');
    await setValue(page, drugSel(1, 'tier.0.target'), '0.002');

    await page.click('#dd-save-btn');
    await waitFor(page, () => document.getElementById('dd-source-badge').textContent === 'Saved');
    const saved = await hook(page, 'library');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].protocol.mode, 'strict');
    assert.equal(saved[0].protocol.drugs[0].route, 'SC', 'route canonicalised');
    assert.equal(saved[0].protocol.drugs[0].basis, 'weight', 'defaults realised on save');
    assert.equal(saved[0].protocol.drugs[0].amountUnit, 'mg');

    await goDose(page);
    const shown = await page.evaluate(() => ({
      weight: !document.getElementById('dd-field-weight').hidden,
      age: !document.getElementById('dd-field-age').hidden,
      responsibility: !!document.getElementById('dd-responsibility').textContent.match(/provides no protocols/),
    }));
    assert.deepEqual(shown, { weight: true, age: false, responsibility: true });
    await setValue(page, '#dd-animal-id', 'M-001');
    await setValue(page, '#dd-weight', '25');
    const target = await page.evaluate(() => document.querySelector('.dd-dose .dd-stat-target .dd-dose-value').textContent);
    assert.match(target, /^0\.05\s*mg$/);
    await setValue(page, '.dd-dose:nth-child(1) [data-actual]', '0.05');
    await setValue(page, '.dd-dose:nth-child(2) [data-actual]', '1');
    assert.equal(await page.evaluate(() => document.getElementById('dd-save-entry').textContent), 'Save entry');
    await page.click('#dd-save-entry');
    await waitFor(page, () => document.querySelectorAll('#dd-log-body tr').length >= 2);
    const st = await hook(page, 'state');
    assert.equal(st.logCount, 1);
    assert.equal(st.locked, true);
    assert.equal(st.unexported, 1);
    assert.equal(await page.evaluate(() => document.getElementById('dd-animal-id').value), '', 'next animal cleared');
    assert.equal(await page.evaluate(() => document.getElementById('dd-unexported').textContent), '1 not exported');

    // Locked: Step 1 is read-only with Edit as new copy.
    await page.click('#dd-back');
    const ro = await page.evaluate(() => ({
      nameDisabled: document.getElementById('dd-name').disabled,
      drugDisabled: document.querySelector('#dd-drug-body [data-field="name"]').disabled,
      copyVisible: !document.getElementById('dd-copy-btn').hidden,
      badge: document.getElementById('dd-source-badge').textContent,
    }));
    assert.deepEqual(ro, { nameDisabled: true, drugDisabled: true, copyVisible: true, badge: 'Locked' });
    await page.click('#dd-copy-btn');
    await waitFor(page, () => /\(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)$/.test(document.getElementById('dd-name').value));
    assert.equal(await page.evaluate(() => document.getElementById('dd-name').disabled), false);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('drug-dosage: violations need an override with a reason; highlighted in log and CSV', async () => {
  const { page, errors } = await openTool();
  try {
    await buildProtocol(page, 'Override test');
    await page.click('#dd-save-btn');
    await goDose(page);
    await setValue(page, '#dd-animal-id', 'M-002');
    await setValue(page, '#dd-weight', '25');
    await setValue(page, '.dd-dose:nth-child(1) [data-actual]', '0.2');
    await waitFor(page, () => document.getElementById('dd-save-entry').textContent === 'Override & save…');
    assert.match(await page.evaluate(() => document.getElementById('dd-summary-state').textContent), /Above maximum: 0\.2 > 0\.125 mg/);
    await page.click('#dd-save-entry');
    await clickDialogButton(page, 'Override & save');
    assert.equal(await page.evaluate(() => document.querySelector('[data-dd-reason-field]').classList.contains('is-invalid')), true, 'reason required');
    await setValue(page, '#dd-override-reason', 'Emergency re-dose');
    await clickDialogButton(page, 'Override & save');
    await waitFor(page, () => document.querySelector('#dd-log-body tr.is-bad'));
    const log = await hook(page, 'log');
    assert.equal(log[0].override, true);
    assert.equal(log[0].overrideReason, 'Emergency re-dose');
    assert.equal(log[0].items.length, 1, 'only drugs given are logged');
    assert.match(await page.evaluate(() => document.querySelector('.dd-log-reason').textContent), /Emergency re-dose/);
    const csv = await hook(page, 'csv');
    assert.equal(csv.charCodeAt(0), 0xfeff);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    const header = lines[0].split(',');
    assert.equal(header.length, 40);
    const row = lines[1].split(',');
    assert.equal(row[header.indexOf('override')], 'true');
    assert.equal(row[header.indexOf('override_reason')], 'Emergency re-dose');
    assert.equal(row[header.indexOf('protocol_mode')], 'regular');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('drug-dosage: far from target with no limits warns (amber), never says "Within limits"', async () => {
  const { page, errors } = await openTool();
  try {
    await setValue(page, '#dd-name', 'Rat analgesia');
    await setValue(page, drugSel(1, 'name'), 'Ibuprofen');
    await setValue(page, drugSel(1, 'tier.0.target'), '0.5');
    await page.click('#dd-save-btn');
    await goDose(page);
    await setValue(page, '#dd-animal-id', 'R-1');
    await setValue(page, '#dd-weight', '200');
    await setValue(page, '.dd-dose [data-actual]', '1000');
    await waitFor(page, () => document.querySelector('.dd-dose').classList.contains('is-warned'));
    const ui = await page.evaluate(() => ({
      feedback: document.querySelector('.dd-dose [data-dd-feedback]').textContent,
      summary: document.getElementById('dd-summary-state').textContent,
      button: document.getElementById('dd-save-entry').textContent,
    }));
    assert.match(ui.feedback, /Far from target: \+900% vs target 100 mg/);
    assert.doesNotMatch(ui.feedback, /Within/);
    assert.match(ui.summary, /1 amount far from target/);
    assert.equal(ui.button, 'Save entry', 'a warning does not need an override');
    await setValue(page, '.dd-dose [data-actual]', '100');
    await waitFor(page, () => /No limits set in this protocol/.test(document.querySelector('.dd-dose [data-dd-feedback]').textContent));
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('drug-dosage: age tiers convert days to months and pick the right tier', async () => {
  const { page, errors } = await openTool();
  try {
    await setValue(page, '#dd-name', 'Age tiers');
    await setValue(page, drugSel(1, 'name'), 'Compound A');
    await setValue(page, drugSel(1, 'basis'), 'fixed');
    await setValue(page, drugSel(1, 'kind'), 'exact');
    await page.click('#dd-drug-body tr:nth-child(1) [data-dd-action="split"]');
    await waitFor(page, () => document.querySelectorAll('#dd-drug-body .dd-tier').length === 2);
    await setValue(page, drugSel(1, 'tierUnit'), 'mo');
    await setValue(page, drugSel(1, 'tier.0.upTo'), '5');
    await setValue(page, drugSel(1, 'tier.0.target'), '5');
    await setValue(page, drugSel(1, 'tier.1.target'), '10');
    await page.click('#dd-save-btn');
    await goDose(page);
    const fields = await page.evaluate(() => ({
      weight: !document.getElementById('dd-field-weight').hidden,
      age: !document.getElementById('dd-field-age').hidden,
      unit: document.querySelector('#dd-age-unit [aria-checked="true"]').dataset.value,
    }));
    assert.deepEqual(fields, { weight: false, age: true, unit: 'mo' });
    await page.click('#dd-age-unit [data-value="d"]');
    await setValue(page, '#dd-age', '150');
    await waitFor(page, () => /150 d → 5 mo/.test(document.getElementById('dd-age-hint').textContent));
    const card = await page.evaluate(() => ({
      basis: document.querySelector('.dd-dose [data-dd-basis]').textContent,
      value: document.querySelector('.dd-dose .dd-dose-value').textContent,
    }));
    assert.match(card.basis, /age ≥ 5 mo/);
    assert.match(card.value, /^10\s*mg$/);
    await setValue(page, '#dd-age', '149');
    await waitFor(page, () => /^5\s*mg$/.test(document.querySelector('.dd-dose .dd-dose-value').textContent));
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('drug-dosage: file import rules, export guard on clear, Workbench round-trip', async () => {
  const { page, errors } = await openTool();
  try {
    await buildProtocol(page, 'Shared');
    await page.click('#dd-save-btn');
    const payload = await hook(page, 'serialize');
    assert.equal(payload.name, 'Shared');
    const file = JSON.stringify({ version: 1, exportedAt: '', items: [{ id: 'x', type: 'dose-protocol', label: 'Shared', data: payload }] });

    // Identical content → nothing changes.
    await feedFile(page, '#dd-file-input', 'dose-protocol-shared.json', file, 'application/json');
    await waitFor(page, () => [...document.querySelectorAll('.lt-toast')].some((t) => /already in your library/.test(t.textContent)));
    assert.equal((await hook(page, 'library')).length, 1);

    // Log once (locks), then a changed file arrives as a dated copy.
    await goDose(page);
    await setValue(page, '#dd-animal-id', 'M-9');
    await setValue(page, '#dd-weight', '20');
    await setValue(page, '.dd-dose:nth-child(1) [data-actual]', '0.04');
    await page.click('#dd-save-entry');
    await waitFor(page, () => document.querySelectorAll('#dd-log-body tr').length >= 1);
    const changed = JSON.parse(file);
    changed.items[0].data.notes = 'changed by a colleague';
    await page.click('#dd-back');
    await feedFile(page, '#dd-file-input', 'dose-protocol-shared.json', JSON.stringify(changed), 'application/json');
    await waitFor(page, () => /^Shared \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)$/.test(document.getElementById('dd-name').value));
    const lib = await hook(page, 'library');
    assert.equal(lib.length, 2);
    assert.equal(lib.find((r) => r.protocol.name === 'Shared').lockedAt > 0, true, 'original untouched');

    // Clearing unexported entries asks first.
    await goDose(page);
    await page.evaluate(() => { const s = document.getElementById('dd-log-filter'); s.value = '*'; s.dispatchEvent(new Event('change')); });
    await page.click('#dd-clear-log');
    await clickDialogButton(page, 'Cancel');
    assert.equal((await hook(page, 'state')).logCount, 1);
    await page.click('#dd-clear-log');
    await clickDialogButton(page, 'Clear without export');
    await waitFor(page, () => document.getElementById('dd-log-shell').hidden);
    assert.equal((await hook(page, 'state')).logCount, 0);
    const after = await hook(page, 'library');
    assert.equal(after.find((r) => r.protocol.name === 'Shared').lockedAt > 0, true, 'stays locked');

    // Workbench apply of a new protocol adds it to the library.
    await hook(page, 'apply', { ...payload, id: 'p-wb', name: 'From Workbench' });
    await waitFor(page, () => document.getElementById('dd-name').value === 'From Workbench');
    assert.equal((await hook(page, 'library')).length, 3);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

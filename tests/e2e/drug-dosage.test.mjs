/**
 * Drug Dosage e2e tests (DESIGN-DELIVERY §6.4 + D-15 + D-18):
 *   - Default load: shows "Paused for safety review" panel, does NOT mount dosing UI
 *   - Review load (?review=1 on localhost/127.0.0.1): persistent danger banner,
 *     Step 1 Protocol editing + min <= exact <= max validation, Step 2 dose calculation,
 *     max-cap block, >10% deviation warning, dirty draft audit-integrity protection,
 *     "Next animal" keeping unit/operator, log delete + Undo, CSV export with D-18 guard.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { startServer } from './server.mjs';
import { waitFor } from './harness.mjs';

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

async function openDrugPage(query = '') {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Failed to load resource/i.test(text)) return;
    errors.push('console.error: ' + text);
  });
  await page.goto(`${server.baseURL}/tools/drug-dosage/index.html${query}`, { waitUntil: 'load' });
  return { page, errors };
}

async function openCleanReviewPage() {
  const { page, errors } = await openDrugPage('?review=1');
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, () => document.querySelectorAll('#proto-body tr').length >= 1);
  return { page, errors };
}

test('drug-dosage: default load (no ?review=1) shows only paused panel and does not mount dosing UI', async () => {
  for (const q of ['', '?review=0', '?review=true']) {
    const { page, errors } = await openDrugPage(q);
    try {
      const state = await page.evaluate(() => ({
        pausedHidden: document.getElementById('dd-paused-panel').hidden,
        pausedTitle: document.getElementById('dd-paused-title').textContent.trim(),
        pausedBadge: document.getElementById('dd-paused-badge').textContent.trim(),
        reviewHidden: document.getElementById('dd-review-root').hidden,
        protoRows: document.querySelectorAll('#proto-body tr').length,
        hasHooks: !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['drug-dosage']),
      }));
      assert.equal(state.pausedHidden, false, `paused panel visible for "${q}"`);
      assert.equal(state.pausedTitle, 'Paused for safety review');
      assert.equal(state.pausedBadge, 'Paused for safety review');
      assert.equal(state.reviewHidden, true, `review root must remain hidden for "${q}"`);
      assert.equal(state.protoRows, 0, `dosing table must not initialize for "${q}"`);
      assert.equal(state.hasHooks, false);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
});

test('drug-dosage: ?review=1 protocol validation, dose calculation, guardrails, audit integrity, next animal & CSV export', async () => {
  const { page, errors } = await openCleanReviewPage();
  try {
    // Persistent danger banner & hidden paused panel
    const shell = await page.evaluate(() => ({
      pausedHidden: document.getElementById('dd-paused-panel').hidden,
      reviewHidden: document.getElementById('dd-review-root').hidden,
      bannerHidden: document.getElementById('dd-review-banner').hidden,
      bannerText: document.getElementById('dd-review-banner').textContent,
    }));
    assert.equal(shell.pausedHidden, true);
    assert.equal(shell.reviewHidden, false);
    assert.equal(shell.bannerHidden, false);
    assert.match(shell.bannerText, /Review preview — not for dosing/);

    // Step 1: Fill protocol metadata + row 0 with invalid bounds (min > exact)
    await page.evaluate(() => {
      const setVal = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.getElementById('protocolName'), 'Mouse Post-Op');
      setVal(document.getElementById('iacucProtocolId'), 'IACUC-42');
      setVal(document.getElementById('protocolNotes'), 'SC post-op analgesia');

      const r0 = document.querySelector('#proto-body tr:nth-child(1)');
      setVal(r0.querySelector('[data-field="name"]'), 'Meloxicam');
      setVal(r0.querySelector('[data-field="administrationRoute"]'), 'SC');
      setVal(r0.querySelector('[data-field="minDose"]'), '8');
      setVal(r0.querySelector('[data-field="exactDose"]'), '5');
      setVal(r0.querySelector('[data-field="maxDose"]'), '10');
      const amtSel = r0.querySelector('[data-field="amountUnitSelect"]');
      amtSel.value = 'mg';
      amtSel.dispatchEvent(new Event('change', { bubbles: true }));
      const wSel = r0.querySelector('[data-field="weightUnit"]');
      wSel.value = 'kg';
      wSel.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Ordering error flags cells immediately and blocks moving to Step 2
    const invalidMinExact = await page.evaluate(() => {
      const r0 = document.querySelector('#proto-body tr:nth-child(1)');
      return {
        minInvalid: r0.querySelector('td[data-col="minDose"]').classList.contains('is-invalid'),
        exactInvalid: r0.querySelector('td[data-col="exactDose"]').classList.contains('is-invalid'),
      };
    });
    assert.equal(invalidMinExact.minInvalid, true);
    assert.equal(invalidMinExact.exactInvalid, true);

    await page.click('#btn-to-operation');
    assert.equal(await page.evaluate(() => document.getElementById('panel-dose').hidden), true);
    assert.equal(await page.evaluate(() => document.getElementById('setup-status').hidden), false);

    // Fix minDose <= exactDose <= maxDose
    await page.evaluate(() => {
      const minEl = document.querySelector('#proto-body tr:nth-child(1) [data-field="minDose"]');
      minEl.value = '2';
      minEl.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await page.evaluate(() => document.getElementById('setup-status').hidden), true);

    // Add second drug via labtools-rows.js and verify focus lands on row 2 name
    await page.click('#add-drug-btn');
    const addedFocus = await page.evaluate(() => {
      const rows = document.querySelectorAll('#proto-body tr');
      return rows.length === 2 && document.activeElement === rows[1].querySelector('[data-field="name"]');
    });
    assert.equal(addedFocus, true);

    await page.evaluate(() => {
      const setVal = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const r1 = document.querySelector('#proto-body tr:nth-child(2)');
      setVal(r1.querySelector('[data-field="name"]'), 'Buprenorphine');
      setVal(r1.querySelector('[data-field="administrationRoute"]'), 'SC');
      const chk = r1.querySelector('[data-field="controlledSubstance"]');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
      setVal(r1.querySelector('[data-field="minDose"]'), '0.05');
      setVal(r1.querySelector('[data-field="exactDose"]'), '0.1');
      setVal(r1.querySelector('[data-field="maxDose"]'), '0.2');
      const amtSel = r1.querySelector('[data-field="amountUnitSelect"]');
      amtSel.value = 'mg';
      amtSel.dispatchEvent(new Event('change', { bubbles: true }));
      const wSel = r1.querySelector('[data-field="weightUnit"]');
      wSel.value = 'kg';
      wSel.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Reorder row 2 up and back down via labtools-rows.js
    await page.click('#proto-body tr:nth-child(2) [data-rows-action="up"]');
    assert.equal(
      await page.evaluate(() => document.querySelector('#proto-body tr:nth-child(1) [data-field="name"]').value),
      'Buprenorphine',
    );
    await page.click('#proto-body tr:nth-child(1) [data-rows-action="down"]');
    assert.equal(
      await page.evaluate(() => document.querySelector('#proto-body tr:nth-child(1) [data-field="amountUnitSelect"]').getAttribute('aria-label')),
      'Amount unit, Drug 1',
    );
    assert.equal(
      await page.evaluate(() => document.querySelector('#proto-body tr:nth-child(1) [data-field="name"]').value),
      'Meloxicam',
    );

    // Step 2: Dose calculation from body weight (25 g mouse)
    await page.click('#btn-to-operation');
    assert.equal(await page.evaluate(() => document.getElementById('panel-dose').hidden), false);

    await page.evaluate(() => {
      const w = document.getElementById('animalWeight');
      w.value = '25';
      w.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const calcView = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#results-list .dd-drug-card')];
      return {
        equiv: document.getElementById('dd-weight-equiv').textContent,
        cardCount: cards.length,
        card0Values: [...cards[0].querySelectorAll('.dd-dose-value')].map((el) => el.textContent.trim()),
        card1Values: [...cards[1].querySelectorAll('.dd-dose-value')].map((el) => el.textContent.trim()),
        card1Controlled: !!cards[1].querySelector('.lt-badge-red'),
      };
    });
    assert.equal(calcView.equiv, '25 g = 0.025 kg');
    assert.equal(calcView.cardCount, 2);
    assert.deepEqual(calcView.card0Values, ['0.05mg', '0.125mg', '0.25mg']);
    assert.deepEqual(calcView.card1Values, ['0.00125mg', '0.0025mg', '0.005mg']);
    assert.equal(calcView.card1Controlled, true);

    // Guardrail 1: actual amount > max (0.3 > 0.25) BLOCKS saving
    await page.evaluate(() => {
      const inp = document.querySelector('#results-list .dd-drug-card:nth-child(1) [data-row-id]');
      inp.value = '0.3';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const blockedState = await page.evaluate(() => ({
      cardBlocked: document.querySelector('#results-list .dd-drug-card:nth-child(1)').classList.contains('is-blocked'),
      alertText: document.querySelector('#results-list .dd-drug-card:nth-child(1) .lt-alert-danger')?.textContent || '',
      saveDisabled: document.getElementById('save-entry-btn').disabled,
    }));
    assert.equal(blockedState.cardBlocked, true);
    assert.match(blockedState.alertText, /exceeds the maximum dose/i);
    assert.equal(blockedState.saveDisabled, true);

    // Guardrail 2: >10% deviation from exact (0.15 vs 0.125 exact, <= 0.25 max) WARNS without blocking
    await page.evaluate(() => {
      const inp = document.querySelector('#results-list .dd-drug-card:nth-child(1) [data-row-id]');
      inp.value = '0.15';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const warnState = await page.evaluate(() => ({
      cardBlocked: document.querySelector('#results-list .dd-drug-card:nth-child(1)').classList.contains('is-blocked'),
      cardWarned: document.querySelector('#results-list .dd-drug-card:nth-child(1)').classList.contains('is-warned'),
      fieldMsg: document.querySelector('#results-list .dd-drug-card:nth-child(1) [data-actual-field] .lt-field-msg')?.textContent || '',
      warnText: document.querySelector('#results-list .dd-drug-card:nth-child(1) .lt-alert-warn')?.textContent || '',
      saveDisabled: document.getElementById('save-entry-btn').disabled,
    }));
    assert.equal(warnState.cardBlocked, false);
    assert.equal(warnState.cardWarned, true);
    assert.equal(warnState.fieldMsg, 'Differs >10% from planned exact dose — review before logging');
    assert.match(warnState.warnText, /20\.0% above planned exact dose/);
    assert.equal(warnState.saveDisabled, false);

    // Enter exact doses + Animal ID + Operator, save protocol from log panel, then log entry
    await page.evaluate(() => {
      const setVal = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.querySelector('#results-list .dd-drug-card:nth-child(1) [data-row-id]'), '0.125');
      setVal(document.querySelector('#results-list .dd-drug-card:nth-child(2) [data-row-id]'), '0.0025');
      setVal(document.getElementById('animalId'), 'M-001');
      setVal(document.getElementById('operatorName'), 'Ada');
      setVal(document.getElementById('operatorId'), 'OP-7');
    });

    // Draft is unsaved -> audit box requires saving protocol before logging
    assert.equal(await page.evaluate(() => document.getElementById('log-save-required').hidden), false);
    await page.click('#save-protocol-from-log-btn');
    await waitFor(page, () => document.getElementById('log-save-required').hidden === true);

    // Weight, animal ID, and actual amounts are preserved after saving from Step 2
    assert.equal(await page.evaluate(() => document.getElementById('animalId').value), 'M-001');
    await page.click('#save-entry-btn');
    await waitFor(page, () => document.querySelectorAll('#entries-body tr').length === 2);

    // Dirty draft audit-integrity protection: edit exactDose without saving -> cannot log under unmodified key
    await page.click('#btn-back-to-setup');
    await page.evaluate(() => {
      const ex = document.querySelector('#proto-body tr:nth-child(1) [data-field="exactDose"]');
      ex.value = '6';
      ex.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await page.evaluate(() => document.getElementById('dd-dirty-notice').hidden), false);
    await page.click('#btn-to-operation');

    await page.evaluate(() => {
      const setVal = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.getElementById('animalWeight'), '25');
      setVal(document.getElementById('animalId'), 'M-DIRTY');
      setVal(document.querySelector('#results-list .dd-drug-card:nth-child(1) [data-row-id]'), '0.15');
    });

    const dirtyAudit = await page.evaluate(() => ({
      auditHidden: document.getElementById('log-save-required').hidden,
      auditTitle: document.getElementById('log-save-required-title').textContent,
      exportDisabled: document.getElementById('export-entries-btn').disabled,
    }));
    assert.equal(dirtyAudit.auditHidden, false);
    assert.match(dirtyAudit.auditTitle, /Unsaved edits — logging blocked for audit integrity/);
    assert.equal(dirtyAudit.exportDisabled, true);

    await page.click('#save-entry-btn');
    const storedAfterDirtyAttempt = await page.evaluate(() => ({
      entryCount: JSON.parse(localStorage.getItem('labtools:drug-dosage:operation-entries:v1') || '[]').length,
      logStatus: document.getElementById('log-status').textContent,
    }));
    assert.equal(storedAfterDirtyAttempt.entryCount, 2, 'dirty draft must not log under unmodified protocol key');
    assert.match(storedAfterDirtyAttempt.logStatus, /unsaved edits/i);

    // Save changes to protocol from log bar -> logging & export re-enable
    await page.click('#save-protocol-from-log-btn');
    await waitFor(page, () => document.getElementById('log-save-required').hidden === true);

    // "Next animal" preserves weight unit and operator name/ID
    await page.click('#animalWeightUnit [data-value="kg"]');
    await page.evaluate(() => {
      const setVal = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.getElementById('animalWeight'), '0.03');
      setVal(document.getElementById('animalId'), 'M-TEMP');
    });
    await page.click('#next-animal-btn');
    const afterNextAnimal = await page.evaluate(() => ({
      animalId: document.getElementById('animalId').value,
      weight: document.getElementById('animalWeight').value,
      unit: document.querySelector('#animalWeightUnit .lt-segmented-btn.active')?.dataset.value,
      operatorName: document.getElementById('operatorName').value,
      operatorId: document.getElementById('operatorId').value,
    }));
    assert.equal(afterNextAnimal.animalId, '');
    assert.equal(afterNextAnimal.weight, '');
    assert.equal(afterNextAnimal.unit, 'kg');
    assert.equal(afterNextAnimal.operatorName, 'Ada');
    assert.equal(afterNextAnimal.operatorId, 'OP-7');

    // Log an entry with formula-injection characters to verify D-18 CSV guard + per-row delete
    await page.click('#animalWeightUnit [data-value="g"]');
    await page.evaluate(() => {
      const setVal = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.getElementById('animalWeight'), '25');
      setVal(document.getElementById('animalId'), '=M02');
      setVal(document.getElementById('operatorName'), '@Ada');
      setVal(document.querySelector('#results-list .dd-drug-card:nth-child(1) [data-row-id]'), '0.15');
      setVal(document.querySelector('#results-list .dd-drug-card:nth-child(2) [data-row-id]'), '0.0025');
    });
    await page.click('#save-entry-btn');
    await waitFor(page, () => document.querySelectorAll('#entries-body tr').length === 4);

    // Delete 1 entry -> drops to 3, Undo restores to 4, delete again -> 3
    await page.click('#entries-body tr:last-child [data-delete-entry]');
    await waitFor(page, () => document.querySelectorAll('#entries-body tr').length === 3);
    await waitFor(page, () => !!document.querySelector('.lt-toast .lt-toast-action'));
    await page.click('.lt-toast .lt-toast-action');
    await waitFor(page, () => document.querySelectorAll('#entries-body tr').length === 4);
    await page.click('#entries-body tr:last-child [data-delete-entry]');
    await waitFor(page, () => document.querySelectorAll('#entries-body tr').length === 3);

    // Export CSV and verify filename, 20 columns, and D-18 formula guard
    const csvExport = await page.evaluate(async () => {
      const origCreate = URL.createObjectURL;
      const origClick = HTMLAnchorElement.prototype.click;
      let capturedBlob = null;
      let downloadName = '';
      URL.createObjectURL = (b) => { capturedBlob = b; return origCreate.call(URL, b); };
      HTMLAnchorElement.prototype.click = function () { downloadName = this.download; };
      try {
        document.getElementById('export-entries-btn').click();
      } finally {
        URL.createObjectURL = origCreate;
        HTMLAnchorElement.prototype.click = origClick;
      }
      const text = capturedBlob ? await capturedBlob.text() : '';
      return {
        downloadName,
        rows: window.labtoolsParseCsv(text),
      };
    });
    assert.equal(csvExport.downloadName, 'drug-dosage-log-mouse-post-op.csv');
    assert.equal(csvExport.rows[0].length, 20);
    assert.equal(csvExport.rows[0][0], 'timestamp');
    assert.equal(csvExport.rows[0][19], 'drug_notes');
    const formulaRow = csvExport.rows.find((r) => r[3] === "'=M02");
    assert.ok(formulaRow, 'expected D-18 guarded animal_id "=M02');
    assert.equal(formulaRow[7], "'@Ada");

    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

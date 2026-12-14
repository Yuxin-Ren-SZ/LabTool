/**
 * Stain Timer e2e tests (DESIGN-DELIVERY §6.3):
 *   - Protocol row editing, add/remove/reorder via labtools-rows.js without focus loss
 *   - Deterministic timer run via advanceClock/runState hooks (pause exclusion, alarm, Paused (min) CSV)
 *   - Reload persistence (resumes active run & protocol with restore notice)
 *   - Leaving Run while running asks confirmation
 *   - BOM-tolerant header-based CSV protocol import
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, callHook, waitFor, feedFile } from './harness.mjs';

before(boot);
after(teardown);

async function resetClean(page) {
  const toolUrl = page.url().split('?')[0];
  const origin = new URL(toolUrl).origin;
  // Navigate off stain-timer first so its pagehide autosave flush cannot re-seed localStorage after clear().
  await page.goto(`${origin}/assets/css/labtools.css`, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(toolUrl, { waitUntil: 'load' });
  await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['stain-timer']));
}

test('stain-timer: protocol row editing, add, reorder, and delete preserve focus & undo', async () => {
  await withTool('stain-timer', async (page, errors) => {
    await resetClean(page);

    // Focus first row solution input, type at end, verify focus & caret stay on the exact input
    await page.evaluate(() => {
      const inp = document.querySelector('#proto-body tr:first-child [data-field="solution"]');
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    });
    await page.keyboard.type(' + PBS');

    const afterEdit = await page.evaluate(() => {
      const inp = document.querySelector('#proto-body tr:first-child [data-field="solution"]');
      return {
        sameEl: document.activeElement === inp,
        value: inp.value,
        caret: inp.selectionStart,
      };
    });
    assert.equal(afterEdit.sameEl, true, 'typing must not steal focus');
    assert.equal(afterEdit.value, 'Step A + PBS');
    assert.equal(afterEdit.caret, 'Step A + PBS'.length);

    // Add a step -> adds row 4 and focuses its solution input
    await page.click('#st-add-step');
    const afterAdd = await page.evaluate(() => {
      const rows = document.querySelectorAll('#proto-body tr');
      const lastSol = rows[rows.length - 1].querySelector('[data-field="solution"]');
      return { count: rows.length, focusedLast: document.activeElement === lastSol };
    });
    assert.equal(afterAdd.count, 4);
    assert.equal(afterAdd.focusedLast, true);

    await page.keyboard.type('Eosin');
    await page.evaluate(() => {
      const lastRow = document.querySelector('#proto-body tr:last-child');
      const sec = lastRow.querySelector('[data-field="durationSec"]');
      sec.value = '15';
      sec.dispatchEvent(new Event('input', { bubbles: true }));
      const slot = lastRow.querySelector('[data-field="slot"]');
      slot.value = '4';
      slot.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Reorder via up button on row 4 -> moves Eosin to index 2 and keeps focus on moved row's button
    await page.click('#proto-body tr:nth-child(4) [data-rows-action="up"]');
    const afterUp = await page.evaluate(() => {
      const movedUpBtn = document.querySelector('#proto-body tr:nth-child(3) [data-rows-action="up"]');
      return {
        solutions: window.__labtoolsTestHooks['stain-timer'].state().solutions,
        focusKept: document.activeElement === movedUpBtn,
      };
    });
    assert.deepEqual(afterUp.solutions, ['Step A + PBS', 'Step B', 'Eosin', 'Step C']);
    assert.equal(afterUp.focusKept, true);

    // Reorder via keyboard ArrowDown on the drag handle -> moves Eosin back to index 3 and keeps focus on handle
    await page.focus('#proto-body tr:nth-child(3) .lt-rows-handle');
    await page.keyboard.press('ArrowDown');
    const afterArrow = await page.evaluate(() => {
      const handle = document.querySelector('#proto-body tr:nth-child(4) .lt-rows-handle');
      return {
        solutions: window.__labtoolsTestHooks['stain-timer'].state().solutions,
        focusOnHandle: document.activeElement === handle,
      };
    });
    assert.deepEqual(afterArrow.solutions, ['Step A + PBS', 'Step B', 'Step C', 'Eosin']);
    assert.equal(afterArrow.focusOnHandle, true);

    // Remove row 4 -> count drops to 3, Undo toast restores it
    await page.click('#proto-body tr:nth-child(4) [data-rows-action="remove"]');
    assert.equal((await callHook(page, 'stain-timer', 'state')).stepCount, 3);
    await waitFor(page, () => !!document.querySelector('.lt-toast .lt-toast-action'));
    await page.click('.lt-toast .lt-toast-action');
    assert.equal((await callHook(page, 'stain-timer', 'state')).stepCount, 4);

    assert.deepEqual(errors, []);
  });
});

test('stain-timer: run timer with pause exclusion, alarm, completion, and Paused (min) CSV', async () => {
  await withTool('stain-timer', async (page, errors) => {
    await resetClean(page);
    await callHook(page, 'stain-timer', 'apply', {
      steps: [
        { solution: 'Fixative', durationMin: 1, durationSec: 0, slot: '1' },
        { solution: 'Wash PBS', durationMin: 0, durationSec: 30, slot: '2' },
      ],
    }, 'protocol');

    await page.click('#btn-run');
    await waitFor(page, () => !document.getElementById('panel-run').hidden);
    assert.equal(await page.evaluate(() => document.getElementById('btn-copy-results').disabled), true);

    // Start step 0 (60 s)
    await page.click('#btn-start');
    let rs = await callHook(page, 'stain-timer', 'runState');
    assert.equal(rs.status, 'running');
    assert.equal(rs.index, 0);

    // Advance 20 s -> ~40 s remaining (allowing a few ms of real wall-clock time)
    await callHook(page, 'stain-timer', 'advanceClock', 20000);
    rs = await callHook(page, 'stain-timer', 'runState');
    assert.ok(rs.remainingMs > 38000 && rs.remainingMs <= 40000, `expected ~40000 ms left, got ${rs.remainingMs}`);
    assert.equal(await page.evaluate(() => document.getElementById('countdown').textContent), '00:40');

    // Pause for 30 s — remaining time must stay frozen at paused value
    await page.click('#btn-pause');
    const pausedRemaining = (await callHook(page, 'stain-timer', 'runState')).remainingMs;
    await callHook(page, 'stain-timer', 'advanceClock', 30000);
    rs = await callHook(page, 'stain-timer', 'runState');
    assert.equal(rs.status, 'paused');
    assert.equal(rs.remainingMs, pausedRemaining);
    assert.equal(await page.evaluate(() => document.getElementById('countdown').classList.contains('is-paused')), true);

    // Resume -> pausedMs recorded as ~30_000 ms
    await page.click('#btn-pause');
    rs = await callHook(page, 'stain-timer', 'runState');
    assert.equal(rs.status, 'running');
    assert.ok(rs.results[0].pausedMs >= 30000 && rs.results[0].pausedMs < 32000, `expected ~30000 ms paused, got ${rs.results[0].pausedMs}`);

    // Advance 35 s -> <= 5 s left (last 10 s ending highlight)
    await callHook(page, 'stain-timer', 'advanceClock', 35000);
    const endingState = await page.evaluate(() => ({
      text: document.getElementById('countdown').textContent,
      ending: document.getElementById('countdown').classList.contains('is-ending'),
    }));
    assert.equal(endingState.text, '00:05');
    assert.equal(endingState.ending, true);

    // Advance 10 s -> step 0 completes, alarm rings, actualMs excludes pause (60_000 ms)
    await callHook(page, 'stain-timer', 'advanceClock', 10000);
    rs = await callHook(page, 'stain-timer', 'runState');
    assert.equal(rs.status, 'idle');
    assert.equal(rs.index, 1);
    assert.ok(rs.alarm && rs.alarm.index === 0);
    assert.equal(rs.results[0].actualMs, 60000);
    assert.ok(rs.results[0].pausedMs >= 30000 && rs.results[0].pausedMs < 32000);
    assert.equal(await page.evaluate(() => document.getElementById('st-alarm').hidden), false);

    // Acknowledge alarm
    await page.click('#btn-silence');
    rs = await callHook(page, 'stain-timer', 'runState');
    assert.equal(rs.alarm, null);
    assert.equal(await page.evaluate(() => document.getElementById('st-alarm').hidden), true);

    // Start & finish step 1 (30 s)
    await page.click('#btn-start');
    await callHook(page, 'stain-timer', 'advanceClock', 30000);
    rs = await callHook(page, 'stain-timer', 'runState');
    assert.equal(rs.status, 'done');
    await page.click('#btn-silence');

    // Results table + CSV export include Paused (min) column and pause-excluded actual duration
    const tableData = await page.evaluate(() => ({
      headers: [...document.querySelectorAll('#st-results-table thead th')].map((th) => th.textContent),
      row0: [...document.querySelectorAll('#st-results-table tbody tr:first-child td')].map((td) => td.textContent),
      copyDisabled: document.getElementById('btn-copy-results').disabled,
      exportDisabled: document.getElementById('btn-export-results').disabled,
    }));
    assert.equal(tableData.copyDisabled, false);
    assert.equal(tableData.exportDisabled, false);
    assert.deepEqual(tableData.headers, ['Step', 'Solution', 'Slot', 'Planned', 'Started', 'Actual', 'Paused', 'Note']);
    assert.equal(tableData.row0[1], 'Fixative');
    assert.equal(tableData.row0[5], '1:00');
    assert.equal(tableData.row0[6], '0:30');

    const exported = await page.evaluate(async () => {
      const origCreate = URL.createObjectURL;
      const origClick = HTMLAnchorElement.prototype.click;
      let capturedBlob = null;
      let downloadName = '';
      URL.createObjectURL = (b) => { capturedBlob = b; return origCreate.call(URL, b); };
      HTMLAnchorElement.prototype.click = function () { downloadName = this.download; };
      try {
        document.getElementById('btn-export-results').click();
      } finally {
        URL.createObjectURL = origCreate;
        HTMLAnchorElement.prototype.click = origClick;
      }
      return { downloadName, text: capturedBlob ? await capturedBlob.text() : '' };
    });
    assert.equal(exported.downloadName, 'stain-results.csv');
    const lines = exported.text.trim().split('\n');
    assert.equal(lines[0], 'Step,Solution,Duration Min,Duration Sec,Slot,Started At,Actual Duration (min),Paused (min)');
    assert.ok(lines[1].endsWith(',1.00,0.50'), `expected actual 1.00 and paused 0.50, got: ${lines[1]}`);

    assert.deepEqual(errors, []);
  });
});

test('stain-timer: reload resumes active run and restores protocol with restore notice', async () => {
  await withTool('stain-timer', async (page, errors) => {
    await resetClean(page);
    await callHook(page, 'stain-timer', 'apply', {
      steps: [
        { solution: 'Xylene I', durationMin: 3, durationSec: 0, slot: '1' },
        { solution: 'EtOH 100%', durationMin: 2, durationSec: 0, slot: '2' },
      ],
    }, 'protocol');

    await page.click('#btn-run');
    await waitFor(page, () => !document.getElementById('panel-run').hidden);
    assert.equal(await page.evaluate(() => document.getElementById('btn-copy-results').disabled), true);
    await page.click('#btn-start');
    await waitFor(page, () => {
      const raw = localStorage.getItem('labtools:stain-timer:session:v1');
      return raw && JSON.parse(raw).state?.run?.status === 'running';
    });

    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['stain-timer']) &&
      !document.getElementById('panel-run').hidden);

    const restored = await page.evaluate(() => ({
      noticeText: document.querySelector('#main > .lt-restore')?.textContent || '',
      runVisible: !document.getElementById('panel-run').hidden,
      runTabSelected: document.getElementById('tab-run').getAttribute('aria-selected'),
      storedView: JSON.parse(localStorage.getItem('labtools:stain-timer:session:v1') || '{}').state?.view,
      solutionText: document.getElementById('step-solution').textContent,
      state: window.__labtoolsTestHooks['stain-timer'].state(),
      runState: window.__labtoolsTestHooks['stain-timer'].runState(),
    }));

    assert.match(restored.noticeText, /Restored your protocol and the run in progress/);
    assert.equal(restored.runVisible, true);
    assert.equal(restored.runTabSelected, 'true');
    assert.equal(restored.storedView, 'run');
    assert.equal(restored.solutionText, 'Xylene I');
    assert.deepEqual(restored.state.solutions, ['Xylene I', 'EtOH 100%']);
    assert.equal(restored.runState.status, 'running');

    assert.deepEqual(errors, []);
  });
});

test('stain-timer: leaving Run while running asks confirmation', async () => {
  await withTool('stain-timer', async (page, errors) => {
    await resetClean(page);
    await page.click('#btn-run');
    await waitFor(page, () => !document.getElementById('panel-run').hidden);
    assert.equal(await page.evaluate(() => document.getElementById('btn-copy-results').disabled), true);
    await page.click('#btn-start');

    // Try switching to Protocol tab while running -> dialog appears, stay on Run
    await page.click('#tab-protocol');
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    const dlgInfo = await page.evaluate(() => ({
      title: document.querySelector('dialog.lt-dialog .lt-dialog-title')?.textContent,
      runVisible: !document.getElementById('panel-run').hidden,
    }));
    assert.equal(dlgInfo.title, 'Leave the run?');
    assert.equal(dlgInfo.runVisible, true);

    // Cancel -> remains on Run
    await page.click('dialog.lt-dialog button[type="button"]');
    await waitFor(page, () => !document.querySelector('dialog.lt-dialog'));
    assert.equal(await page.evaluate(() => document.getElementById('panel-run').hidden), false);

    // Click Protocol tab again and confirm -> switches to Protocol while timer keeps running
    await page.click('#tab-protocol');
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.click('dialog.lt-dialog button[type="submit"]');
    await waitFor(page, () => !document.getElementById('panel-protocol').hidden);
    const afterLeave = await page.evaluate(() => ({
      protocolVisible: !document.getElementById('panel-protocol').hidden,
      runStatus: window.__labtoolsTestHooks['stain-timer'].runState().status,
    }));
    assert.equal(afterLeave.protocolVisible, true);
    assert.equal(afterLeave.runStatus, 'running');

    assert.deepEqual(errors, []);
  });
});

test('stain-timer: BOM-tolerant header-based CSV protocol import', async () => {
  await withTool('stain-timer', async (page, errors) => {
    await resetClean(page);
    const csv = '\uFEFFSlot;Sec;Reagent;Minutes\r\n3;15;"Wash, PBS";1\r\n1;45;Hematoxylin;2\r\n';
    await feedFile(page, '#import-input', 'ihc-protocol.csv', csv, 'text/csv');

    await waitFor(page, () => {
      const s = window.__labtoolsTestHooks['stain-timer'].state();
      return s.stepCount === 2 && s.solutions[0] === 'Wash, PBS';
    });

    const out = await page.evaluate(() => ({
      payload: window.__labtoolsTestHooks['stain-timer'].serialize(),
      errHidden: document.getElementById('st-import-error').hidden,
    }));
    assert.equal(out.errHidden, true);
    assert.deepEqual(out.payload.steps, [
      { solution: 'Wash, PBS', durationMin: 1, durationSec: 15, slot: '3' },
      { solution: 'Hematoxylin', durationMin: 2, durationSec: 45, slot: '1' },
    ]);

    assert.deepEqual(errors, []);
  });
});

test('stain-timer: built-in protocols are seeded once, deletable, restorable, and show step notes', async () => {
  await withTool('stain-timer', async (page, errors) => {
    await resetClean(page);
    const HE = 'H&E — paraffin';
    const libraryNames = () => page.evaluate(() => Array.from(document.querySelectorAll('#st-library-select option'))
      .map((o) => o.value).filter((v) => v.indexOf('saved:') === 0).map((v) => v.slice(6)));

    // Fresh browser: every built-in is in the saved list; nothing to restore
    const expected = await page.evaluate(() => STAIN_BUILTIN_PROTOCOLS.map((p) => p.name));
    assert.ok(expected.length >= 17);
    assert.deepEqual((await libraryNames()).slice().sort(), expected.slice().sort());
    assert.equal(await page.evaluate(() => document.getElementById('st-library-restore').hidden), true);

    // Load H&E: steps and notes go into the editor; the Workbench payload carries notes
    await page.evaluate((name) => {
      const sel = document.getElementById('st-library-select');
      sel.value = 'saved:' + name;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, HE);
    await waitFor(page, () => window.__labtoolsTestHooks['stain-timer'].state().solutions[0] === 'Xylene 1');
    const loaded = await page.evaluate(() => ({
      payload: window.__labtoolsTestHooks['stain-timer'].serialize(),
      noteInput: document.querySelector('#proto-body tr:first-child [data-field="note"]').value,
    }));
    assert.equal(loaded.noteInput, 'Paraffin sections. Work in a fume hood.');
    assert.equal(loaded.payload.steps[0].note, 'Paraffin sections. Work in a fume hood.');
    assert.equal('note' in loaded.payload.steps[1], false, 'empty notes are left out of the payload');

    // Run screen shows the current step's note; it hides for a step without one
    await page.click('#btn-run');
    await waitFor(page, () => !document.getElementById('panel-run').hidden);
    const runNote = await page.evaluate(() => ({
      text: document.getElementById('step-note').textContent,
      hidden: document.getElementById('step-note').hidden,
    }));
    assert.deepEqual(runNote, { text: 'Paraffin sections. Work in a fume hood.', hidden: false });
    await page.click('#btn-start');
    await page.click('#btn-start'); // Next step → step 2 (no note)
    await waitFor(page, () => window.__labtoolsTestHooks['stain-timer'].runState().index === 1);
    assert.equal(await page.evaluate(() => document.getElementById('step-note').hidden), true);
    await page.click('#btn-reset-timer');
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.click('dialog.lt-dialog button[type="submit"]');
    await waitFor(page, () => !document.querySelector('dialog.lt-dialog'));
    await page.click('#tab-protocol');
    await waitFor(page, () => !document.getElementById('panel-protocol').hidden);

    // Delete H&E (a regular saved protocol now); it stays deleted after a reload
    await page.evaluate((name) => { document.getElementById('st-library-select').value = 'saved:' + name; }, HE);
    await page.click('#st-library-delete');
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.click('dialog.lt-dialog button[type="submit"]');
    await waitFor(page, (name) => !Array.from(document.querySelectorAll('#st-library-select option')).some((o) => o.value === 'saved:' + name), HE);
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['stain-timer']));
    assert.equal((await libraryNames()).includes(HE), false, 'a deleted built-in is not seeded again');

    // Restore built-ins brings it back
    const restore = await page.evaluate(() => ({
      hidden: document.getElementById('st-library-restore').hidden,
      text: document.getElementById('st-library-restore').textContent,
    }));
    assert.deepEqual(restore, { hidden: false, text: 'Restore built-ins (1)' });
    await page.click('#st-library-restore');
    await waitFor(page, () => document.getElementById('st-library-restore').hidden);
    assert.equal((await libraryNames()).includes(HE), true);

    assert.deepEqual(errors, []);
  });
});

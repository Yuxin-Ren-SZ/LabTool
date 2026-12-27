/**
 * Centrifuge Calculator flows (D-28).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, callHook, waitFor } from './harness.mjs';

const ID = 'centrifuge-calc';
const SESSION = 'labtools:centrifuge-calc:session:v1';

before(boot);
after(teardown);

const type = (page, values) => page.evaluate((vals) => {
  for (const [id, v] of Object.entries(vals)) {
    const el = document.getElementById(id);
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}, values);
const pick = (page, group, value) => page.click(`#${group} [data-value="${value}"]`);
const read = (page) => page.evaluate(() => {
  const t = (id) => document.getElementById(id).textContent;
  return {
    hero: `${t('cf-hero-value')} ${t('cf-hero-unit')}`.trim(), sub: t('cf-hero-sub'), warnings: t('cf-warnings'),
    rcf: t('cf-out-rcf'), hz: t('cf-out-hz'), bad: document.getElementById('cf-hero').classList.contains('is-bad'),
    copy: !document.getElementById('cf-copy-btn').disabled,
  };
});
const ready = (page) => waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['centrifuge-calc']));
/** Empty storage, reloaded (saved rotors live in memory too), wide enough that the result dock covers no field. */
const fresh = async (page) => {
  await page.setViewport({ width: 1280, height: 900 });
  await callHook(page, ID, 'reset');
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await ready(page);
};

test('centrifuge: × g → RPM and back, steps, units, and speed units without a radius', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    await type(page, { 'cf-value': '300' });
    assert.deepEqual(await read(page), { hero: '—', sub: 'Enter the rotor radius.', warnings: '', rcf: '—', hz: '—', bad: false, copy: false });
    await type(page, { 'cf-radius': '168' });
    assert.equal((await read(page)).hero, '1,264 RPM');
    await pick(page, 'cf-step', '100');
    let r = await read(page);
    assert.equal(r.hero, '1,300 RPM');
    assert.equal(r.sub, 'Gives 317 × g at 168 mm');
    assert.match(r.warnings, /\+5\.8%/);
    await pick(page, 'cf-unit', 'rpm');
    await type(page, { 'cf-value': '4,000', 'cf-radius': '16.8' });
    await pick(page, 'cf-radius-unit', 'cm');
    r = await read(page);
    assert.equal(r.hero, '3,006 × g');
    assert.equal(r.hz, '66.7');
    await type(page, { 'cf-radius': '' });
    r = await read(page);
    assert.deepEqual([r.hero, r.hz, r.copy], ['—', '66.7', false]);
    assert.deepEqual(errors, []);
  });
});

test('centrifuge: maximum speed and invalid fields', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    await type(page, { 'cf-value': '5000', 'cf-radius': '168', 'cf-max': '4000' });
    let r = await read(page);
    assert.ok(r.bad);
    assert.equal(await page.evaluate(() => document.getElementById('cf-hero-label').textContent), 'Would need');
    assert.match(r.warnings, /maximum is 4,000 RPM \(3,006 × g\)/);
    await type(page, { 'cf-max': 'abc' });
    r = await read(page);
    assert.deepEqual([r.hero, r.sub, r.bad], ['—', 'Correct the maximum speed, or clear it.', false]);
    await type(page, { 'cf-max': '', 'cf-value': '-3', 'cf-radius': '1680' });
    assert.deepEqual(await page.evaluate(() => [document.getElementById('cf-value-field').classList.contains('is-invalid'),
      document.getElementById('cf-radius-field').classList.contains('is-warning')]), [true, true]);
    assert.deepEqual(errors, []);
  });
});

const names = (page) => page.evaluate(() => ['cf-centrifuge', 'cf-rotor', 'cf-radius', 'cf-max'].map((id) => document.getElementById(id).value));
const status = (page) => page.evaluate(() => document.getElementById('cf-rotor-status').textContent);
/** Replace a field's text with real key presses, then leave it. */
const retype = async (page, id, text) => {
  await page.click('#' + id, { clickCount: 3 });
  await page.keyboard.press('Backspace');
  if (text) await page.type('#' + id, text);
  await page.keyboard.press('Tab');
};
const save = async (page, centrifuge, rotor, radius, max) => {
  await retype(page, 'cf-centrifuge', centrifuge);
  await retype(page, 'cf-rotor', rotor);
  await retype(page, 'cf-radius', radius);
  await retype(page, 'cf-max', max);
  await page.click('#cf-rotor-save');
};
/** Open a dropdown and return its groups. */
const options = async (page, id) => {
  await page.click('#' + id);
  return page.evaluate((i) => [...document.getElementById(i + '-list').children].map((g) =>
    [g.getAttribute('aria-label') || '', [...g.querySelectorAll('[role="option"]')].map((o) => o.textContent)]), id);
};
const choose = async (page, id, name) => {
  await options(page, id);
  await page.click(`#${id}-list [data-name="${name}"]`);
};

test('centrifuge: type names, save without a dialog; dropdowns follow the pairing both ways', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    await type(page, { 'cf-value': '300' });
    await page.click('#cf-rotor-save');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'cf-centrifuge', 'asks for the missing name');
    await save(page, 'Big', 'Swing', '168', '4000');
    assert.equal(await page.$('dialog[open]'), null);
    assert.equal(await status(page), 'Saved.');
    await save(page, 'Big', 'Fixed', '90', '12000');
    // a known rotor in a new centrifuge brings its radius, not the other maximum
    await retype(page, 'cf-centrifuge', 'Small');
    await retype(page, 'cf-rotor', 'swing');
    assert.deepEqual(await names(page), ['Small', 'swing', '168', '']);
    assert.match(await status(page), /Not saved for this centrifuge/);
    await retype(page, 'cf-max', '3000');
    await page.click('#cf-rotor-save');
    assert.equal(await status(page), 'Saved.');

    assert.deepEqual(await options(page, 'cf-rotor'), [['Fits Small', ['Swing']], ['Not saved for Small', ['Fixed']]]);
    await page.click('#cf-rotor-list [data-name="Fixed"]');
    assert.deepEqual(await names(page), ['Big', 'Fixed', '90', '12000'], 'moves to the only centrifuge that fits');
    assert.deepEqual(await options(page, 'cf-centrifuge'), [['Fits Fixed', ['Big']], ['Not saved for Fixed', ['Small']]]);
    await page.click('#cf-centrifuge-list [data-name="Small"]');
    assert.deepEqual(await names(page), ['Small', 'Swing', '168', '3000']);
    await choose(page, 'cf-centrifuge', 'Big');
    assert.deepEqual(await names(page), ['Big', 'Swing', '168', '4000'], 'maximum follows the centrifuge');
    // keyboard
    await page.click('#cf-rotor');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal((await names(page))[1], 'Fixed');
    // a new name does not inherit another rotor's values
    await retype(page, 'cf-rotor', 'Brand new');
    assert.deepEqual(await names(page), ['Big', 'Brand new', '', '']);
    assert.deepEqual(errors, []);
  });
});

test('centrifuge: typed values survive naming; changes are confirmed; reload, delete, undo, Reset', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    await type(page, { 'cf-value': '300', 'cf-radius': '168' });
    await retype(page, 'cf-centrifuge', 'Big');
    await retype(page, 'cf-rotor', 'Swing');
    await page.click('#cf-rotor-save');
    assert.deepEqual(await names(page), ['Big', 'Swing', '168', '']);
    const saved = async () => (await callHook(page, ID, 'state')).rotors;
    assert.equal((await saved()).length, 1);

    await retype(page, 'cf-radius', '170');
    assert.match(await status(page), /Differs from the saved values \(168 mm/);
    await page.click('#cf-rotor-save');
    await page.waitForSelector('dialog[open]');
    await page.keyboard.press('Escape');
    await waitFor(page, () => !document.querySelector('dialog[open]'));
    assert.equal((await saved())[0].radius, '168', 'cancel keeps the saved radius');

    await choose(page, 'cf-rotor', 'Swing');
    await waitFor(page, (k) => (JSON.parse(localStorage.getItem(k)) || { state: {} }).state.radius === '168', SESSION);
    await page.reload({ waitUntil: 'load' });
    await ready(page);
    assert.deepEqual(await names(page), ['Big', 'Swing', '168', '']);
    assert.equal(await status(page), 'Saved.');
    assert.equal((await read(page)).hero, '1,264 RPM');
    assert.ok(await page.$('#cf-notices .lt-restore'));

    await page.click('#cf-rotor-delete');
    assert.equal((await saved()).length, 0);
    await page.waitForSelector('.lt-toast button');
    await page.evaluate(() => [...document.querySelectorAll('.lt-toast button')].find((b) => b.textContent === 'Undo').click());
    assert.deepEqual(await names(page), ['Big', 'Swing', '168', '']);

    await callHook(page, ID, 'reset');
    assert.deepEqual(await names(page), ['', '', '', '']);
    assert.equal((await saved()).length, 1);
    assert.deepEqual(errors, []);
  });
});

test('centrifuge: no horizontal page scroll at 360 px', async () => {
  await withTool(ID, async (page) => {
    await fresh(page);
    await page.setViewport({ width: 360, height: 800 });
    await type(page, { 'cf-value': '150000', 'cf-radius': '80' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    // an open list is not hidden behind the result dock
    await type(page, { 'cf-centrifuge': 'Big', 'cf-rotor': 'Swing' });
    await page.evaluate(() => { document.getElementById('cf-rotor-save').click(); document.getElementById('cf-rotor').click(); });
    assert.equal(await page.evaluate(() => {
      const r = document.querySelector('#cf-rotor-list [role="option"]').getBoundingClientRect();
      return document.elementFromPoint(r.left + 20, r.top + r.height / 2).textContent;
    }), 'Swing');
  });
});

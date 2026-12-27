/**
 * Buffer Recipes flows (D-30).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, callHook, waitFor } from './harness.mjs';

const ID = 'buffer-recipes';

before(boot);
after(teardown);

const ready = (page) => waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['buffer-recipes']));
const reload = async (page) => { await page.reload({ waitUntil: 'load' }); await ready(page); };
const fresh = async (page, width = 1280) => {
  await page.setViewport({ width, height: 900 });
  await callHook(page, ID, 'reset');
  await page.evaluate(() => localStorage.clear());
  await reload(page);
};
const text = (page, id) => page.$eval(`#${id}`, (e) => e.textContent);
const items = (page) => page.$$eval('.br-item-name', (l) => l.map((e) => e.textContent));
const hidden = (page, id) => page.$eval(`#${id}`, (e) => e.offsetParent === null);
const open = async (page, id) => { await page.click(`.br-item[data-id="${id}"]`); await waitFor(page, () => !document.getElementById('br-recipe').hidden); };
const choose = (page, key, value) => page.select(`[data-key="${key}"] select`, value);
const amounts = (page) => page.$$eval('#br-rows tr', (l) => l.map((tr) => [tr.querySelector('th').firstChild.textContent, tr.lastChild.textContent]));

test('buffer: typing anywhere filters live; Enter opens; the source link shows', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    const n = (await items(page)).length;
    assert.ok(n > 40);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.type('tbs');
    assert.equal(await page.$eval('#br-search', (e) => e.value), 'tbs');
    assert.deepEqual((await items(page)).slice(0, 2), ['TBS', 'TBS-T']);
    await page.keyboard.press('Enter');
    assert.equal(await text(page, 'br-name'), 'TBS');
    const a = await page.$eval('#br-source a', (e) => [e.href, e.target, e.rel, e.offsetParent !== null]);
    assert.match(a[0], /^https:\/\/www\.sigmaaldrich\.com\//);
    assert.deepEqual(a.slice(1), ['_blank', 'noopener noreferrer', true]);
    // focus is on the title now: typing starts a new search
    await page.keyboard.type('zzzz');
    assert.match(await text(page, 'br-count'), /No recipe matches/);
    await page.keyboard.press('Escape');
    assert.equal((await items(page)).length, n);
    await page.select('#br-cat', 'media');
    assert.deepEqual((await items(page))[0], 'LB medium');
    await open(page, 'lb');
    await page.click('#br-tags .br-tag');
    assert.equal(await page.$eval('#br-search', (e) => e.value), 'bacteria');
    assert.deepEqual(errors, []);
  });
});

test('buffer: the recipe is final only after the reagents are chosen; choices are remembered', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    await open(page, 'pbs');
    assert.match(await text(page, 'br-status'), /select what you have for Na₂HPO₄/);
    assert.equal(await hidden(page, 'br-method'), true);
    assert.equal(await page.$eval('#br-print-btn', (e) => e.disabled), true);
    assert.deepEqual(await page.$$eval('#br-volume-unit [aria-checked="true"]', (l) => l.map((e) => e.dataset.value)), ['L']);
    await choose(page, 'na2hpo4', '7h2o');
    assert.equal(await text(page, 'br-status'), '');
    assert.equal(await hidden(page, 'br-method'), false);
    assert.deepEqual(await amounts(page), [['NaCl', '8.01 g'], ['KCl', '201 mg'], ['Na₂HPO₄', '2.68 g'], ['KH₂PO₄', '245 mg'], ['Water', 'to 1.00 L']]);
    await page.click('#br-strength [data-value="10"]');
    await page.evaluate(() => { const v = document.getElementById('br-volume'); v.value = '500'; v.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('#br-volume-unit [data-value="mL"]');
    assert.equal((await amounts(page))[0][1], '40.03 g');
    assert.match(await text(page, 'br-final-sub'), /10× PBS, 500 mL/);
    // the bottle is remembered for the next recipe
    await open(page, 'dpbs');
    assert.equal(await page.$eval('[data-key="na2hpo4"] select', (e) => e.value), '7h2o');
    assert.match(await page.$eval('[data-key="na2hpo4"]', (e) => e.textContent), /Your last choice/);
    // and the session survives a reload
    await waitFor(page, () => /"dpbs"/.test(localStorage.getItem('labtools:buffer-recipes:session:v1') || ''));
    await reload(page);
    assert.equal(await text(page, 'br-name'), 'DPBS');
    await open(page, 'pbs');
    assert.equal((await amounts(page))[0][1], '40.03 g');
    assert.deepEqual(errors, []);
  });
});

test('buffer: base recipe, own stock, usual reagents, bad volume, bench sheet', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    await open(page, 'pbst');
    await choose(page, 'base:pbs', 'scratch');
    assert.ok(await page.$('[data-key="base:pbs/na2hpo4"]'));
    await page.click('#br-usual-btn');
    assert.equal(await text(page, 'br-status'), '');
    assert.equal(await hidden(page, 'br-usual-btn'), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('labtools:buffer-recipes:shelf:v1').includes('na2hpo4')), false, 'filled-in reagents are not remembered');
    await choose(page, 'tween', 'custom');
    await page.keyboard.type('20');
    assert.equal(await page.$eval('[data-key="tween"] .br-amount', (e) => e.textContent), '5.00 mL');
    assert.equal(await page.evaluate(() => document.activeElement.value), '20', 'typing a stock keeps the focus');
    // a stock that is too weak is explained in its own row
    await page.$eval('[data-key="tween"] input', (e) => { e.value = '0.01'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.match(await page.$eval('[data-key="tween"] .br-msgs', (e) => e.textContent), /weaker than the final concentration/);
    assert.match(await text(page, 'br-status'), /marked in red/);
    await page.$eval('[data-key="tween"] input', (e) => { e.value = '20'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => { window.print = () => {}; });
    await page.click('#br-print-btn');
    assert.match(await text(page, 'br-sheet'), /PBS-T.*Source: Abcam.*https:\/\/www\.abcam\.com.*20% v\/v stock.*5\.00 mL.*Made by/s);
    await page.evaluate(() => { const v = document.getElementById('br-volume'); v.value = 'abc'; v.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await text(page, 'br-volume-msg'), 'Enter a number above 0.');
    assert.equal(await page.$eval('#br-copy-btn', (e) => e.disabled), true);
    assert.deepEqual(errors, []);
  });
});

test('buffer: create, edit, duplicate, delete with undo', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    const set = (vals) => page.evaluate((v) => {
      for (const [sel, value] of Object.entries(v)) { const e = document.querySelector(sel); e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })); }
    }, vals);
    await page.click('#br-new-btn');
    await page.click('#br-e-save');
    assert.match(await text(page, 'br-e-errors'), /Enter a recipe name/);
    await set({ '#br-e-name': 'PBS', '#br-e-rows input': 'nacl', '#br-e-rows input[inputmode]': '100' });
    await page.click('#br-e-save');
    assert.match(await text(page, 'br-e-errors'), /already has this name/);
    await set({ '#br-e-name': '<b>Lab saline</b>', '#br-e-tags': 'wash, mine', '#br-e-url': 'https://example.org/p' });
    await page.click('#br-e-save');
    assert.equal(await text(page, 'br-name'), '<b>Lab saline</b>');
    assert.equal((await amounts(page))[0][1], '5.84 g');
    assert.equal((await items(page))[0], '<b>Lab saline</b>');
    await reload(page);
    assert.equal(await text(page, 'br-name'), '<b>Lab saline</b>');
    await page.click('#br-edit-btn');
    await set({ '#br-e-rows input[inputmode]': '200' });
    await page.click('#br-e-save');
    assert.equal((await amounts(page))[0][1], '11.69 g');
    await page.click('#br-delete-btn');
    assert.equal((await callHook(page, ID, 'state')).custom.length, 0);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Undo').click());
    await waitFor(page, () => window.__labtoolsTestHooks['buffer-recipes'].state().custom.length === 1);
    await open(page, 'ripa');
    await page.click('#br-duplicate-btn');
    await page.click('#br-e-save');
    assert.equal(await text(page, 'br-name'), 'RIPA buffer (copy)');
    assert.match(await text(page, 'br-source'), /Based on Abcam/);
    assert.deepEqual(errors, []);
  });
});

test('buffer: the index fills the page, then becomes a rail beside the recipe', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page);
    const width = () => page.$eval('.br-finder', (e) => e.getBoundingClientRect().width);
    assert.ok(await width() > 900);
    assert.equal(await hidden(page, 'br-detail'), true);
    await open(page, 'ripa');
    assert.ok(await width() < 320);
    assert.equal(await text(page, 'br-ph'), '8.0');
    // typing on a wide screen searches the rail and keeps the recipe open
    await page.keyboard.type('tae');
    assert.equal(await hidden(page, 'br-recipe'), false);
    await page.keyboard.press('Enter');
    assert.equal(await text(page, 'br-ph'), 'Do not adjust');
    await page.click('#br-browse');
    await waitFor(page, () => document.getElementById('br-detail').offsetParent === null);
    assert.equal(await page.$eval('#br-search', (e) => e.value), '');
    assert.ok((await items(page)).length > 40);
    assert.deepEqual(errors, []);
  });
});

test('buffer: phone shows one pane at a time and never scrolls sideways', async () => {
  await withTool(ID, async (page, errors) => {
    await fresh(page, 360);
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(await wide() <= 360);
    await open(page, 'laemmli');
    assert.equal(await hidden(page, 'br-list'), true);
    assert.ok(await wide() <= 360);
    await page.click('#br-usual-btn');
    await choose(page, 'tris', 'hcl');
    assert.ok(await page.$$eval('.br-amount', (l) => l.every((e) => e.getBoundingClientRect().right <= 360)), 'amounts stay on screen');
    assert.ok(await page.$$eval('.br-ing', (l) => l.every((e) => e.getBoundingClientRect().height < 60)), 'names are not squeezed by long notes');
    assert.ok(await page.$eval('.br-table', (e) => e.scrollWidth <= e.parentNode.clientWidth), 'the table does not scroll sideways');
    await page.click('#br-duplicate-btn');
    assert.ok(await wide() <= 360);
    await page.click('#br-e-cancel');
    await page.click('#br-back');
    assert.equal(await hidden(page, 'br-list'), false);
    assert.deepEqual(errors, []);
  });
});

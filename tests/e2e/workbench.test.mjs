/**
 * Workbench flows — exercised against the REAL in-browser IndexedDB workbench
 * (not the node vm shim used by tests/unit/workbench-model.test.mjs), so the
 * actual storage + strict-validation path is covered.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, waitFor } from './harness.mjs';

before(boot);
after(teardown);

// The workbench is auto-injected on every tool page; use one as the host.
const HOST = 'microplate-layout-planner';

async function clean(page) {
  await page.evaluate(async () => { try { await window.workbench.clear(); } catch {} });
}

test('workbench: put / findByName / getByType / remove', async () => {
  await withTool(HOST, async (page) => {
    await clean(page);
    const result = await page.evaluate(async () => {
      const id = await window.workbench.put('generic', 'crud-item', { hello: 'world' }, {}, 'e2e');
      const found = await window.workbench.findByName('crud-item');
      const byType = await window.workbench.getByType('generic');
      await window.workbench.remove(id);
      const after = await window.workbench.findByName('crud-item');
      return { id, foundId: found && found.id, byType: byType.length, removed: after === null };
    });
    assert.equal(result.foundId, result.id);
    assert.ok(result.byType >= 1);
    assert.ok(result.removed);
  });
});

test('workbench: export → clear → import round-trip', async () => {
  await withTool(HOST, async (page) => {
    await clean(page);
    const result = await page.evaluate(async () => {
      await window.workbench.put('generic', 'export-item', { n: 42 }, {}, 'e2e');
      const json = await window.workbench.exportJSON();
      const exported = JSON.parse(json).items.length;
      await window.workbench.clear();
      const emptyBefore = (await window.workbench.getAll()).length;
      const imp = await window.workbench.importJSON(json);
      const restored = await window.workbench.findByName('export-item');
      await window.workbench.clear();
      return { exported, emptyBefore, imported: imp.imported, restored: !!restored };
    });
    assert.ok(result.exported > 0);
    assert.equal(result.emptyBefore, 0);
    assert.ok(result.imported > 0);
    assert.ok(result.restored);
  });
});

test('workbench: strict put() rejects invalid, accepts valid', async () => {
  await withTool(HOST, async (page) => {
    await clean(page);
    const result = await page.evaluate(async () => {
      const rejected = await window.workbench
        .put('protocol', 'bad', { steps: [{ solution: 'X' }] })
        .then(() => null, (e) => e.message);
      const acceptedId = await window.workbench
        .put('protocol', 'good', { steps: [{ solution: 'Fix', durationMin: 10, durationSec: 0, slot: '1' }] })
        .then((id) => id, () => null);
      if (acceptedId) await window.workbench.remove(acceptedId);
      return { rejected, accepted: !!acceptedId };
    });
    assert.match(result.rejected || '', /schema violation/, 'invalid payload must be rejected');
    assert.ok(result.accepted, 'valid payload must be accepted');
  });
});

// ── Compatibility with databases created by earlier deployed versions ───────
// The shared-layer v2 site (live Aug–Dec 2026) upgraded `labtools-workbench`
// to version 2 and added a `records` store. Opening at version 1 would fail
// with VersionError for every returning user (BRANCH-COMPARISON §3.1).

async function seedLegacyDb(page, version) {
  return page.evaluate(async (version) => {
    const del = () => new Promise((res, rej) => {
      const r = indexedDB.deleteDatabase('labtools-workbench');
      r.onsuccess = () => res(); r.onerror = () => rej(r.error); r.onblocked = () => res();
    });
    await del();
    await new Promise((res, rej) => {
      const req = indexedDB.open('labtools-workbench', version);
      req.onupgradeneeded = () => {
        const db = req.result;
        const items = db.createObjectStore('items', { keyPath: 'id' });
        ['type', 'label', 'timestamp'].forEach((k) => items.createIndex(k, k));
        const records = db.createObjectStore('records', { keyPath: 'id' });
        ['kind', 'tool', 'contract', 'label', 'updatedAt'].forEach((k) => records.createIndex(k, k));
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('items', 'readwrite');
        const now = Date.now();
        tx.objectStore('items').put({ id: 'old-artifact', type: 'artifact', label: 'Old snapshot',
          data: { schemaVersion: 1, tool: 'cell-count', params: { dilution: 2 } }, metadata: {},
          tool: 'cell-count', timestamp: now - 1000 });
        tx.objectStore('items').put({ id: 'old-generic', type: 'generic', label: 'Old note',
          data: { n: 1 }, metadata: {}, tool: '', timestamp: now });
        tx.oncomplete = () => { db.close(); res(); };
        tx.onerror = () => rej(tx.error);
      };
      req.onerror = () => rej(req.error);
    });
  }, version);
}

for (const version of [2, 3]) {
  test(`workbench: opens a version-${version} database left by an earlier deploy and keeps its items`, async () => {
    await withTool(HOST, async (page) => {
      await seedLegacyDb(page, version);
      const result = await page.evaluate(async () => {
        const before = await window.workbench.getAll();
        const id = await window.workbench.put('generic', 'new-after-upgrade', { ok: true }, {}, 'e2e');
        const after = await window.workbench.getAll();
        const dbVersion = await new Promise((res) => {
          const r = indexedDB.open('labtools-workbench');
          r.onsuccess = () => { const v = r.result.version; r.result.close(); res(v); };
        });
        await window.workbench.remove(id);
        return { labels: before.map((i) => i.label).sort(), afterCount: after.length, dbVersion };
      });
      assert.deepEqual(result.labels, ['Old note', 'Old snapshot']);
      assert.equal(result.afterCount, 3);
      assert.equal(result.dbVersion, version);

      // The dev-era snapshot shows in the drawer under its own read-only group.
      await page.click('[data-wb-toggle]');
      await waitFor(page, () => [...document.querySelectorAll('.wb-group-label')]
        .some((el) => el.textContent === 'Tool snapshot (earlier version)'));
      await clean(page);
    });
  });
}

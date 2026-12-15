import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { normalizeSetNum } from '../server/rebrickable.js';
import { startFakeRebrickable } from './fake-rebrickable.js';

let fake, server, base, db;

before(async () => {
  fake = await startFakeRebrickable();
  db = openDb(':memory:');
  const images = { prefetch() {}, get: async () => Promise.reject(new Error('no images in tests')) };
  const captureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-cap-'));
  const app = createApp({ db, images, rebrickableBase: fake.baseUrl, minIntervalMs: 0, captureDir });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server.close();
  fake.close();
});

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('set numbers are normalised', () => {
  assert.equal(normalizeSetNum(' 42652 '), '42652-1');
  assert.equal(normalizeSetNum('42652-2'), '42652-2');
  assert.equal(normalizeSetNum('FIG-001234'), 'fig-001234');
});

test('adding a set without an API key explains what to do', async () => {
  const r = await call('POST', '/sets', { setNum: '42652' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'NO_API_KEY');
});

test('API key can be saved and tested', async () => {
  assert.equal((await call('PUT', '/settings', { apiKey: 'bad key!' })).status, 400);
  const r = await call('PUT', '/settings', { apiKey: 'testkey1234567890' });
  assert.equal(r.body.hasApiKey, true);
  assert.equal(r.body.source, 'settings');
  assert.equal((await call('POST', '/settings/test')).body.ok, true);
});

let setId, pinkTile;

test('a set is added by number with its whole inventory', async () => {
  const r = await call('POST', '/sets', { setNum: '42652', owner: 'Emma' });
  assert.equal(r.status, 201);
  assert.equal(r.body.set_num, '42652-1');
  assert.equal(r.body.theme, 'Friends');
  assert.equal(r.body.owner, 'Emma');
  assert.equal(r.body.stage, 'todo', 'new sets still have to be counted');
  assert.equal(r.body.status, 'todo');
  setId = r.body.id;

  const detail = (await call('GET', `/sets/${setId}`)).body;
  assert.equal(detail.parts.length, 5, 'both pages of the inventory are stored');
  pinkTile = detail.parts.find((p) => p.element_id === '6312452' && !p.is_spare);
  assert.equal(pinkTile.quantity, 2);
  assert.match(pinkTile.image_url, /^https:\/\/cdn\.rebrickable\.com\//);
});

test('unknown sets and duplicates are reported', async () => {
  assert.equal((await call('POST', '/sets', { setNum: '99999' })).status, 404);
  const dup = await call('POST', '/sets', { setNum: '42652' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, 'DUPLICATE');
});

test('set 42652 misses one of two pieces 6312452', async () => {
  const found = (await call('GET', `/sets/${setId}/find?q=6312452`)).body;
  assert.equal(found.length, 2, 'the normal piece and the spare');

  assert.equal((await call('PATCH', `/set-parts/${pinkTile.id}`, { missing_qty: 3 })).status, 400);
  const r = await call('PATCH', `/set-parts/${pinkTile.id}`, { missing_qty: 1 });
  assert.equal(r.body.missing_qty, 1);

  const set = (await call('GET', '/sets')).body.find((s) => s.id === setId);
  assert.equal(set.status, 'counting', 'marking a piece missing starts counting');
  assert.ok(set.started_at);
  assert.equal(set.missing_count, 1);

  const done = (await call('PATCH', `/sets/${setId}`, { stage: 'done' })).body;
  assert.equal(done.status, 'missing', 'counted, with a piece missing');
  assert.ok(done.done_at);

  const missing = (await call('GET', '/missing')).body;
  assert.equal(missing.length, 1);
  assert.equal(missing[0].element_id, '6312452');
  assert.equal(missing[0].set_num, '42652-1');
});

test('a missing spare does not make the set incomplete', async () => {
  const detail = (await call('GET', `/sets/${setId}`)).body;
  const spare = detail.parts.find((p) => p.is_spare);
  await call('PATCH', `/set-parts/${spare.id}`, { missing_qty: 1 });
  const set = (await call('GET', '/sets')).body.find((s) => s.id === setId);
  assert.equal(set.missing_count, 1);
  await call('PATCH', `/set-parts/${spare.id}`, { missing_qty: 0 });
});

test('another element ID for the same piece is resolved through the catalogue', async () => {
  const found = (await call('GET', `/sets/${setId}/find?q=4211393`)).body;
  assert.equal(found.length, 1);
  assert.equal(found[0].part_num, '3023');
});

let orphanId;

test('orphan pieces are matched to sets that miss them and can be given back', async () => {
  const look = (await call('GET', '/catalog/lookup?q=6312452')).body;
  assert.equal(look.candidates[0].source, 'collection');
  assert.equal(look.candidates[0].color_name, 'Bright Pink');

  const o = await call('POST', '/orphans', { ...look.candidates[0], quantity: 2, location: 'Shoe box' });
  assert.equal(o.status, 201);
  orphanId = o.body.id;
  assert.equal(o.body.needed_by.length, 1);
  assert.equal(o.body.needed_by[0].set_num, '42652-1');

  const again = await call('POST', '/orphans', { element_id: '6312452', quantity: 1, location: 'Shoe box' });
  assert.equal(again.body.merged, true);
  assert.equal(again.body.quantity, 3);

  const set = (await call('GET', '/sets')).body.find((s) => s.id === setId);
  assert.equal(set.orphan_hits, 1);
  const detail = (await call('GET', `/sets/${setId}`)).body;
  assert.equal(detail.parts.find((p) => p.id === pinkTile.id).orphan_qty, 3);

  const used = await call('POST', `/orphans/${orphanId}/use`, { setPartId: pinkTile.id, quantity: 5 });
  assert.deepEqual(used.body, { moved: 1, setId, orphanLeft: 2 });
  const after = (await call('GET', '/sets')).body.find((s) => s.id === setId);
  assert.equal(after.status, 'complete', 'counted and nothing missing any more');
  assert.equal((await call('GET', '/orphans')).body[0].quantity, 2);
});

test('orphans cannot be given to a set for a different piece', async () => {
  const detail = (await call('GET', `/sets/${setId}`)).body;
  const brick = detail.parts.find((p) => p.part_num === '3001');
  await call('PATCH', `/set-parts/${brick.id}`, { missing_qty: 1 });
  const r = await call('POST', `/orphans/${orphanId}/use`, { setPartId: brick.id });
  assert.equal(r.status, 400);
});

test('part numbers are looked up with all their colours', async () => {
  const look = (await call('GET', '/catalog/lookup?q=3001')).body;
  const names = look.candidates.map((c) => c.color_name);
  assert.deepEqual(names, ['White', 'Red', 'Blue']);
});

test('orphan quantity can be edited and removing the last one deletes it', async () => {
  const r = await call('PATCH', `/orphans/${orphanId}`, { quantity: 0 });
  assert.equal(r.body.deleted, true);
  assert.equal((await call('GET', '/orphans')).body.length, 0);
});

test('changing an orphan count does not move it to the top of the list', async () => {
  const add = async (part_num) => (await call('POST', '/orphans', { part_num, part_name: part_num, color_id: 15 })).body.id;
  const first = await add('3003');
  const second = await add('3004');
  const backdate = db.prepare(`UPDATE orphans SET created_at = ?, updated_at = ? WHERE id = ?`);
  backdate.run('2026-01-01 10:00:00', '2026-01-01 10:00:00', first);
  backdate.run('2026-01-02 10:00:00', '2026-01-02 10:00:00', second);
  const order = async () => (await call('GET', '/orphans')).body.map((o) => o.id);
  assert.deepEqual(await order(), [second, first], 'newest first');
  await call('PATCH', `/orphans/${first}`, { quantity: 5 });
  await call('POST', '/orphans', { part_num: '3003', color_id: 15 }); // the same piece again: adds to its count
  assert.deepEqual(await order(), [second, first]);
  for (const id of [first, second]) await call('DELETE', `/orphans/${id}`);
});

test('the board orders sets and moves them between columns', async () => {
  const a = (await call('POST', '/sets', { setNum: '42652', allowDuplicate: true })).body;
  const b = (await call('POST', '/sets', { setNum: '42652', allowDuplicate: true })).body;
  assert.ok(b.board_pos > a.board_pos, 'new sets go to the end of the queue');

  // Put b first in the queue.
  let col = (await call('PUT', '/board/todo', { ids: [b.id, a.id] })).body;
  assert.deepEqual(col.map((s) => s.id), [b.id, a.id]);

  // Drag b into "counting", then back to "todo": timestamps follow.
  col = (await call('PUT', '/board/counting', { ids: [b.id] })).body;
  assert.equal(col[0].stage, 'counting');
  assert.ok(col[0].started_at);
  col = (await call('PUT', '/board/todo', { ids: [a.id, b.id] })).body;
  assert.equal(col.find((s) => s.id === b.id).started_at, null);

  assert.equal((await call('PUT', '/board/nope', { ids: [] })).status, 400);
  assert.equal((await call('PATCH', `/sets/${a.id}`, { stage: 'nope' })).status, 400);

  const stats = (await call('GET', '/stats')).body;
  assert.equal(stats.todo, 2);
  await call('DELETE', `/sets/${a.id}`);
  await call('DELETE', `/sets/${b.id}`);
});

test('the weekly plan is stored', async () => {
  assert.deepEqual((await call('GET', '/plan')).body, { unit: 'sets', amount: null });
  assert.deepEqual((await call('PUT', '/plan', { unit: 'pieces', amount: 1500 })).body, { unit: 'pieces', amount: 1500 });
  assert.equal((await call('PUT', '/plan', { unit: 'sets', amount: 0 })).status, 400);
});

test('stats summarise the collection; deleting a set removes its inventory', async () => {
  const stats = (await call('GET', '/stats')).body;
  assert.equal(stats.sets, 1);
  assert.equal(stats.withMissing, 1);
  assert.equal((await call('DELETE', `/sets/${setId}`)).status, 204);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM set_parts').get().n, 0);
});

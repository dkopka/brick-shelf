import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { startFakeRebrickable } from './fake-rebrickable.js';

let fake, server, base, db, partLinks;

before(async () => {
  fake = await startFakeRebrickable();
  db = openDb(':memory:');
  const images = { prefetch() {}, get: async () => Promise.reject(new Error('no images in tests')) };
  const captureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-cap-'));
  const app = createApp({ db, images, rebrickableBase: fake.baseUrl, envApiKey: 'testkey1234567890', minIntervalMs: 0, captureDir, checkMoulds: false });
  partLinks = app.locals.partLinks;
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server.close();
  fake.close();
});

async function call(method, p, body) {
  const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let setId;
const missing = (part_num, element_id, color_id, color_name) =>
  Number(
    db
      .prepare(
        `INSERT INTO set_parts (set_id, part_num, part_name, color_id, color_name, element_id, quantity, missing_qty)
         VALUES (?, ?, ?, ?, ?, ?, 2, 1)`,
      )
      .run(setId, part_num, part_num, color_id, color_name, element_id).lastInsertRowid,
  );

test('a piece in a newer mould matches the older one in the orphan pile', async () => {
  setId = Number(db.prepare(`INSERT INTO sets (set_num, name) VALUES ('41757-1', 'Botanical Garden')`).run().lastInsertRowid);
  // The set lists the new flower (6452531, design 4367); the pile has the old one (6212994, design 32606).
  const flower = missing('4367', '6452531', 191, 'Bright Light Orange');
  const orphan = (
    await call('POST', '/orphans', { part_num: '32606', part_name: 'Flower', element_id: '6212994', color_id: 191, color_name: 'Bright Light Orange' })
  ).body;
  assert.equal(orphan.needed_by.length, 0, 'not known yet: Rebrickable is asked in the background');
  await partLinks.idle();
  assert.ok(fake.calls.includes('/api/v3/lego/parts/'));

  const o = (await call('GET', '/orphans')).body.find((x) => x.id === orphan.id);
  assert.deepEqual(o.needed_by.map((n) => n.set_part_id), [flower]);
  assert.deepEqual(o.same_parts, ['4367']);
  const p = (await call('GET', `/sets/${setId}`)).body.parts.find((x) => x.id === flower);
  assert.equal(p.orphan_qty, 1);
  assert.equal(p.orphan_id, orphan.id);
  assert.deepEqual(p.same_parts, ['32606']);
  assert.equal((await call('GET', '/sets')).body[0].orphan_hits, 1);
  assert.equal((await call('GET', '/missing')).body.find((x) => x.id === flower).orphan_qty, 1);

  // Another colour is still another piece.
  const red = (await call('POST', '/orphans', { part_num: '32606', element_id: '6182260', color_id: 4, color_name: 'Red' })).body;
  assert.equal(red.needed_by.length, 0);

  const used = await call('POST', `/orphans/${orphan.id}/use`, { setPartId: flower });
  assert.equal(used.status, 200);
  assert.equal(used.body.moved, 1);

  const st = (await call('GET', '/parts/same')).body;
  assert.equal(st.found, 1);
  assert.equal(st.running, false);
});

test('two part numbers can be linked by hand, by element ID, and unlinked', async () => {
  const jumper = missing('3794b', '4210719', 0, 'Black');
  const orphan = (await call('POST', '/orphans', { part_num: '15573', element_id: '4558952', color_id: 0, color_name: 'Black' })).body;
  await partLinks.idle();
  assert.equal(orphan.needed_by.length, 0);

  const linked = await call('POST', '/parts/3794b/same', { other: '4558952' });
  assert.equal(linked.status, 200);
  assert.deepEqual(linked.body, { part_num: '3794b', other: '15573', same_as: ['15573'] });
  assert.deepEqual((await call('GET', '/orphans')).body.find((x) => x.id === orphan.id).needed_by.map((n) => n.set_part_id), [jumper]);

  // Linked through another part: both count as the same.
  await call('POST', '/parts/15573/same', { other: '3794a' });
  assert.deepEqual((await call('GET', '/parts/3794a/same')).body.same_as, ['15573', '3794b']);
  const indirect = await call('DELETE', '/parts/3794a/same/3794b');
  assert.equal(indirect.status, 400);
  assert.match(indirect.body.error, /only linked through 15573/);

  assert.equal((await call('DELETE', '/parts/3794b/same/15573')).status, 200);
  assert.equal((await call('GET', '/orphans')).body.find((x) => x.id === orphan.id).needed_by.length, 0);

  assert.equal((await call('POST', '/parts/3794b/same', { other: '9999999' })).status, 400, 'unknown element');
  assert.equal((await call('POST', '/parts/3794b/same', { other: '3794B' })).status, 400, 'itself');
});

test('a Rebrickable link that was undone by hand stays undone', async () => {
  assert.equal((await call('DELETE', '/parts/4367/same/32606')).status, 200);
  db.prepare('DELETE FROM part_checked').run();
  partLinks.checkAll();
  await partLinks.idle();
  assert.deepEqual((await call('GET', '/parts/4367/same')).body.same_as, []);
  await call('POST', '/parts/4367/same', { other: '32606' });
  assert.deepEqual((await call('GET', '/parts/4367/same')).body.same_as, ['32606']);
});

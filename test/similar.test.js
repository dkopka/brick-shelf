import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { colourDistance, deltaE2000, mayBeMixedUp } from '../server/colors.js';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';

test('CIEDE2000 matches the published test data (Sharma, Wu & Dalal 2005)', () => {
  const pairs = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
    [[90.9257, -0.5406, -0.9208], [88.6381, -0.8985, -0.7239], 1.5381],
  ];
  for (const [a, b, want] of pairs) assert.equal(deltaE2000(a, b).toFixed(4), want.toFixed(4));
});

test('colours that are easily mixed up count as similar; clearly different ones do not', () => {
  const C = { black: '05131D', dbg: '6C6E68', lbg: 'A0A5A9', lg: '9BA19D', white: 'FFFFFF', red: 'C91A09', darkRed: '720E0F', orange: 'FE8A18', blue: '0055BF', medBlue: '5A93DB', tan: 'E4CD9E', darkTan: '958A73' };
  for (const [a, b] of [['lbg', 'lg'], ['lbg', 'dbg'], ['white', 'lbg'], ['red', 'darkRed'], ['blue', 'medBlue'], ['tan', 'darkTan'], ['black', 'dbg'], ['white', 'tan']]) {
    assert.ok(mayBeMixedUp(C[a], C[b]), `${a} / ${b}: ${colourDistance(C[a], C[b])}`);
  }
  for (const [a, b] of [['red', 'orange'], ['red', 'blue'], ['black', 'lbg'], ['blue', 'tan'], ['black', 'white']]) {
    assert.ok(!mayBeMixedUp(C[a], C[b]), `${a} / ${b}: ${colourDistance(C[a], C[b])}`);
  }
  assert.equal(mayBeMixedUp(null, 'FFFFFF'), false);
});

let server, base, db;

before(async () => {
  db = openDb(':memory:');
  const images = { prefetch() {}, get: async () => Promise.reject(new Error('no images in tests')) };
  const captureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-cap-'));
  server = createApp({ db, images, rebrickableBase: 'http://127.0.0.1:9/api/v3', captureDir }).listen(0, '127.0.0.1');
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

async function call(method, p, body) {
  const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('a missing piece points at orphans of the same part in a similar colour', async () => {
  const setId = Number(db.prepare(`INSERT INTO sets (set_num, name) VALUES ('1-1', 'Test')`).run().lastInsertRowid);
  const part = db.prepare(
    `INSERT INTO set_parts (set_id, part_num, part_name, color_id, color_name, color_rgb, element_id, quantity, missing_qty)
     VALUES (?, '3001', 'Brick 2 x 4', ?, ?, ?, ?, 2, 1)`,
  );
  const lbg = Number(part.run(setId, 71, 'Light Bluish Gray', 'A0A5A9', '4211388').lastInsertRowid);
  const black = Number(part.run(setId, 0, 'Black', '05131D', '300126').lastInsertRowid);

  const add = async (o) => (await call('POST', '/orphans', { part_num: '3001', part_name: 'Brick 2 x 4', quantity: 1, ...o })).body.id;
  const lightGray = await add({ color_id: 9, color_name: 'Light Gray', color_rgb: '9BA19D', quantity: 2, location: 'Shoe box' });
  const dbg = await add({ color_id: 72, color_name: 'Dark Bluish Gray', color_rgb: '6C6E68' });
  const red = await add({ color_id: 4, color_name: 'Red', color_rgb: 'C91A09' });
  const unknown = await add({ color_name: 'Light Bluish Gray' }); // colour guessed from a photo, not checked
  await add({ color_id: 71, color_name: 'Light Bluish Gray', color_rgb: 'A0A5A9' }); // the exact piece: a normal orphan hit
  await call('POST', '/orphans', { part_num: '3002', color_id: 9, color_name: 'Light Gray', color_rgb: '9BA19D' }); // another part

  const parts = (await call('GET', `/sets/${setId}`)).body.parts;
  const p = parts.find((x) => x.id === lbg);
  assert.equal(p.orphan_qty, 1);
  assert.deepEqual(p.similar.map((o) => o.id), [lightGray, dbg, unknown]);
  assert.equal(p.similar[0].location, 'Shoe box');
  assert.equal(p.similar[0].distance, 4.8);
  assert.equal(p.similar[2].distance, null);
  assert.deepEqual(parts.find((x) => x.id === black).similar.map((o) => o.id), [dbg, unknown]);

  const missing = (await call('GET', '/missing')).body;
  assert.deepEqual(missing.find((x) => x.id === lbg).similar.map((o) => o.id), [lightGray, dbg, unknown]);

  // Checked by eye: the "Light Gray" one is really Light Bluish Gray.
  assert.equal((await call('POST', `/orphans/${lightGray}/use`, { setPartId: lbg })).status, 400);
  const used = await call('POST', `/orphans/${lightGray}/use`, { setPartId: lbg, otherColour: true });
  assert.equal(used.status, 200);
  assert.deepEqual(used.body, { moved: 1, setId, orphanLeft: 1 });
  // A clearly different colour can't be used that way, nor a different part.
  assert.equal((await call('POST', `/orphans/${red}/use`, { setPartId: black, otherColour: true })).status, 400);
  assert.equal((await call('POST', `/orphans/${unknown}/use`, { setPartId: black, otherColour: true })).status, 200);
  const after = (await call('GET', `/sets/${setId}`)).body.parts;
  assert.equal(after.find((x) => x.id === lbg).missing_qty, 0);
  assert.equal(after.find((x) => x.id === lbg).similar, undefined, 'nothing to look for once found');
  assert.equal(after.find((x) => x.id === black).missing_qty, 0);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { similarColourGroups } from '../server/colors.js';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';

test('look-alike colours are grouped, without chaining white all the way to black', () => {
  const C = {
    white: 'FFFFFF', lbg: 'A0A5A9', lg: '9BA19D', dbg: '6C6E68', black: '05131D',
    red: 'C91A09', darkRed: '720E0F', medAzure: '36AEBF', darkTurquoise: '008F9B', blue: '0055BF',
  };
  const groups = similarColourGroups(Object.entries(C).map(([key, rgb]) => ({ key, rgb })));
  const groupOf = (k) => groups.find((g) => g.includes(k));
  assert.equal(groupOf('medAzure'), groupOf('darkTurquoise'));
  assert.equal(groupOf('red'), groupOf('darkRed'));
  assert.equal(groupOf('lbg'), groupOf('lg'));
  assert.notEqual(groupOf('white'), groupOf('black'));
  assert.notEqual(groupOf('white'), groupOf('dbg'));
  assert.notEqual(groupOf('blue'), groupOf('medAzure'));
  assert.equal(groups.flat().length, Object.keys(C).length, 'every colour in exactly one group');
  assert.deepEqual(similarColourGroups([{ key: 'x', rgb: null }, { key: 'y', rgb: 'FFFFFF' }]), [['x'], ['y']]);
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

test('orphans: groups, a stable order, and sets missing the part in a similar colour', async () => {
  const add = async (o) =>
    (await call('POST', '/orphans', { part_num: '6141', part_name: 'Plate Round 1 x 1', quantity: 1, ...o })).body.id;
  const azure = await add({ element_id: '6102986', color_id: 322, color_name: 'Medium Azure', color_rgb: '36AEBF' });
  const turquoise = await add({ element_id: '6325978', color_id: 3, color_name: 'Dark Turquoise', color_rgb: '008F9B', quantity: 3 });
  const azureElsewhere = await add({ color_id: 322, color_name: 'Medium Azure', color_rgb: '36AEBF', location: 'Blue tub' });
  const red = await add({ color_id: 4, color_name: 'Red', color_rgb: 'C91A09' });
  const unknown = await add({ color_name: 'Medium Azure' });
  const brick = (await call('POST', '/orphans', { part_num: '3001', color_id: 322, color_name: 'Medium Azure', color_rgb: '36AEBF' })).body.id;
  const byElement = (await call('POST', '/orphans', { element_id: '9999999', location: 'Shoe box' })).body.id;
  const byElement2 = (await call('POST', '/orphans', { element_id: '9999999', location: 'Blue tub' })).body.id;

  let list = (await call('GET', '/orphans')).body;
  const group = (id) => list.find((o) => o.id === id).group;
  assert.equal(group(azure), group(turquoise), '6102986 and 6325978 share a tile');
  assert.equal(group(azure), group(azureElsewhere), 'same piece in another box too');
  assert.notEqual(group(azure), group(red));
  assert.notEqual(group(azure), group(unknown));
  assert.notEqual(group(azure), group(brick));
  assert.equal(group(byElement), group(byElement2));
  assert.equal(new Set(list.map((o) => o.group)).size, 5);

  // Newest first by when they were added; changing a count does not move a piece.
  const order = list.map((o) => o.id);
  assert.deepEqual(order, [byElement2, byElement, brick, unknown, red, azureElsewhere, turquoise, azure]);
  await call('PATCH', `/orphans/${azure}`, { quantity: 5 });
  await call('POST', '/orphans', { part_num: '6141', element_id: '6325978', color_id: 3, color_name: 'Dark Turquoise', color_rgb: '008F9B' });
  list = (await call('GET', '/orphans')).body;
  assert.deepEqual(list.map((o) => o.id), order);
  assert.equal(list.find((o) => o.id === turquoise).quantity, 4);

  // A set missing a Medium Azure 1 x 1 round plate.
  const setId = Number(db.prepare(`INSERT INTO sets (set_num, name) VALUES ('41000-1', 'Test')`).run().lastInsertRowid);
  const part = Number(
    db
      .prepare(
        `INSERT INTO set_parts (set_id, part_num, part_name, color_id, color_name, color_rgb, element_id, quantity, missing_qty)
         VALUES (?, '6141', 'Plate Round 1 x 1', 322, 'Medium Azure', '36AEBF', '6102986', 4, 2)`,
      )
      .run(setId).lastInsertRowid,
  );
  list = (await call('GET', '/orphans')).body;
  const get = (id) => list.find((o) => o.id === id);
  assert.equal(get(azure).needed_by.length, 1);
  assert.deepEqual(get(azure).maybe_for, [], 'an exact match is not a "maybe"');
  assert.deepEqual(
    get(turquoise).maybe_for.map((n) => [n.set_part_id, n.set_num, n.color_name, n.missing_qty]),
    [[part, '41000-1', 'Medium Azure', 2]],
  );
  assert.equal(get(unknown).maybe_for.length, 1, 'colour not checked: could be it');
  assert.deepEqual(get(red).maybe_for, []);
  assert.deepEqual(get(brick).maybe_for, [], 'another part');

  // Checked by eye: the "Dark Turquoise" one is really Medium Azure.
  const used = await call('POST', `/orphans/${turquoise}/use`, { setPartId: part, otherColour: true });
  assert.deepEqual(used.body, { moved: 1, setId, orphanLeft: 3 });
});

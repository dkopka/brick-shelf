import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { createCaptureStore } from '../server/capture.js';
import { openDb } from '../server/db.js';
import { startFakeBrickognize } from './fake-brickognize.js';
import { startFakeRebrickable } from './fake-rebrickable.js';

let rb, bz, server, base, dir;

before(async () => {
  rb = await startFakeRebrickable();
  bz = await startFakeBrickognize();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-capture-'));
  const db = openDb(':memory:');
  const app = createApp({
    db,
    images: { prefetch() {}, get: () => Promise.reject(new Error('no images')) },
    rebrickableBase: rb.baseUrl,
    envApiKey: 'testkey1234567890',
    minIntervalMs: 0,
    captureDir: dir,
    brickognizeUrl: bz.baseUrl,
    listen: { host: '0.0.0.0', port: 3001 },
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server.close();
  rb.close();
  bz.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const json = async (method, p, body) => {
  const res = await fetch(base + p, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const upload = (session, bytes, type = 'image/jpeg') =>
  fetch(`${base}/capture/sessions/${session}/photos`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes });

async function waitFor(session, photoId) {
  for (let i = 0; i < 50; i++) {
    const s = (await json('GET', `/capture/sessions/${session}`)).body;
    const p = s.photos.find((x) => x.id === photoId);
    if (p.status !== 'identifying' && p.status !== 'queued') return p;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('photo was never identified');
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

test('a photo sent to a session is identified by Brickognize', async () => {
  const { status, body: session } = await json('POST', '/capture/sessions');
  assert.equal(status, 201);
  assert.match(session.id, /^[0-9a-f]{32}$/);
  assert.equal((await json('POST', '/capture/sessions', { id: session.id })).body.id, session.id, 'sessions are reused');

  const res = await upload(session.id, JPEG);
  assert.equal(res.status, 201);
  const photo = await res.json();
  assert.equal(photo.status, 'identifying');

  const done = await waitFor(session.id, photo.id);
  assert.equal(done.status, 'identified');
  assert.equal(done.result.matches[0].id, '98138');
  assert.equal(done.result.matches[0].score, 0.91);
  assert.deepEqual(done.result.colors[0], { id: '104', name: 'Bright Pink', score: 0.83 });
  assert.deepEqual(done.result.box, { left: 0.25, top: 1 / 6, width: 0.5, height: 2 / 3 });

  const call = bz.calls.at(-1);
  assert.ok(call.multipart && call.hasImage, 'the photo is sent as the query_image form field');
  assert.equal(call.query.predict_color, 'true');

  const img = await fetch(`http://127.0.0.1:${server.address().port}${done.image}`);
  assert.equal(img.status, 200);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), JPEG);

  const handled = await json('PATCH', `/capture/sessions/${session.id}/photos/${photo.id}`, { handled: 'orphan' });
  assert.equal(handled.body.handled, 'orphan');
});

test('failed recognitions can be retried; bad uploads are refused', async () => {
  const session = (await json('POST', '/capture/sessions')).body;
  const photo = await (await upload(session.id, Buffer.from('FAIL'))).json();
  const failed = await waitFor(session.id, photo.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /HTTP 500/);
  const retried = await json('PATCH', `/capture/sessions/${session.id}/photos/${photo.id}`, { retry: true });
  assert.equal(retried.body.status, 'identifying');

  assert.equal((await upload(session.id, Buffer.from('x'), 'text/plain')).status, 415);
  assert.equal((await upload('0'.repeat(32), JPEG)).status, 404);
  assert.equal((await json('GET', '/capture/sessions/nope')).status, 404);
});

test('pieces cut out of a photo remember where they came from', async () => {
  const session = (await json('POST', '/capture/sessions')).body;
  const parent = await (await upload(session.id, JPEG)).json();
  const send = (query) =>
    fetch(`${base}/capture/sessions/${session.id}/photos?${new URLSearchParams(query)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: JPEG,
    });

  const pieces = [];
  for (const piece of [1, 2, 3]) {
    const res = await send({ parent: parent.id, box: `0.${piece},0.2,0.1,0.15`, piece, pieces: 3 });
    assert.equal(res.status, 201);
    pieces.push(await res.json());
  }
  assert.equal(pieces[1].parent, parent.id);
  assert.deepEqual(pieces[1].box, { left: 0.2, top: 0.2, width: 0.1, height: 0.15 });
  assert.equal(pieces[1].piece, 2);
  assert.equal(pieces[1].pieces, 3);
  for (const p of pieces) assert.equal((await waitFor(session.id, p.id)).status, 'identified');

  const split = await json('PATCH', `/capture/sessions/${session.id}/photos/${parent.id}`, { handled: 'split' });
  assert.equal(split.body.handled, 'split');

  // A group of the same piece is handled in one go.
  const many = await json('PATCH', `/capture/sessions/${session.id}/photos`, { ids: [pieces[0].id, pieces[2].id], handled: 'orphan' });
  assert.equal(many.status, 200);
  assert.deepEqual(many.body.photos.map((p) => p.handled), ['orphan', 'orphan']);
  const after = (await json('GET', `/capture/sessions/${session.id}`)).body.photos;
  assert.equal(after.find((p) => p.id === pieces[1].id).handled, null);
  assert.equal((await json('PATCH', `/capture/sessions/${session.id}/photos`, { ids: [pieces[1].id], handled: 'eaten' })).status, 400);
  assert.equal((await json('PATCH', `/capture/sessions/${session.id}/photos`, { ids: 'all', handled: 'skipped' })).status, 400);

  assert.equal((await send({ parent: 'ffffffffffff', box: '0,0,1,1', piece: 1, pieces: 1 })).status, 404);
  assert.equal((await send({ parent: parent.id, box: '0,0,2,1', piece: 1, pieces: 1 })).status, 400);
  assert.equal((await send({ parent: parent.id, box: '0,0,1,1', piece: 4, pieces: 3 })).status, 400);
});

test('only a few photos are identified at the same time', async () => {
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-queue-'));
  let running = 0;
  let most = 0;
  const store = createCaptureStore({
    dir: dir2,
    concurrency: 2,
    recognise: async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 15));
      running--;
      return { matches: [], colors: [], box: null };
    },
  });
  const id = store.create();
  const added = Array.from({ length: 6 }, () => store.addPhoto(id, JPEG, 'image/jpeg'));
  assert.deepEqual(added.map((p) => p.status), ['identifying', 'identifying', 'queued', 'queued', 'queued', 'queued']);
  for (let i = 0; i < 100 && store.get(id).photos.some((p) => p.status !== 'identified'); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(store.get(id).photos.every((p) => p.status === 'identified'));
  assert.equal(most, 2);
  fs.rmSync(dir2, { recursive: true, force: true });
});

test('the phone link points at this computer on the home network', async () => {
  const s = (await json('POST', '/capture/sessions')).body;
  if (s.phoneUrl) {
    assert.match(s.phoneUrl, new RegExp(`^http://[\\d.]+:3001/capture/${s.id}$`));
    assert.match(s.qr, /^data:image\/png;base64,/);
  } else {
    assert.equal(s.reason, 'network'); // no network card in this test machine
  }
});

test('BrickLink part numbers and colours are translated to Rebrickable', async () => {
  const look = (await json('GET', '/catalog/lookup?q=3001old')).body;
  assert.equal(look.candidates[0].part_num, '3001');
  assert.equal(look.candidates[0].color_rgb, 'C91A09', 'colours come with their RGB value');
  const colors = (await json('GET', '/catalog/colors')).body;
  assert.equal(colors.find((c) => c.bricklink_ids.includes('104')).name, 'Bright Pink');
});

test('lookups say which sets are missing the piece', async () => {
  const set = (await json('POST', '/sets', { setNum: '42652' })).body;
  const detail = (await json('GET', `/sets/${set.id}`)).body;
  const tile = detail.parts.find((p) => p.part_num === '98138' && !p.is_spare);
  await json('PATCH', `/set-parts/${tile.id}`, { missing_qty: 1 });
  const look = (await json('GET', '/catalog/lookup?q=98138')).body;
  const pink = look.candidates.find((c) => c.color_id === 29);
  assert.equal(pink.needed_by.length, 1);
  assert.equal(pink.needed_by[0].set_num, '42652-1');
  assert.equal(pink.needed_by[0].missing_qty, 1);
  assert.equal(pink.orphan_qty, 0);
});

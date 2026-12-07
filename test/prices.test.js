import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { createBrickLink, createBrickset, oauthHeader, oauthSignature } from '../server/prices.js';
import { BRICKLINK, BRICKSET_KEY, startFakeBrickLink, startFakeBrickset } from './fake-prices.js';
import { startFakeRebrickable } from './fake-rebrickable.js';

let rb, bs, bl, server, base;

before(async () => {
  [rb, bs, bl] = await Promise.all([startFakeRebrickable(), startFakeBrickset(), startFakeBrickLink()]);
  const db = openDb(':memory:');
  const images = { prefetch() {}, get: async () => Promise.reject(new Error('no images in tests')) };
  const captureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-cap-'));
  const app = createApp({
    db,
    images,
    rebrickableBase: rb.baseUrl,
    minIntervalMs: 0,
    captureDir,
    envApiKey: 'testkey1234567890',
    bricksetBase: bs.baseUrl,
    bricklinkBase: bl.baseUrl,
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server.close();
  for (const f of [rb, bs, bl]) f.close();
});

async function call(method, p, body) {
  const res = await fetch(base + p, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const waitFor = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('OAuth signature matches the worked example of the OAuth 1.0 spec', () => {
  const oauth = {
    oauth_consumer_key: 'dpf43f3p2l4k3l03',
    oauth_token: 'nnch734d00sl2jdk',
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: '1191242096',
    oauth_nonce: 'kllo9940pd9333jh',
    oauth_version: '1.0',
  };
  const url = 'http://photos.example.net/photos?file=vacation.jpg&size=original';
  assert.equal(oauthSignature({ method: 'GET', url, oauth, consumerSecret: 'kd94hf93k423kf44', tokenSecret: 'pfkkdhi9sl3r4s00' }), 'tR3+Ty81lMeYAr/Fid0kMTYa/WM=');
  const header = oauthHeader({ url, consumerKey: 'dpf43f3p2l4k3l03', consumerSecret: 'kd94hf93k423kf44', token: 'nnch734d00sl2jdk', tokenSecret: 'pfkkdhi9sl3r4s00', nonce: 'kllo9940pd9333jh', timestamp: 1191242096 });
  assert.match(header, /^OAuth realm="", oauth_consumer_key="dpf43f3p2l4k3l03", /);
  assert.match(header, /oauth_signature="tR3%2BTy81lMeYAr%2FFid0kMTYa%2FWM%3D"/);
});

test('Brickset retail prices, and sets it does not know', async () => {
  const brickset = createBrickset({ baseUrl: bs.baseUrl, getKey: () => BRICKSET_KEY });
  assert.deepEqual(await brickset.getRetail('42652-1'), { us: 19.99, uk: 17.99, ca: null, de: 19.99, launched: '2023-09-25' });
  assert.equal(await brickset.getRetail('99999-1'), null);
  const bad = createBrickset({ baseUrl: bs.baseUrl, getKey: () => 'wrong-key-0000' });
  await assert.rejects(bad.getRetail('42652-1'), { code: 'BRICKSET_KEY' });
});

test('BrickLink sold prices, new and used, in the chosen currency', async () => {
  const bricklink = createBrickLink({ baseUrl: bl.baseUrl, getCreds: () => BRICKLINK });
  const m = await bricklink.getMarket('42652-1', { currency: 'EUR', region: 'europe' });
  assert.deepEqual(m, { currency: 'EUR', new: { avg: 23.46, sold: 15 }, used: { avg: 13.99, sold: 4 } });
  const asked = bl.calls.filter((c) => c.path.endsWith('/price')).map((c) => ({ ...c.query }));
  assert.deepEqual(asked.at(-1), { guide_type: 'sold', new_or_used: 'U', currency_code: 'EUR', region: 'europe' });
  assert.equal(await bricklink.getMarket('99999-1'), null);

  const wrong = createBrickLink({ baseUrl: bl.baseUrl, getCreds: () => ({ ...BRICKLINK, consumerSecret: 'CSwrongwrongwrong' }) });
  await assert.rejects(wrong.getMarket('42652-1'), { code: 'BRICKLINK_AUTH', message: /SIGNATURE_INVALID/ });

  const elsewhere = await startFakeBrickLink({ ip: '203.0.113.7' });
  try {
    const moved = createBrickLink({ baseUrl: elsewhere.baseUrl, getCreds: () => BRICKLINK });
    await assert.rejects(moved.testKeys(), { code: 'BRICKLINK_AUTH', message: /Register 203\.0\.113\.7/ });
  } finally {
    elsewhere.close();
  }
});

test('price keys are saved, never shown in full, and checked', async () => {
  let r = await call('GET', '/prices/settings');
  assert.deepEqual(r.body, { brickset: { hasKey: false, maskedKey: null }, bricklink: { hasKeys: false, maskedKey: null }, currency: 'USD', region: '', retailCountry: 'US' });
  assert.equal((await call('POST', '/prices/update')).body.code, 'NO_PRICE_KEYS');

  assert.equal((await call('PUT', '/prices/settings', { bricklink: { consumerKey: 'x' } })).status, 400);
  assert.equal((await call('PUT', '/prices/settings', { currency: 'euro' })).status, 400);
  r = await call('PUT', '/prices/settings', { bricksetKey: BRICKSET_KEY, bricklink: BRICKLINK, currency: 'eur', region: 'europe', retailCountry: 'DE' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { brickset: { hasKey: true, maskedKey: 'abcd…5678' }, bricklink: { hasKeys: true, maskedKey: 'CK11…3344' }, currency: 'EUR', region: 'europe', retailCountry: 'DE' });
  assert.ok(!JSON.stringify(r.body).includes(BRICKLINK.consumerSecret));
  assert.equal((await call('POST', '/prices/settings/test', { service: 'brickset' })).body.ok, true);
  assert.equal((await call('POST', '/prices/settings/test', { service: 'bricklink' })).body.ok, true);
});

test('a new set gets its prices, and the whole collection can be updated', async () => {
  const added = await call('POST', '/sets', { setNum: '42652' });
  assert.equal(added.status, 201);
  const set = await waitFor(async () => {
    const s = (await call('GET', `/sets/${added.body.id}`)).body;
    return s.market_checked_at && s;
  });
  assert.equal(set.retail_us, 19.99);
  assert.equal(set.retail_de, 19.99);
  assert.equal(set.launched, '2023-09-25');
  assert.equal(set.market_currency, 'EUR');
  assert.equal(set.used_avg, 13.99);
  assert.equal(set.new_sold, 15);
  assert.equal(set.retail_error, null);

  // Fresh prices aren't looked up again; "all" redoes them.
  const before = bs.calls.length;
  let job = (await call('POST', '/prices/update')).body;
  assert.equal(job.total, 0);
  job = (await call('POST', '/prices/update', { all: true })).body;
  assert.equal(job.total, 1);
  await waitFor(async () => !(await call('GET', '/prices/update')).body.running);
  assert.equal(bs.calls.length, before + 1);

  // A new currency means the BrickLink prices are due again (Brickset's aren't).
  await call('PUT', '/prices/settings', { currency: 'GBP' });
  job = (await call('POST', '/prices/update')).body;
  assert.equal(job.total, 1);
  await waitFor(async () => !(await call('GET', '/prices/update')).body.running);
  const s = (await call('GET', `/sets/${added.body.id}`)).body;
  assert.equal(s.market_currency, 'GBP');
  assert.equal(bs.calls.length, before + 1);
  assert.equal((await call('POST', `/sets/${added.body.id}/prices`)).body.market_currency, 'GBP');
});

test('when Brickset’s daily limit runs out the run stops asking it, and says so', async () => {
  const limited = await startFakeBrickset({ limit: 0 });
  const { createPriceUpdater } = await import('../server/routes/prices.js');
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO sets (set_num, name) VALUES ('42652-1', 'A'), ('99999-1', 'B'), ('10179-1', 'C')`).run();
  const brickset = createBrickset({ baseUrl: limited.baseUrl, getKey: () => BRICKSET_KEY });
  const bricklink = createBrickLink({ baseUrl: bl.baseUrl, getCreds: () => BRICKLINK });
  const updater = createPriceUpdater({ db, brickset, bricklink });
  try {
    assert.equal(updater.updateAll().total, 3);
    await waitFor(() => !updater.status().running);
    assert.match(updater.status().stopped[0], /daily limit/);
    assert.equal(limited.calls.filter((c) => c.method === 'getSets').length, 1);
    const rows = db.prepare('SELECT * FROM set_prices ORDER BY set_num').all();
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => r.retail_checked_at === null), 'retail is still due');
    assert.equal(rows.find((r) => r.set_num === '42652-1').used_avg, 13.99);
    assert.equal(rows.find((r) => r.set_num === '99999-1').market_error, 'BrickLink doesn’t list this set');
  } finally {
    limited.close();
  }
});

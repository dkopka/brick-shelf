import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createImageCache } from '../server/images.js';

test('images are downloaded once and then served from disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-img-'));
  let downloads = 0;
  const fetchImpl = async (url) => {
    downloads++;
    return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { 'content-type': 'image/jpeg' } });
  };
  const cache = createImageCache({ dir, fetchImpl });
  const url = 'https://cdn.rebrickable.com/media/parts/elements/6312452.jpg';
  const [a, b] = await Promise.all([cache.get(url), cache.get(url)]);
  assert.equal(a, b);
  assert.ok(a.endsWith('.jpg'));
  await cache.get(url);
  assert.equal(downloads, 1);
  await assert.rejects(cache.get('https://evil.example.com/x.jpg'), /not allowed/);
  fs.rmSync(dir, { recursive: true });
});

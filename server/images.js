// Downloads piece / set pictures from the web once and keeps them on disk,
// so the collection keeps its pictures offline and we don't hammer the CDNs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_IMAGE_HOSTS = [
  'cdn.rebrickable.com',
  'rebrickable.com',
  'm.rebrickable.com',
  'www.lego.com',
  'img.bricklink.com',
  'storage.googleapis.com', // Brickognize's reference pictures
];

const EXT_BY_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const EXTS = Object.values(EXT_BY_TYPE);
const MAX_BYTES = 5 * 1024 * 1024;
const FAILURE_TTL_MS = 10 * 60 * 1000;

export function createImageCache({ dir, allowedHosts = DEFAULT_IMAGE_HOSTS, concurrency = 6, fetchImpl = fetch }) {
  fs.mkdirSync(dir, { recursive: true });
  const allowed = new Set(allowedHosts);
  const inflight = new Map();
  const failures = new Map();
  let active = 0;
  const queue = [];

  const limit = (fn) =>
    new Promise((resolve, reject) => {
      const run = async () => {
        active++;
        try {
          resolve(await fn());
        } catch (e) {
          reject(e);
        } finally {
          active--;
          queue.shift()?.();
        }
      };
      if (active < concurrency) run();
      else queue.push(run);
    });

  function check(raw) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (!['https:', 'http:'].includes(url.protocol) || !allowed.has(url.hostname)) return null;
    return url;
  }

  function cachedFile(hash) {
    for (const ext of EXTS) {
      const f = path.join(dir, hash.slice(0, 2), `${hash}.${ext}`);
      if (fs.existsSync(f)) return f;
    }
    return null;
  }

  async function download(url, hash) {
    const res = await fetchImpl(url, { redirect: 'follow', headers: { Accept: 'image/*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (res.url && !check(res.url)) throw new Error('redirected to a host that is not allowed');
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = EXT_BY_TYPE[type];
    if (!ext) throw new Error(`not an image (${type || 'no content-type'})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error('image too large');
    const sub = path.join(dir, hash.slice(0, 2));
    fs.mkdirSync(sub, { recursive: true });
    const file = path.join(sub, `${hash}.${ext}`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    return file;
  }

  /** Resolves to a local file path for the image, downloading it if needed. */
  async function get(raw) {
    const url = check(raw);
    if (!url) throw Object.assign(new Error('image host not allowed'), { status: 400 });
    const hash = crypto.createHash('sha1').update(url.href).digest('hex');
    const hit = cachedFile(hash);
    if (hit) return hit;
    const failedAt = failures.get(hash);
    if (failedAt && Date.now() - failedAt < FAILURE_TTL_MS) throw new Error('recently failed');
    if (inflight.has(hash)) return inflight.get(hash);
    const p = limit(() => download(url, hash))
      .catch((err) => {
        failures.set(hash, Date.now());
        throw err;
      })
      .finally(() => inflight.delete(hash));
    inflight.set(hash, p);
    return p;
  }

  /** Fire-and-forget download of many pictures (used right after adding a set). */
  function prefetch(urls) {
    for (const u of new Set(urls.filter(Boolean))) get(u).catch(() => {});
  }

  return { get, prefetch };
}

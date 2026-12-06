// Photo sessions: the phone (or this Mac) sends photos of pieces into a
// session; each photo is identified in the background and the Mac shows the
// results. Sessions live in memory; photos are kept on disk while they last.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function createCaptureStore({ dir, recognise, ttlMs = 12 * 60 * 60 * 1000 }) {
  fs.mkdirSync(dir, { recursive: true });
  const sessions = new Map();

  function expire() {
    const now = Date.now();
    for (const [id, s] of sessions) {
      if (now - s.touchedAt > ttlMs) {
        sessions.delete(id);
        fs.rmSync(path.join(dir, id), { recursive: true, force: true });
      }
    }
  }
  setInterval(expire, 15 * 60 * 1000).unref();

  const publicPhoto = (sessionId, p) => ({
    id: p.id,
    created_at: p.createdAt,
    status: p.status,
    error: p.error,
    result: p.result,
    handled: p.handled,
    image: `/api/capture/sessions/${sessionId}/photos/${p.id}/image`,
  });

  function run(session, photo) {
    photo.status = 'identifying';
    photo.error = null;
    recognise(fs.readFileSync(photo.file), photo.type)
      .then((result) => {
        photo.result = result;
        photo.status = 'identified';
      })
      .catch((err) => {
        photo.status = 'failed';
        photo.error = err.message;
      });
  }

  return {
    create() {
      const id = crypto.randomBytes(16).toString('hex');
      sessions.set(id, { id, photos: [], touchedAt: Date.now() });
      return id;
    },
    get(id) {
      const s = sessions.get(id);
      if (!s) return null;
      s.touchedAt = Date.now();
      return { id: s.id, photos: s.photos.map((p) => publicPhoto(s.id, p)).reverse() };
    },
    addPhoto(id, buffer, type) {
      const s = sessions.get(id);
      if (!s) return null;
      const ext = EXT[type];
      if (!ext) throw Object.assign(new Error('Send a JPEG, PNG or WebP photo'), { status: 415 });
      const photoId = crypto.randomBytes(6).toString('hex');
      fs.mkdirSync(path.join(dir, id), { recursive: true });
      const file = path.join(dir, id, `${photoId}.${ext}`);
      fs.writeFileSync(file, buffer);
      const photo = { id: photoId, file, type, createdAt: new Date().toISOString(), status: 'identifying', error: null, result: null, handled: null };
      s.photos.push(photo);
      s.touchedAt = Date.now();
      run(s, photo);
      return publicPhoto(id, photo);
    },
    photoFile(id, photoId) {
      return sessions.get(id)?.photos.find((p) => p.id === photoId)?.file ?? null;
    },
    update(id, photoId, { handled, retry }) {
      const s = sessions.get(id);
      const photo = s?.photos.find((p) => p.id === photoId);
      if (!photo) return null;
      if (handled !== undefined) photo.handled = handled || null;
      if (retry && photo.status === 'failed') run(s, photo);
      return publicPhoto(id, photo);
    },
  };
}

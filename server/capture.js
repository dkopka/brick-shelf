// Photo sessions: the phone (or this Mac) sends photos of pieces into a
// session; each photo is identified in the background and the Mac shows the
// results. Sessions live in memory; photos are kept on disk while they last.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function createCaptureStore({ dir: folder, recognise, ttlMs = 12 * 60 * 60 * 1000, concurrency = 2 }) {
  const dir = path.resolve(folder); // sending files needs an absolute path
  fs.mkdirSync(dir, { recursive: true });
  const sessions = new Map();
  // A photo split into many pieces sends many requests: only a few at a time.
  const waiting = [];
  let active = 0;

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
    parent: p.parent,
    box: p.box,
    piece: p.piece,
    pieces: p.pieces,
    image: `/api/capture/sessions/${sessionId}/photos/${p.id}/image`,
  });

  function run(photo) {
    photo.status = 'queued';
    photo.error = null;
    waiting.push(photo);
    next();
  }

  function next() {
    while (active < concurrency && waiting.length) {
      const photo = waiting.shift();
      active++;
      photo.status = 'identifying';
      Promise.resolve()
        .then(() => recognise(fs.readFileSync(photo.file), photo.type))
        .then((result) => {
          photo.result = result;
          photo.status = 'identified';
        })
        .catch((err) => {
          photo.status = 'failed';
          photo.error = err.message;
        })
        .finally(() => {
          active--;
          next();
        });
    }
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
    /**
     * piece: for one piece cut out of a bigger photo, which photo (parent),
     * where in it (box, as fractions) and which piece it is (piece of pieces).
     */
    addPhoto(id, buffer, type, piece = null) {
      const s = sessions.get(id);
      if (!s) return null;
      const ext = EXT[type];
      if (!ext) throw Object.assign(new Error('Send a JPEG, PNG or WebP photo'), { status: 415 });
      if (piece && !s.photos.some((p) => p.id === piece.parent)) {
        throw Object.assign(new Error('The photo this piece was cut from is gone'), { status: 404 });
      }
      const photoId = crypto.randomBytes(6).toString('hex');
      fs.mkdirSync(path.join(dir, id), { recursive: true });
      const file = path.join(dir, id, `${photoId}.${ext}`);
      fs.writeFileSync(file, buffer);
      const photo = {
        id: photoId,
        file,
        type,
        createdAt: new Date().toISOString(),
        status: 'queued',
        error: null,
        result: null,
        handled: null,
        parent: piece?.parent ?? null,
        box: piece?.box ?? null,
        piece: piece?.piece ?? null,
        pieces: piece?.pieces ?? null,
      };
      s.photos.push(photo);
      s.touchedAt = Date.now();
      run(photo);
      return publicPhoto(id, photo);
    },
    photoFile(id, photoId) {
      return sessions.get(id)?.photos.find((p) => p.id === photoId)?.file ?? null;
    },
    /** Marks many photos at once (a group of the same piece, or everything left). */
    updateMany(id, photoIds, handled) {
      const s = sessions.get(id);
      if (!s) return null;
      const wanted = new Set(photoIds);
      const changed = s.photos.filter((p) => wanted.has(p.id));
      for (const p of changed) p.handled = handled || null;
      return changed.map((p) => publicPhoto(id, p));
    },
    update(id, photoId, { handled, retry }) {
      const s = sessions.get(id);
      const photo = s?.photos.find((p) => p.id === photoId);
      if (!photo) return null;
      if (handled !== undefined) photo.handled = handled || null;
      if (retry && photo.status === 'failed') run(photo);
      return publicPhoto(id, photo);
    },
  };
}

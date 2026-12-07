import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { cropToBlob, isHandheld, loadImage, pixelsOf } from '../photo.js';
import { cropRect, SEGMENT_SIDE, segment } from '../segment.js';
import { ErrorNote, Spinner } from './ui.jsx';

// Loaded photos and their small copies, so each photo is read only once.
const cache = new Map();

/**
 * Loads a photo, ready to find the pieces in it: boxesAt(sensitivity) gives
 * the boxes, worked out once per setting (it takes a moment on a big photo).
 */
export function analysePhoto(url) {
  if (!cache.has(url)) {
    const job = loadImage(url).then((img) => {
      const pixels = pixelsOf(img, SEGMENT_SIDE);
      const found = new Map();
      const boxesAt = (sensitivity) => {
        if (!found.has(sensitivity)) found.set(sensitivity, segment(pixels, { sensitivity }));
        return found.get(sensitivity);
      };
      return { img, boxesAt };
    });
    job.catch(() => cache.delete(url));
    cache.set(url, job);
    while (cache.size > 12) cache.delete(cache.keys().next().value);
  }
  return cache.get(url);
}

/** How many pieces the photo seems to hold (0 if it can't be read). */
export async function countPieces(url) {
  try {
    return (await analysePhoto(url)).boxesAt(DEFAULT_SENSITIVITY).length;
  } catch {
    return 0;
  }
}

const DEFAULT_SENSITIVITY = 0.5;
const MIN_DRAWN = 0.02; // a drawn box must be at least 2% of the photo each way

/**
 * A photo with several pieces: shows a numbered box around each piece found,
 * lets you leave boxes out or draw missing ones, then cuts the photo into one
 * picture per piece and sends each to be identified on its own.
 */
export default function SplitView({ sessionId, photo, onSplit, onSingle }) {
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState(null);
  const [sensitivity, setSensitivity] = useState(DEFAULT_SENSITIVITY);
  // The slider position used: it's applied once the slider stops moving.
  const [applied, setApplied] = useState(DEFAULT_SENSITIVITY);
  const [left, setLeft] = useState(() => new Set()); // boxes left out, by number
  const [drawn, setDrawn] = useState([]);
  const [drag, setDrag] = useState(null);
  const [sending, setSending] = useState(null);
  const frame = useRef(null);
  const { notify } = useApp();
  const [touch] = useState(isHandheld);

  useEffect(() => {
    let live = true;
    analysePhoto(photo.image).then((a) => live && setLoaded(a), (err) => live && setError(err));
    return () => {
      live = false;
    };
  }, [photo.image]);

  useEffect(() => {
    if (sensitivity === applied) return;
    const t = setTimeout(() => {
      setApplied(sensitivity);
      setLeft(new Set());
    }, 250);
    return () => clearTimeout(t);
  }, [sensitivity, applied]);

  const found = useMemo(() => (loaded ? loaded.boxesAt(applied) : []), [loaded, applied]);
  const boxes = [...found.filter((_, i) => !left.has(i)), ...drawn];
  const many = found.length + drawn.length > 30; // too many to number: outlines only

  // Where the pointer is on the photo, as fractions.
  const at = (e) => {
    const r = frame.current.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };
  const dragBox = drag && {
    left: Math.min(drag.x0, drag.x1),
    top: Math.min(drag.y0, drag.y1),
    width: Math.abs(drag.x1 - drag.x0),
    height: Math.abs(drag.y1 - drag.y0),
  };

  async function send() {
    if (sending || !boxes.length) return;
    setSending({ done: 0, total: boxes.length });
    setError(null);
    const { img } = loaded;
    const pieces = [];
    try {
      for (const [k, box] of boxes.entries()) {
        const blob = await cropToBlob(img, cropRect(box, img.naturalWidth, img.naturalHeight));
        pieces.push(await api.uploadPhoto(sessionId, blob, { parent: photo.id, box, piece: k + 1, pieces: boxes.length }));
        setSending({ done: k + 1, total: boxes.length });
      }
      await onSplit(pieces);
    } catch (err) {
      setSending(null);
      if (!pieces.length) return setError(err);
      // Pieces already sent stay in the list; mark the photo split so it isn't done twice.
      notify(`Only ${pieces.length} of ${boxes.length} pieces were sent: ${err.message}`, 'error');
      onSplit(pieces);
    }
  }

  const style = (b) => ({
    left: `${b.left * 100}%`,
    top: `${b.top * 100}%`,
    width: `${b.width * 100}%`,
    height: `${b.height * 100}%`,
  });
  let number = 0;

  return (
    <div className="photo-result split">
      <div
        ref={frame}
        className={`photo-frame split-frame ${sending ? '' : 'drawable'} ${many ? 'many' : ''}`}
        onPointerDown={(e) => {
          if (sending || !loaded || e.button > 0) return;
          const p = at(e);
          frame.current.setPointerCapture?.(e.pointerId);
          setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const p = at(e);
          setDrag((d) => d && { ...d, x1: p.x, y1: p.y });
        }}
        onPointerUp={() => {
          if (dragBox && dragBox.width >= MIN_DRAWN && dragBox.height >= MIN_DRAWN) setDrawn((list) => [...list, dragBox]);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        <img src={photo.image} alt="Your photo" draggable={false} />
        {found.map((b, i) => {
          const out = left.has(i);
          return (
            <button
              key={`f${i}`}
              className={`split-box ${out ? 'out' : ''}`}
              style={style(b)}
              title={out ? 'Left out: click to include it again' : 'Click to leave this out'}
              disabled={Boolean(sending)}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                setLeft((s) => {
                  const next = new Set(s);
                  next.has(i) ? next.delete(i) : next.add(i);
                  return next;
                })
              }
            >
              <span>{out ? '×' : ++number}</span>
            </button>
          );
        })}
        {drawn.map((b, i) => (
          <button
            key={`d${i}`}
            className="split-box drawn"
            style={style(b)}
            title="Click to remove this box"
            disabled={Boolean(sending)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setDrawn((list) => list.filter((_, k) => k !== i))}
          >
            <span>{++number}</span>
          </button>
        ))}
        {dragBox && <div className="split-box drawing" style={style(dragBox)} />}
      </div>

      <div className="photo-answer">
        {!loaded && !error && <Spinner label="Looking for pieces…" />}
        <ErrorNote error={error} />
        {loaded && (
          <>
            <h3>{boxes.length === 1 ? '1 piece in this photo' : `${boxes.length} pieces in this photo`}</h3>
            <p className="small muted">
              Each {many ? '' : 'numbered '}box is sent to be identified on its own. {touch ? 'Tap' : 'Click'} a box to leave it out (a
              shadow, a bit of table); drag across the photo to draw a box around a piece that was missed.
            </p>
            <label className="small split-sensitivity">
              <span>Find</span>
              <span className="muted">only clear pieces</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={sensitivity}
                disabled={Boolean(sending)}
                onChange={(e) => setSensitivity(Number(e.target.value))}
              />
              <span className="muted">faint ones too</span>
            </label>
            {sending ? (
              <Spinner label={`Sending piece ${Math.min(sending.done + 1, sending.total)} of ${sending.total}…`} />
            ) : (
              <div className="row gap wrap">
                <button className="btn btn-primary" disabled={!boxes.length} onClick={send}>
                  Identify {boxes.length} piece{boxes.length === 1 ? '' : 's'} separately
                </button>
                <button className="btn" onClick={onSingle}>
                  It’s one piece
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
const MIN_PX = 8; // a drawn box must be at least this many screen pixels each way
const MIN_SIDE = 0.004; // a box can't be resized smaller than this (fraction of the photo)
const MAX_ZOOM = 8;
const TAP = 5; // a pointer that moves less than this many pixels is a tap
const CORNERS = ['nw', 'ne', 'sw', 'se'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * A photo with several pieces: shows a box around each piece found, lets you
 * zoom in, move and resize boxes, leave boxes out or draw missing ones, then
 * cuts the photo into one picture per piece and sends each to be identified
 * on its own.
 */
export default function SplitView({ sessionId, photo, onSplit, onSingle, onSkip }) {
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState(null);
  const [sensitivity, setSensitivity] = useState(DEFAULT_SENSITIVITY);
  // The slider position used: it's applied once the slider stops moving.
  const [applied, setApplied] = useState(DEFAULT_SENSITIVITY);
  // Every box: { left, top, width, height, out, drawn }, as fractions of the photo.
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [drawing, setDrawing] = useState(null);
  const [sending, setSending] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(null); // width of the photo in pixels when it fits the screen
  const [drawMode, setDrawMode] = useState(false); // on touch screens one finger pans, unless drawing
  const view = useRef(null);
  const frame = useRef(null);
  const zoomNow = useRef(1);
  const anchor = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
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
    const t = setTimeout(() => setApplied(sensitivity), 250);
    return () => clearTimeout(t);
  }, [sensitivity, applied]);

  const found = useMemo(() => (loaded ? loaded.boxesAt(applied) : []), [loaded, applied]);
  // A new slider setting starts over from the boxes found with it.
  useEffect(() => {
    setItems(found.map(({ left, top, width, height }) => ({ left, top, width, height, out: false, drawn: false })));
    setSelected(null);
  }, [found]);

  const boxes = items.filter((b) => !b.out);
  const many = items.length > 30 && zoom < 2; // too many to number: outlines only, unless zoomed in

  // The size the photo has when it fits: the whole width, at most 72% of the screen high (55% on a phone).
  useEffect(() => {
    if (!loaded || !view.current) return;
    const measure = () => {
      const v = view.current;
      if (!v) return;
      const tall = window.innerHeight * (window.matchMedia('(max-width: 760px)').matches ? 0.55 : 0.72);
      const ratio = loaded.img.naturalWidth / loaded.img.naturalHeight;
      setFit(Math.max(50, Math.min(v.clientWidth, tall * ratio)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(view.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [loaded]);

  /** Zooms so that the point under (x, y) on the screen stays where it is. */
  function zoomTo(z, x, y) {
    const v = view.current?.getBoundingClientRect();
    const f = frame.current?.getBoundingClientRect();
    if (!v || !f) return;
    z = clamp(z, 1, MAX_ZOOM);
    if (x === undefined) {
      x = v.left + v.width / 2;
      y = v.top + v.height / 2;
    }
    anchor.current = { px: (x - f.left) / f.width, py: (y - f.top) / f.height, ox: x - v.left, oy: y - v.top };
    zoomNow.current = z;
    setZoom(z);
  }
  const zoomBy = (factor, x, y) => zoomTo(zoomNow.current * factor, x, y);

  useLayoutEffect(() => {
    const a = anchor.current;
    const v = view.current;
    const f = frame.current;
    if (!a || !v || !f) return;
    anchor.current = null;
    v.scrollLeft = f.offsetLeft + a.px * f.offsetWidth - a.ox;
    v.scrollTop = f.offsetTop + a.py * f.offsetHeight - a.oy;
  }, [zoom, fit]);

  // Pinch on a trackpad (or ctrl + scroll wheel) zooms; plain scrolling moves around.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy(Math.exp(-clamp(e.deltaY, -50, 50) * 0.01), e.clientX, e.clientY);
    };
    v.addEventListener('wheel', onWheel, { passive: false });
    return () => v.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Delete leaves the chosen box out (or removes a drawn one); Escape lets go of it; + and − zoom.
  const toggleOut = (i) =>
    setItems((list) => (list[i]?.drawn ? list.filter((_, k) => k !== i) : list.map((b, k) => (k === i ? { ...b, out: !b.out } : b))));
  useEffect(() => {
    const onKey = (e) => {
      if (sending || e.target.closest?.('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) {
        e.preventDefault();
        if (!items[selected]?.out) toggleOut(selected);
        setSelected(null);
      } else if (e.key === 'Escape' && selected !== null) {
        e.stopPropagation();
        setSelected(null);
      } else if (e.key === '+' || e.key === '=') {
        zoomBy(1.5);
      } else if (e.key === '-') {
        zoomBy(1 / 1.5);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, items, sending]);

  // Where the pointer is on the photo, as fractions.
  const at = (e) => {
    const r = frame.current.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) };
  };
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const setItem = (i, box) => setItems((list) => list.map((b, k) => (k === i ? { ...b, ...box } : b)));

  function onPointerDown(e) {
    if (sending || !loaded || e.button > 0 || e.target.closest('.split-bar')) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    frame.current.setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 2) {
      // Two fingers: pinch to zoom.
      gesture.current = { kind: 'pinch', start: spread(), zoom: zoomNow.current };
      setDrawing(null);
      return;
    }
    if (pointers.current.size > 2) return;
    const p = at(e);
    const boxEl = e.target.closest('[data-box]');
    const i = boxEl ? Number(boxEl.dataset.box) : null;
    const corner = e.target.dataset.corner;
    const fingers = e.pointerType === 'touch';
    const g = { down: { x: e.clientX, y: e.clientY }, start: p, index: i, moved: false };
    if (corner && i !== null) Object.assign(g, { kind: 'resize', corner, orig: items[i] });
    else if (i !== null && (!fingers || i === selected)) Object.assign(g, { kind: 'move', orig: items[i] });
    else if (fingers && !drawMode) Object.assign(g, { kind: 'pan', left: view.current.scrollLeft, top: view.current.scrollTop });
    else Object.assign(g, { kind: 'draw' });
    gesture.current = g;
  }

  function onPointerMove(e) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (pointers.current.size !== 2) return;
      const s = spread();
      if (g.start.d > 0) zoomTo((g.zoom * s.d) / g.start.d, s.x, s.y);
      return;
    }
    if (!g.moved && Math.hypot(e.clientX - g.down.x, e.clientY - g.down.y) < TAP) return;
    g.moved = true;
    const p = at(e);
    const dx = p.x - g.start.x;
    const dy = p.y - g.start.y;
    if (g.kind === 'pan') {
      view.current.scrollLeft = g.left - (e.clientX - g.down.x);
      view.current.scrollTop = g.top - (e.clientY - g.down.y);
    } else if (g.kind === 'move') {
      const o = g.orig;
      setItem(g.index, { left: clamp(o.left + dx, 0, 1 - o.width), top: clamp(o.top + dy, 0, 1 - o.height) });
      setSelected(g.index);
    } else if (g.kind === 'resize') {
      const o = g.orig;
      let [x0, y0, x1, y1] = [o.left, o.top, o.left + o.width, o.top + o.height];
      if (g.corner.includes('w')) x0 = clamp(x0 + dx, 0, x1 - MIN_SIDE);
      if (g.corner.includes('e')) x1 = clamp(x1 + dx, x0 + MIN_SIDE, 1);
      if (g.corner.includes('n')) y0 = clamp(y0 + dy, 0, y1 - MIN_SIDE);
      if (g.corner.includes('s')) y1 = clamp(y1 + dy, y0 + MIN_SIDE, 1);
      setItem(g.index, { left: x0, top: y0, width: x1 - x0, height: y1 - y0 });
    } else if (g.kind === 'draw') {
      setDrawing({ left: Math.min(g.start.x, p.x), top: Math.min(g.start.y, p.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) });
    }
  }

  function onPointerUp(e) {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    // After a pinch, the finger still down does nothing until it's lifted too.
    if (g?.kind === 'pinch' || !g) {
      if (!pointers.current.size) gesture.current = null;
      else gesture.current = { kind: 'idle' };
      return;
    }
    gesture.current = null;
    if (g.kind === 'idle') return;
    if (!g.moved) {
      // A tap: choose the box under it (or let go of the chosen one).
      setSelected((cur) => (g.index === null ? null : g.index === cur && e.pointerType !== 'touch' ? null : g.index));
    } else if (g.kind === 'draw' && drawing) {
      const r = frame.current.getBoundingClientRect();
      if (drawing.width * r.width >= MIN_PX && drawing.height * r.height >= MIN_PX) {
        setItems((list) => [...list, { ...drawing, out: false, drawn: true }]);
        setSelected(items.length);
      }
    }
    setDrawing(null);
  }

  function onPointerCancel(e) {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) gesture.current = null;
    setDrawing(null);
  }

  async function send() {
    if (sending || !boxes.length) return;
    setSelected(null);
    setSending({ done: 0, total: boxes.length });
    setError(null);
    const { img } = loaded;
    const pieces = [];
    try {
      for (const [k, b] of boxes.entries()) {
        const box = { left: b.left, top: b.top, width: b.width, height: b.height };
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
  const chosen = selected !== null ? items[selected] : null;

  return (
    <div className="photo-result split">
      <div className="split-viewport" ref={view}>
        {fit && (
          <div
            ref={frame}
            className={`photo-frame split-frame ${sending ? '' : 'editable'} ${many ? 'many' : ''}`}
            style={fit ? { width: `${fit * zoom}px` } : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
          >
            <img src={photo.image} alt="Your photo" draggable={false} />
            {items.map((b, i) => (
              <div
                key={i}
                data-box={i}
                role="button"
                aria-label={b.out ? 'Box left out' : `Box ${number + 1}`}
                className={`split-box ${b.out ? 'out' : ''} ${b.drawn ? 'drawn' : ''} ${i === selected ? 'selected' : ''}`}
                style={style(b)}
              >
                <span>{b.out ? '×' : ++number}</span>
                {i === selected && !sending && CORNERS.map((c) => <i key={c} data-corner={c} className={`handle ${c}`} />)}
              </div>
            ))}
            {drawing && <div className="split-box drawing" style={style(drawing)} />}
            {chosen && !sending && (
              <div
                className={`split-bar ${chosen.top + chosen.height > 0.85 ? 'above' : ''}`}
                style={{ left: `${Math.min(chosen.left, 0.8) * 100}%`, top: `${(chosen.top + chosen.height > 0.85 ? chosen.top : chosen.top + chosen.height) * 100}%` }}
              >
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    toggleOut(selected);
                    if (chosen.drawn) setSelected(null);
                  }}
                >
                  {chosen.drawn ? 'Remove box' : chosen.out ? 'Include it' : 'Leave out'}
                </button>
                <button className="btn btn-sm" onClick={() => setSelected(null)} aria-label="Done with this box">
                  ✓
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="photo-answer">
        {!loaded && !error && <Spinner label="Looking for pieces…" />}
        <ErrorNote error={error} />
        {loaded && (
          <>
            <h3>{boxes.length === 1 ? '1 piece in this photo' : `${boxes.length} pieces in this photo`}</h3>
            <p className="small muted">
              Each box is sent to be identified on its own. {touch ? 'Tap' : 'Click'} a box to move it, resize it from its
              corners, or leave it out (a shadow, a bit of table).{' '}
              {touch
                ? 'Pinch to zoom; turn on “Draw boxes” to add a box around a piece that was missed.'
                : 'Drag across the photo to draw a box around a piece that was missed. Zoom with the buttons, + and −, or pinch (ctrl + scroll).'}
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
            <div className="split-tools">
              <div className="zoom-controls" role="group" aria-label="Zoom">
                <button className="btn btn-sm" onClick={() => zoomBy(1 / 1.5)} disabled={zoom <= 1} aria-label="Zoom out">
                  −
                </button>
                <span className="small zoom-level">{Math.round(zoom * 100)}%</span>
                <button className="btn btn-sm" onClick={() => zoomBy(1.5)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
                  +
                </button>
                <button className="btn btn-sm" onClick={() => zoomTo(1)} disabled={zoom === 1}>
                  Fit
                </button>
              </div>
              {touch && (
                <button className={`btn btn-sm ${drawMode ? 'btn-primary' : ''}`} onClick={() => setDrawMode((d) => !d)} aria-pressed={drawMode}>
                  ✏️ Draw boxes
                </button>
              )}
            </div>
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
                {onSkip && (
                  <button className="btn" onClick={onSkip}>
                    Skip this photo
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

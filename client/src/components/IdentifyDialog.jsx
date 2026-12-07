import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { guessLabel, isHandheld, shrinkPhoto } from '../photo.js';
import SplitView, { countPieces } from './SplitView.jsx';
import { BrickImage, ColorDot, ErrorNote, Modal, PieceIds, Spinner, Stepper } from './ui.jsx';

const SESSION_KEY = 'captureSession';
const HANDLED = { orphan: 'Added to orphans', set: 'Put back', skipped: 'Skipped', split: 'Split into pieces' };
const HANDLED_LONG = {
  orphan: 'Added to the orphan pile.',
  set: 'Put back into its set.',
  skipped: 'Skipped.',
  split: 'Split into separate pieces, each identified on its own.',
};

/**
 * Identify pieces from photos taken with the iPhone (via QR code) or chosen on
 * this Mac, then add them to the orphan pile or give them back to a set.
 */
export default function IdentifyDialog({ onClose, onChanged }) {
  const { refreshStats, notify } = useApp();
  const [session, setSession] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState(null);
  const [uploading, setUploading] = useState(0);
  const [colors, setColors] = useState([]);
  const [showDone, setShowDone] = useState(false);
  const fileInput = useRef(null);
  const cameraInput = useRef(null);
  const mainArea = useRef(null);
  const sideArea = useRef(null);
  // On a phone or tablet, use its own camera; the QR code is for the computer.
  const [handheld] = useState(isHandheld);
  const [useOtherPhone, setUseOtherPhone] = useState(false);
  const ownCamera = handheld && !useOtherPhone;
  const seen = useRef(new Set());
  // A finished photo stays on screen only if it was clicked in the list.
  const pinned = useRef(null);
  // Photos of several pieces: how many pieces each seems to hold, and whether
  // the user chose to split it ('split') or treat it as one piece ('single').
  const [pieceCounts, setPieceCounts] = useState({});
  const [modes, setModes] = useState({});
  // A photo that came in from the phone while another one was being worked on.
  const [arrived, setArrived] = useState(null);
  // Adding all the sure ones: { done, total }, and whether to stop.
  const [bulk, setBulk] = useState(null);
  const stopBulk = useRef(false);
  const selectedNow = useRef(null);
  useEffect(() => {
    selectedNow.current = selected;
  }, [selected]);

  useEffect(() => {
    api
      .captureSession(localStorage.getItem(SESSION_KEY))
      .then((s) => {
        localStorage.setItem(SESSION_KEY, s.id);
        setSession(s);
      }, setError);
    api.colors().then(setColors, () => {});
  }, []);

  const poll = useCallback(async () => {
    if (!session) return;
    try {
      const s = await api.capturePhotos(session.id);
      setPhotos(s.photos);
      // Stay on the photo being worked on; otherwise go to the next one that
      // still needs doing (new arrivals first, in the order they came).
      // Finished photos aren't shown.
      const fresh = s.photos.filter((p) => !seen.current.has(p.id));
      fresh.forEach((p) => seen.current.add(p.id));
      const cur = selectedNow.current;
      const current = s.photos.find((p) => p.id === cur);
      if (current && (!current.handled || pinned.current === cur)) {
        // Busy with another photo: say a new one came in, rather than jumping to it.
        const arrival = fresh.find((p) => !p.parent && !p.handled);
        if (arrival) setArrived(arrival.id);
      } else {
        setSelected((fresh.filter((p) => !p.handled).at(-1) ?? oldestOpen(s.photos))?.id ?? null);
      }
    } catch (err) {
      if (err.status === 404) {
        localStorage.removeItem(SESSION_KEY);
        api.captureSession().then((s) => {
          localStorage.setItem(SESSION_KEY, s.id);
          setSession(s);
        });
      }
    }
  }, [session]);

  useEffect(() => {
    poll();
    const t = setInterval(poll, 1500);
    return () => clearInterval(t);
  }, [poll]);

  async function upload(files) {
    let first = true;
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const p = await api.uploadPhoto(session.id, await shrinkPhoto(file));
        seen.current.add(p.id);
        // Show the photo just chosen straight away (the first one, if several).
        if (first) {
          first = false;
          pinned.current = null;
          setSelected(p.id);
          setArrived((a) => (a === p.id ? null : a));
        }
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setUploading((n) => n - 1);
      }
    }
    poll();
  }

  // Several photos at once (a group of the same piece, or all that's left).
  async function markHandled(list, handled) {
    const ids = new Set(list.map((p) => p.id));
    await api.markPhotos(session.id, [...ids], handled);
    ids.forEach((id) => seen.current.add(id));
    pinned.current = null;
    // Move on to the next photo that still needs doing, or to "waiting".
    setPhotos((all) => all.map((p) => (ids.has(p.id) ? { ...p, handled } : p)));
    setSelected(nextOpen(list[0], ids, photos)?.id ?? null);
    poll();
    refreshStats();
    onChanged?.();
  }

  // Adds every piece Brickognize is sure about, in the colour it saw, a group at a time.
  async function addSure() {
    const todo = groups.filter((g) => isSure(g[0]));
    const count = todo.reduce((n, g) => n + g.length, 0);
    const location = localStorage.getItem('orphanLocation') || '';
    if (
      !window.confirm(
        `Add ${count} piece${count === 1 ? '' : 's'} (${todo.length} kind${todo.length === 1 ? '' : 's'}) to the orphan pile` +
          `${location ? `, kept in “${location}”` : ''}? Pieces a set is missing are left for you to put back.`,
      )
    ) {
      return;
    }
    stopBulk.current = false;
    let added = 0;
    let left = 0;
    setBulk({ done: 0, total: todo.length });
    for (const [k, g] of todo.entries()) {
      if (stopBulk.current) break;
      try {
        const match = g[0].result.matches[0];
        const want = predictedColorIds(g[0].result, colors)[0];
        const { candidates = [] } = await api.lookup(match.id);
        const options = candidates.filter((c) => want && c.color_id === want.color_id);
        const v = options.find((c) => c.part_num === match.id) ?? options[0];
        if (!v || v.needed_by?.length) {
          left += g.length;
        } else {
          await api.addOrphan({ ...v, quantity: g.length, location });
          await api.markPhotos(session.id, g.map((p) => p.id), 'orphan');
          g.forEach((p) => seen.current.add(p.id));
          added += g.length;
        }
      } catch {
        left += g.length;
      }
      setBulk({ done: k + 1, total: todo.length });
    }
    setBulk(null);
    notify(
      `Added ${added} piece${added === 1 ? '' : 's'} to the orphan pile.` +
        (left ? ` ${left} left for you to check (a set needs them, or the colour isn't known).` : ''),
      added ? 'good' : undefined,
    );
    poll();
    refreshStats();
    onChanged?.();
  }

  async function skipAll() {
    const n = openPhotos.length;
    if (!window.confirm(`Skip all ${n} photo${n === 1 ? '' : 's'} and pieces still to do? Nothing is added.`)) return;
    try {
      await markHandled(openPhotos, 'skipped');
      setArrived(null);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  // The photo was cut into pieces: go through them in order, starting with the first.
  async function splitDone(parent, pieces) {
    pieces.forEach((p) => seen.current.add(p.id));
    seen.current.add(parent.id);
    pinned.current = null;
    await api.markPhoto(session.id, parent.id, { handled: 'split' }).catch(() => {});
    setPhotos((list) => [...[...pieces].reverse(), ...list.map((p) => (p.id === parent.id ? { ...p, handled: 'split' } : p))]);
    setSelected(pieces[0].id);
    poll();
  }

  const photo = photos.find((p) => p.id === selected);

  // A new whole photo: look for several pieces in it (in this browser).
  const checkPieces = photo && !photo.parent && !photo.handled && !modes[photo.id] && pieceCounts[photo.id] === undefined;
  useEffect(() => {
    if (!checkPieces) return;
    const { id, image } = photo;
    countPieces(image).then((n) => setPieceCounts((c) => ({ ...c, [id]: n })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkPieces, photo?.id]);
  // Pieces and finished photos are always shown on their own (a split photo isn't split twice).
  const mode = !photo
    ? null
    : photo.parent || photo.handled
      ? 'single'
      : (modes[photo.id] ?? (checkPieces ? 'checking' : pieceCounts[photo.id] >= 2 ? 'split' : 'single'));
  const setMode = (m) => setModes((all) => ({ ...all, [photo.id]: m }));

  // On a phone the answer is below the camera buttons: show the answer when a
  // photo comes in, and go back up to "Take a photo" once it's been handled.
  // Runs again when the answer arrives, because the page has grown by then.
  const status = photo?.status;
  useEffect(() => {
    if (!handheld) return;
    const t = setTimeout(() => (selected ? mainArea : sideArea).current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    return () => clearTimeout(t);
  }, [handheld, selected, status]);
  // Open photos in the order they're worked through: oldest first, pieces 1, 2, 3…
  const openPhotos = photos.filter((p) => !p.handled).reverse();
  const donePhotos = photos.filter((p) => p.handled);
  const open = openPhotos.length;
  // Pieces that look the same (same part, same colour) are dealt with together.
  const onePiece = (p) => Boolean(p.parent) || modes[p.id] === 'single' || pieceCounts[p.id] === 1;
  const groups = groupAlike(openPhotos, onePiece);
  const group = photo && !photo.handled ? (groups.find((g) => g.some((p) => p.id === photo.id)) ?? [photo]) : null;
  const isSure = (p) =>
    onePiece(p) &&
    p.status === 'identified' &&
    (p.result?.matches?.[0]?.score ?? 0) >= SURE_PART &&
    (p.result?.colors?.[0]?.score ?? 0) >= SURE_COLOR;
  const sureCount = colors.length ? groups.filter((g) => isSure(g[0])).reduce((n, g) => n + g.length, 0) : 0;
  const arrivedPhoto = arrived && arrived !== selected ? photos.find((p) => p.id === arrived && !p.handled) : null;
  const pick = (id) => {
    pinned.current = id;
    setSelected(id);
  };
  const item = (p, n = 1, active = p.id === selected) => (
    <li key={p.id}>
      <button className={`photo-item ${active ? 'active' : ''} ${p.handled ? 'handled' : ''}`} onClick={() => pick(p.id)}>
        <img src={p.image} alt="" />
        {n > 1 && <b className="photo-count">×{n}</b>}
        <span>
          {p.piece && n === 1 && (
            <span className="tiny">
              Piece {p.piece} of {p.pieces}
            </span>
          )}
          {(p.status === 'identifying' || p.status === 'queued') && <span className="spinner spinner-sm" />}
          {p.status === 'failed' && <span className="missing-label">Failed</span>}
          {p.status === 'identified' && <span className="photo-guess">{guessLabel(p.result)}</span>}
          {p.handled && <span className="tiny">✓ {HANDLED[p.handled]}</span>}
        </span>
      </button>
    </li>
  );

  return (
    <Modal title="Identify pieces from photos" onClose={onClose} wide>
      <div
        className="identify"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
          if (files.length && session) upload(files);
        }}
      >
        <ErrorNote error={error} />
        {!session && !error && <Spinner />}
        {session && (
          <>
            <aside className="identify-side" ref={sideArea}>
              {ownCamera ? (
                <>
                  <button className="btn btn-primary btn-lg" onClick={() => cameraInput.current.click()} disabled={uploading > 0}>
                    {uploading ? 'Sending…' : '📷 Take a photo'}
                  </button>
                  <button className="btn" onClick={() => fileInput.current.click()} disabled={uploading > 0}>
                    Choose from photo library
                  </button>
                  <input
                    ref={cameraInput}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    hidden
                    onChange={(e) => {
                      upload([...e.target.files]);
                      e.target.value = '';
                    }}
                  />
                  <button className="link small" onClick={() => setUseOtherPhone(true)}>
                    Use another phone instead (QR code)
                  </button>
                </>
              ) : (
                <>
                  <PhonePanel session={session} compact={photos.length > 0} />
                  <button className="btn btn-sm" onClick={() => fileInput.current.click()} disabled={uploading > 0}>
                    {uploading ? 'Sending…' : '🖼 Choose photos on this computer'}
                  </button>
                  {handheld && (
                    <button className="link small" onClick={() => setUseOtherPhone(false)}>
                      Use this device’s camera
                    </button>
                  )}
                </>
              )}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  upload([...e.target.files]);
                  e.target.value = '';
                }}
              />
              {open > 1 && (
                <div className="bulk-actions">
                  {bulk ? (
                    <div className="row gap">
                      <Spinner label={`Adding ${bulk.done + 1} of ${bulk.total}…`} />
                      <button className="btn btn-sm" onClick={() => (stopBulk.current = true)}>
                        Stop
                      </button>
                    </div>
                  ) : (
                    <>
                      {sureCount > 0 && (
                        <button
                          className="btn btn-sm btn-good"
                          onClick={addSure}
                          title="Every piece recognised with confidence, in the colour seen, goes to the orphan pile. Pieces a set needs are left for you."
                        >
                          ✓ Add the sure ones ({sureCount})
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={skipAll}>
                        Skip all ({open})
                      </button>
                    </>
                  )}
                </div>
              )}
              {open > 0 && !(ownCamera && open === 1) && (
                <>
                  <div className="small muted">
                    {open} to go{groups.length < open ? ` · ${groups.length} kinds` : ''}
                  </div>
                  <ul className="photo-list">{groups.map((g) => item(g[0], g.length, g.some((p) => p.id === selected)))}</ul>
                </>
              )}
              {donePhotos.length > 0 && (
                <>
                  <button className="link small" onClick={() => setShowDone((v) => !v)}>
                    {showDone ? '▾' : '▸'} Done ({donePhotos.length})
                  </button>
                  {showDone && <ul className="photo-list photo-list-done">{donePhotos.map(item)}</ul>}
                </>
              )}
            </aside>

            <section className="identify-main" ref={mainArea}>
              {arrivedPhoto && (
                <div className="note note-info arrived">
                  <img src={arrivedPhoto.image} alt="" />
                  <span>📷 A new photo arrived.</span>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      pick(arrivedPhoto.id);
                      setArrived(null);
                    }}
                  >
                    Show it
                  </button>
                  <button className="link small" onClick={() => setArrived(null)}>
                    Later
                  </button>
                </div>
              )}
              {!photo ? (
                <div className="identify-empty">
                  <h3>{donePhotos.length ? 'All done ✓ Ready for the next piece' : 'Waiting for a photo…'}</h3>
                  <p className="muted">
                    {ownCamera
                      ? 'Tap “Take a photo”.'
                      : 'Take a photo with your iPhone, or drop a photo here.'}{' '}
                    Close up, on a plain background. Several pieces in one photo are fine: spread them out
                    so they don’t touch.
                  </p>
                </div>
              ) : mode === 'checking' ? (
                <Spinner label="Looking for pieces…" />
              ) : mode === 'split' ? (
                <SplitView
                  key={photo.id}
                  sessionId={session.id}
                  photo={photo}
                  onSplit={(pieces) => splitDone(photo, pieces)}
                  onSingle={() => setMode('single')}
                  onSkip={() => markHandled([photo], 'skipped').catch((err) => notify(err.message, 'error'))}
                />
              ) : (
                <PhotoResult
                  key={photo.id}
                  photo={photo}
                  group={group ?? [photo]}
                  parent={photo.parent ? photos.find((p) => p.id === photo.parent) : null}
                  colors={colors}
                  keys={!handheld}
                  onRetry={() => api.markPhoto(session.id, photo.id, { retry: true }).then(poll)}
                  onHandled={(handled, list) => markHandled(list ?? [photo], handled)}
                  onSplit={!photo.parent && !photo.handled ? () => setMode('split') : null}
                />
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}

// Brickognize is "sure" about a piece at these scores (for "Add the sure ones").
const SURE_PART = 0.6;
const SURE_COLOR = 0.4;

/** The photo that has waited longest and still needs doing. */
function oldestOpen(photos) {
  return photos.filter((p) => !p.handled).at(-1) ?? null;
}

/**
 * After some photos are done: the next open one after them in the order
 * they're worked through (the next piece of the same photo), else the first.
 */
function nextOpen(done, doneIds, photos) {
  const order = photos.filter((p) => !p.handled).reverse();
  const at = order.findIndex((p) => p.id === done.id);
  const rest = (list) => list.find((p) => !doneIds.has(p.id));
  return rest(order.slice(at + 1)) ?? rest(order) ?? null;
}

/**
 * Open photos in groups of the same piece: identified, single pieces with the
 * same best guess for the part and the colour. Everything else stands alone.
 */
function groupAlike(openPhotos, onePiece) {
  const groups = new Map();
  for (const p of openPhotos) {
    const m = p.result?.matches?.[0];
    const key = p.status === 'identified' && m && onePiece(p) ? `${m.id}|${p.result.colors?.[0]?.id ?? ''}` : p.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  return [...groups.values()];
}

function PhonePanel({ session, compact }) {
  if (!session.phoneReady) {
    const why = {
      host: (
        <>
          To use your iPhone, add <code>HOST=0.0.0.0</code> to the <code>.env</code> file and restart the app. If the Mac asks
          whether to allow incoming connections, click <strong>Allow</strong>.
        </>
      ),
      network: <>This Mac doesn’t seem to be on a network, so the iPhone can’t reach it.</>,
      build: (
        <>
          The phone page needs the built app: start it with <code>npm start</code> (not <code>npm run dev</code>).
        </>
      ),
    }[session.reason];
    return <div className="note note-info small">{why}</div>;
  }
  return (
    <div className={`phone-panel ${compact ? 'compact' : ''}`}>
      <img src={session.qr} alt="QR code for the iPhone camera page" />
      <div>
        <strong>Scan with your iPhone camera</strong>
        {!compact && (
          <p className="small muted">
            It opens a camera page. Photos you take there show up here. Your iPhone must be on the same Wi-Fi as this Mac.
          </p>
        )}
        <div className="tiny">{session.phoneUrl}</div>
      </div>
    </div>
  );
}

/** The predicted colours, translated from BrickLink to Rebrickable colour ids. */
function predictedColorIds(result, colors) {
  return (result?.colors ?? [])
    .map((pc) => {
      const c =
        colors.find((x) => x.bricklink_ids.includes(pc.id)) ??
        colors.find((x) => x.name.toLowerCase() === pc.name?.toLowerCase());
      return c ? { color_id: c.id, score: pc.score, name: pc.name } : null;
    })
    .filter(Boolean);
}

const SHOWN_COLOURS = 8;

function PhotoResult({ photo, group, parent, colors, keys, onRetry, onHandled, onSplit }) {
  const { notify } = useApp();
  const result = photo.result;
  const [matchId, setMatchId] = useState(result?.matches?.[0]?.id ?? null);
  const [lookup, setLookup] = useState(null);
  const [looking, setLooking] = useState(false);
  const [variantKey, setVariantKey] = useState(null);
  const [allColours, setAllColours] = useState(false);
  // Others in the group that aren't the same piece after all.
  const [excluded, setExcluded] = useState(() => new Set());
  const chosen = [photo, ...group.filter((p) => p.id !== photo.id && !excluded.has(p.id))];
  const [typedQuantity, setQuantity] = useState(null);
  const quantity = typedQuantity ?? chosen.length;
  const [location, setLocation] = useState(() => localStorage.getItem('orphanLocation') || '');
  const [busy, setBusy] = useState(false);
  const [redo, setRedo] = useState(false);
  const finished = Boolean(photo.handled) && !redo;

  useEffect(() => {
    if (!matchId && result?.matches?.[0]) setMatchId(result.matches[0].id);
  }, [result, matchId]);

  // The list is checked for news every 1.5 s, and each check brings a new copy
  // of the result: depend on what it says, not on the copy.
  const colorGuess = JSON.stringify(result?.colors ?? []);
  const predicted = useMemo(() => predictedColorIds({ colors: JSON.parse(colorGuess) }, colors), [colorGuess, colors]);

  // Load the colours this part comes in (and which sets need it).
  useEffect(() => {
    if (!matchId) return;
    let live = true;
    setLooking(true);
    setLookup(null);
    api
      .lookup(matchId)
      .then((r) => live && setLookup(r))
      .catch((err) => live && setLookup({ candidates: [], warning: err.message }))
      .finally(() => live && setLooking(false));
    return () => {
      live = false;
    };
  }, [matchId]);

  const keyOf = (c) => `${c.part_num}|${c.color_id}|${c.element_id ?? ''}`;
  const variants = useMemo(() => {
    const list = lookup?.candidates ?? [];
    const score = (c) => {
      const p = predicted.findIndex((x) => x.color_id === c.color_id);
      return (c.needed_by?.length ? -1000 : 0) + (p === -1 ? 100 : p);
    };
    // Needed by a set first, then the predicted colours, then the rest.
    return [...list].sort((a, b) => score(a) - score(b));
  }, [lookup, predicted]);

  // Start on the predicted colour, but keep a colour picked by hand while it's still on offer.
  useEffect(() => {
    if (!variants.length) return setVariantKey(null);
    setVariantKey((cur) => {
      if (cur && variants.some((c) => keyOf(c) === cur)) return cur;
      const best = variants.find((c) => predicted.some((p) => p.color_id === c.color_id)) ?? variants[0];
      return keyOf(best);
    });
  }, [variants, predicted]);

  const variant = variants.find((c) => keyOf(c) === variantKey);
  const match = result?.matches?.find((m) => m.id === matchId);
  // The likely colours, and the chosen one; the rest only when asked for.
  const shown = allColours ? variants : variants.filter((c, i) => i < SHOWN_COLOURS || keyOf(c) === variantKey);
  const canAct = !finished && photo.status === 'identified' && Boolean(variant || (!looking && match));

  async function addToOrphans() {
    if (busy || !canAct) return;
    setBusy(true);
    try {
      localStorage.setItem('orphanLocation', location);
      const piece = variant ?? {
        part_num: match.id,
        part_name: match.name,
        image_url: match.image_url,
        color_name: result.colors?.[0]?.name ?? null,
      };
      const o = await api.addOrphan({ ...piece, quantity, location });
      notify(o.merged ? `Added ${quantity} more (now ${o.quantity} in the pile)` : `Added ${quantity} to the orphan pile`);
      await onHandled('orphan', chosen);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    if (busy) return;
    setBusy(true);
    try {
      await onHandled('skipped', chosen);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function giveBack(n) {
    if (busy) return;
    setBusy(true);
    try {
      const put = Math.min(quantity, n.missing_qty);
      await api.setMissing(n.set_part_id, n.missing_qty - put);
      notify(`Put ${put} back into ${n.set_num} ${n.set_name} 🎉`, 'good');
      // Photos of pieces that didn't fit in the set stay to be done.
      await onHandled('set', put >= chosen.length ? chosen : chosen.slice(0, put));
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  // Enter adds to the orphan pile, S skips (not while typing).
  const keyActions = useRef({});
  keyActions.current = { addToOrphans, skip };
  useEffect(() => {
    if (!keys || !canAct) return;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      const inPicker = e.target.closest?.('.matches, .candidates, .group-thumbs');
      if (e.target.closest?.('button') && !inPicker) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        keyActions.current.addToOrphans();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        keyActions.current.skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys, canAct]);

  const same = chosen.length;
  const others = group.filter((p) => p.id !== photo.id);

  return (
    <div className="photo-result">
      <div className="photo-frame">
        <img src={photo.image} alt="Your photo" />
        {result?.box && <div className="photo-box" style={boxStyle(result.box)} />}
      </div>

      <div className="photo-answer">
        {photo.piece && (
          <div className="piece-context">
            {parent && (
              <div className="piece-context-frame">
                <img src={parent.image} alt="" />
                {chosen
                  .filter((p) => p.parent === parent.id && p.id !== photo.id)
                  .map((p) => (
                    <div key={p.id} className="photo-box also" style={boxStyle(p.box)} />
                  ))}
                <div className="photo-box" style={boxStyle(photo.box)} />
              </div>
            )}
            <strong>
              Piece {photo.piece} of {photo.pieces}
              {!finished && same > 1 ? ` + ${same - 1} more like it` : ''}
            </strong>
          </div>
        )}
        {onSplit && !finished && (
          <button className="link small split-link" onClick={onSplit}>
            Several pieces in this photo? Split it
          </button>
        )}
        {finished && (
          <div className="note note-good">
            ✓ {HANDLED_LONG[photo.handled]}{' '}
            <button className="link small" onClick={() => setRedo(true)}>
              Do something else with it
            </button>
          </div>
        )}
        {!finished && others.length > 0 && (
          <div className="group-pick">
            <div className="small">
              <strong>{group.length} pieces look the same.</strong> Untick any that aren’t.
            </div>
            <div className="group-thumbs">
              <span className="group-thumb fixed" title="This photo">
                <img src={photo.image} alt="" />
              </span>
              {others.map((p) => {
                const off = excluded.has(p.id);
                return (
                  <button
                    key={p.id}
                    className={`group-thumb ${off ? 'off' : ''}`}
                    aria-pressed={!off}
                    title={off ? 'Not included: click to include' : 'Click if this one is different'}
                    onClick={() => {
                      setExcluded((s) => {
                        const next = new Set(s);
                        next.has(p.id) ? next.delete(p.id) : next.add(p.id);
                        return next;
                      });
                      setQuantity(null);
                    }}
                  >
                    <img src={p.image} alt="" />
                    <span>{off ? '' : '✓'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {!finished && photo.status === 'identifying' && <Spinner label="Identifying the piece…" />}
        {!finished && photo.status === 'queued' && <Spinner label="Waiting its turn to be identified…" />}
        {!finished && photo.status === 'failed' && (
          <div className="note note-error">
            Couldn’t identify this photo: {photo.error}{' '}
            <button className="btn btn-sm" onClick={onRetry}>
              Try again
            </button>
          </div>
        )}
        {!finished && photo.status === 'identified' && !result.matches.length && (
          <div className="note note-warn">No LEGO piece recognised. Try a closer photo on a plain background.</div>
        )}

        {!finished && photo.status === 'identified' && result.matches.length > 0 && (
          <>
            <h3>What is it?</h3>
            {result.matches[0].score < 0.5 && (
              <div className="note note-warn small">Not sure about this one — check the other guesses, or retake the photo closer.</div>
            )}
            <div className="matches">
              {result.matches.map((m) => (
                <button key={m.id} className={`match ${m.id === matchId ? 'active' : ''}`} onClick={() => setMatchId(m.id)} title={m.name}>
                  <BrickImage url={m.image_url} />
                  <span className="match-name">{m.name}</span>
                  <span className="tiny">
                    #{m.id} · {Math.round((m.score ?? 0) * 100)}%
                  </span>
                </button>
              ))}
            </div>

            <h3>Which colour?</h3>
            {predicted.length > 0 && (
              <p className="small muted">
                Looks like {predicted.map((p) => `${p.name} (${Math.round((p.score ?? 0) * 100)}%)`).join(', ')}.
              </p>
            )}
            {looking && <Spinner label="Loading colours…" />}
            {lookup?.warning && !variants.length && <div className="note note-info small">{lookup.warning}</div>}
            {variants.length > 0 && (
              <div className="candidates">
                {shown.map((c) => (
                  <button
                    key={keyOf(c)}
                    className={`choice ${keyOf(c) === variantKey ? 'active' : ''} ${c.needed_by?.length ? 'needed-choice' : ''}`}
                    onClick={() => setVariantKey(keyOf(c))}
                    title={`${c.part_name} — ${c.color_name}`}
                  >
                    <BrickImage url={c.image_url} elementId={c.element_id} />
                    <span>{c.color_name}</span>
                    {predicted.some((p) => p.color_id === c.color_id) && <span className="tiny">predicted</span>}
                    {c.needed_by?.length > 0 && <span className="tiny needed-tag">★ needed</span>}
                  </button>
                ))}
                {variants.length > shown.length && (
                  <button className="choice more-colours" onClick={() => setAllColours(true)}>
                    All {variants.length} colours…
                  </button>
                )}
              </div>
            )}

            {canAct && (
              <div className="identify-actions">
                <div className="identify-pick">
                  <BrickImage url={variant?.image_url ?? match.image_url} elementId={variant?.element_id} />
                  <div>
                    <PieceIds elementId={variant?.element_id} partNum={variant?.part_num ?? match.id} />
                    <div>{variant?.part_name ?? match.name}</div>
                    {variant ? <ColorDot rgb={variant.color_rgb} name={variant.color_name} /> : <span className="small muted">Colour unknown</span>}
                    {variant?.orphan_qty > 0 && <div className="tiny">{variant.orphan_qty} already in the orphan pile</div>}
                  </div>
                </div>

                {variant?.needed_by?.map((n) => (
                  <div key={n.set_part_id} className="needed">
                    <div>
                      ★ <Link to={`/sets/${n.set_id}`}>{n.set_num}</Link> {n.set_name} is missing {n.missing_qty} of these
                      {n.is_spare ? ' (spare)' : ''}!
                    </div>
                    <button className="btn btn-good btn-sm" disabled={busy} onClick={() => giveBack(n)}>
                      Put {Math.min(quantity, n.missing_qty)} back into {n.set_num}
                    </button>
                  </div>
                ))}

                <div className="row gap wrap">
                  <label className="small">
                    How many
                    <Stepper value={quantity} min={1} max={999} onChange={setQuantity} />
                  </label>
                  <label className="small grow">
                    Kept in
                    <input className="input-sm" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Shoe box" />
                  </label>
                </div>
              </div>
            )}
          </>
        )}
        {!finished && photo.status !== 'identifying' && photo.status !== 'queued' && (
          <div className="identify-buttons">
            {canAct && (
              <button className="btn btn-primary" disabled={busy} onClick={addToOrphans}>
                Add {quantity} to orphan pieces
              </button>
            )}
            <button className="btn" disabled={busy} onClick={skip}>
              Skip{same > 1 ? ` ${same}` : ''}
            </button>
            {keys && canAct && <span className="tiny muted">Enter adds · S skips</span>}
          </div>
        )}
      </div>
    </div>
  );
}

const boxStyle = (b) => ({
  left: `${b.left * 100}%`,
  top: `${b.top * 100}%`,
  width: `${b.width * 100}%`,
  height: `${b.height * 100}%`,
});

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import IdentifyDialog from '../components/IdentifyDialog.jsx';
import SamePiece from '../components/SamePiece.jsx';
import { BrickImage, ColorDot, EmptyState, ErrorNote, PieceIds, Spinner, Stepper } from '../components/ui.jsx';

export default function OrphansPage() {
  const { refreshStats, notify } = useApp();
  const [orphans, setOrphans] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [neededOnly, setNeededOnly] = useState(false);
  const [identifying, setIdentifying] = useState(false);

  const load = useCallback(() => api.orphans().then(setOrphans, setError), []);
  useEffect(() => {
    load();
  }, [load]);

  const changed = useCallback(() => {
    load();
    refreshStats();
  }, [load, refreshStats]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (orphans ?? [])
      .filter((o) => !neededOnly || o.needed_by.length)
      .filter(
        (o) =>
          !q ||
          [o.element_id, o.part_num, o.part_name, o.color_name, o.location, o.notes].some(
            (v) => v && String(v).toLowerCase().includes(q),
          ),
      );
  }, [orphans, query, neededOnly]);

  const pieces = (orphans ?? []).reduce((n, o) => n + o.quantity, 0);
  const neededCount = (orphans ?? []).filter((o) => o.needed_by.length).length;
  const exact = query.trim() && shown.some((o) => o.element_id === query.trim() || o.part_num === query.trim());

  return (
    <>
      <section className="hero">
        <div>
          <h1>Orphan pieces</h1>
          <p className="muted">
            Loose pieces we found but couldn’t place. {orphans && `${pieces} piece${pieces === 1 ? '' : 's'} of ${orphans.length} kind${orphans.length === 1 ? '' : 's'}.`}
            {neededCount > 0 && <strong className="good"> {neededCount} kind{neededCount === 1 ? ' is' : 's are'} missing from a set!</strong>}
          </p>
        </div>
        <button className="btn btn-primary btn-lg" onClick={() => setIdentifying(true)}>
          📷 Identify piece
        </button>
      </section>
      {identifying && <IdentifyDialog onChanged={changed} onClose={() => setIdentifying(false)} />}

      <AddOrphan onAdded={changed} notify={notify} />

      <section className="toolbar">
        <input
          className="search search-big"
          type="search"
          placeholder="Is it in the pile? Type an element ID, part # or colour…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="toggle">
          <input type="checkbox" checked={neededOnly} onChange={(e) => setNeededOnly(e.target.checked)} /> Only pieces a set
          is missing
        </label>
      </section>
      {query.trim() && orphans && (
        <div className={`note ${exact ? 'note-good' : 'note-info'}`}>
          {exact ? `Yes! ${query.trim()} is in the orphan pile.` : `${query.trim()} is not in the orphan pile (no exact match).`}
        </div>
      )}

      <ErrorNote error={error} />
      {!orphans && !error && <Spinner />}
      {orphans && orphans.length === 0 && (
        <EmptyState title="The orphan pile is empty">
          <p>When you find a loose piece that doesn’t belong to a set you’re counting, add it above.</p>
        </EmptyState>
      )}

      <div className="grid grid-pieces">
        {shown.map((o) => (
          <OrphanTile key={o.id} orphan={o} onChanged={changed} notify={notify} />
        ))}
      </div>
    </>
  );
}

function OrphanTile({ orphan: o, onChanged, notify }) {
  const [editing, setEditing] = useState(false);
  const [location, setLocation] = useState(o.location ?? '');

  async function setQty(q) {
    if (q === 0 && !confirm('Remove this piece from the orphan list?')) return;
    await api.updateOrphan(o.id, { quantity: q });
    onChanged();
  }

  async function give(n) {
    try {
      const r = await api.useOrphan(o.id, n.set_part_id, 1);
      notify(`Moved ${r.moved} into ${n.set_num} ${n.set_name}`);
    } catch (err) {
      notify(err.message, 'error');
    }
    onChanged();
  }

  return (
    <div className={`card piece-card ${o.needed_by.length ? 'is-needed' : ''}`}>
      <div className="card-media piece-media">
        <BrickImage url={o.image_url} elementId={o.element_id} alt={o.part_name} />
        <span className="qty-tag">×{o.quantity}</span>
      </div>
      <div className="card-body">
        <PieceIds elementId={o.element_id} partNum={o.part_num ?? '?'} />
        <div className="piece-name" title={o.part_name}>
          {o.part_name || <span className="muted">Unnamed piece</span>}
        </div>
        <ColorDot rgb={o.color_rgb} name={o.color_name} />
        <SamePiece partNum={o.part_num} same={o.same_parts} onChanged={onChanged} notify={notify} />
        {editing ? (
          <form
            className="row gap"
            onSubmit={async (e) => {
              e.preventDefault();
              await api.updateOrphan(o.id, { location });
              setEditing(false);
              onChanged();
            }}
          >
            <input className="grow input-sm" autoFocus value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Where is it?" />
            <button className="btn btn-sm">OK</button>
          </form>
        ) : (
          <button className="link small" onClick={() => setEditing(true)}>
            📦 {o.location || 'Add where it is kept'}
          </button>
        )}
        <div className="missing-row">
          <span className="muted">Count</span>
          <Stepper value={o.quantity} max={9999} onChange={setQty} label="Count" />
        </div>
        {o.needed_by.map((n) => (
          <div key={n.set_part_id} className="needed">
            <div>
              ★ <Link to={`/sets/${n.set_id}`}>{n.set_num}</Link> is missing {n.missing_qty}
            </div>
            <button className="btn btn-good btn-sm" onClick={() => give(n)}>
              Put one back
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function AddOrphan({ onAdded, notify }) {
  const [q, setQ] = useState('');
  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [location, setLocation] = useState(() => localStorage.getItem('orphanLocation') || '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);

  function reset() {
    setQ('');
    setResult(null);
    setPicked(null);
    setQuantity(1);
    setName('');
    input.current?.focus();
  }

  async function lookup(e) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    setPicked(null);
    try {
      const r = await api.lookup(q.trim());
      setResult(r);
      if (r.candidates.length === 1) setPicked(r.candidates[0]);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function add(piece) {
    setError(null);
    try {
      localStorage.setItem('orphanLocation', location);
      const o = await api.addOrphan({ ...piece, quantity, location });
      notify(
        o.needed_by.length
          ? `Added — and ${o.needed_by.map((n) => n.set_num).join(', ')} is missing this piece!`
          : o.merged
            ? `Added ${quantity} more (now ${o.quantity})`
            : 'Added to the orphan pile',
        o.needed_by.length ? 'good' : 'ok',
      );
      reset();
      onAdded();
    } catch (err) {
      setError(err);
    }
  }

  const manual = result && !result.candidates.length;

  return (
    <section className="panel add-orphan">
      <h2>Add a loose piece</h2>
      <form className="row gap wrap" onSubmit={lookup}>
        <input
          ref={input}
          className="grow"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setResult(null);
            setPicked(null);
          }}
          placeholder="Element ID (e.g. 6312452) or part number (e.g. 3001)"
          aria-label="Element ID or part number"
        />
        <button className="btn btn-primary" disabled={busy || !q.trim()}>
          {busy ? 'Looking…' : 'Find piece'}
        </button>
      </form>
      <ErrorNote error={error} />
      {result?.warning && <div className="note note-info small">{result.warning}</div>}

      {result && result.candidates.length > 1 && (
        <>
          <p className="small muted">Pick the colour:</p>
          <div className="candidates">
            {result.candidates.map((c) => (
              <button
                key={`${c.part_num}-${c.color_id}-${c.element_id}`}
                className={`choice ${picked === c ? 'active' : ''}`}
                onClick={() => setPicked(c)}
                title={`${c.part_name} — ${c.color_name}`}
              >
                <BrickImage url={c.image_url} elementId={c.element_id} />
                <span>{c.color_name}</span>
                {c.source === 'collection' && <span className="tiny">in our sets</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {(picked || manual) && (
        <div className="add-confirm">
          <BrickImage url={picked?.image_url ?? result.fallback?.image_url} elementId={picked?.element_id ?? result.fallback?.element_id} />
          <div className="grow">
            {picked ? (
              <>
                <PieceIds elementId={picked.element_id} partNum={picked.part_num} />
                <div>{picked.part_name}</div>
                <ColorDot rgb={picked.color_rgb} name={picked.color_name} />
              </>
            ) : (
              <>
                <div className="small muted">
                  Not found in the catalogue. You can still add it{result.fallback ? ' by its element ID' : ''}:
                </div>
                <input className="input-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="Short description (optional)" />
              </>
            )}
          </div>
          <label className="small">
            How many
            <Stepper value={quantity} min={1} max={9999} onChange={setQuantity} />
          </label>
          <label className="small">
            Kept in
            <input className="input-sm" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Shoe box" />
          </label>
          <button
            className="btn btn-primary"
            onClick={() =>
              add(
                picked ?? {
                  element_id: result.fallback?.element_id ?? null,
                  part_num: result.fallback ? null : q.trim(),
                  part_name: name || null,
                  image_url: result.fallback?.image_url ?? null,
                },
              )
            }
          >
            Add to pile
          </button>
        </div>
      )}
    </section>
  );
}

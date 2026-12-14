import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import IdentifyDialog from '../components/IdentifyDialog.jsx';
import { BrickImage, ColorDot, EmptyState, ErrorNote, PieceIds, Spinner, Stepper } from '../components/ui.jsx';

// Sorting never uses "last changed": changing a count must not move the tile.
const SORTS = {
  added: { label: 'Newest first', fn: (a, b) => cmp(b.created_at, a.created_at) || b.id - a.id },
  oldest: { label: 'Oldest first', fn: (a, b) => cmp(a.created_at, b.created_at) || a.id - b.id },
  part: { label: 'Part number', fn: (a, b) => cmp(a.part_num, b.part_num) || cmp(a.color_name, b.color_name) || a.id - b.id },
  name: { label: 'Name', fn: (a, b) => cmp(a.part_name, b.part_name) || cmp(a.color_name, b.color_name) || a.id - b.id },
  colour: { label: 'Colour', fn: (a, b) => cmp(a.color_name, b.color_name) || cmp(a.part_name, b.part_name) || a.id - b.id },
  place: { label: 'Where it’s kept', fn: (a, b) => cmp(a.location, b.location) || cmp(a.part_name, b.part_name) || a.id - b.id },
  count: { label: 'Most pieces', fn: (a, b) => b.quantity - a.quantity || cmp(a.part_name, b.part_name) || a.id - b.id },
};
const NONE = '\u0000none';
const VIEW_DEFAULTS = { sort: 'added', colour: '', place: '', neededOnly: false, group: 'part' };
const GROUPINGS = {
  part: 'Group by part (all colours and prints)',
  colour: 'Group look-alike colours only',
  none: 'Don’t group',
};

/** "98138pr0013" -> "98138", "3070bpr0160" -> "3070b", "FTGpb427c01" -> "FTG": prints of one part. */
function basePart(partNum) {
  return partNum ? partNum.replace(/^(.+?)(?:pr|pat|pb)\d.*$/i, '$1') : partNum;
}

/** What the names have in common: "Tile Round 1 x 1" for the plain tile and all its prints. */
function commonName(members) {
  const names = [...new Set(members.map((o) => o.part_name).filter(Boolean))];
  if (names.length <= 1) return names[0] ?? null;
  let prefix = names.reduce((a, b) => {
    let i = 0;
    while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
    return a.slice(0, i);
  });
  // Cut back to whole words, and drop a dangling "with" / "and" / comma.
  if (!names.includes(prefix)) {
    if (!/[\s,]$/.test(prefix)) prefix = prefix.replace(/\S*$/, '');
    // "Corgi with Partially …" -> "Corgi": what follows "with" is where they differ.
    const w = prefix.toLowerCase().lastIndexOf(' with ');
    if (w > 0) prefix = prefix.slice(0, w);
  }
  for (;;) {
    const next = prefix.replace(/\s+$/, '').replace(/[,/(\[-]+$/, '').replace(/\s+(with|and|for|of)$/i, '');
    if (next === prefix) break;
    prefix = next;
  }
  return prefix.length >= 4 ? prefix : names.sort((a, b) => a.length - b.length)[0];
}

// Empty values last; numbers inside text compared as numbers (3001 after 302).
function cmp(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function loadView() {
  try {
    const v = { ...VIEW_DEFAULTS, ...JSON.parse(localStorage.getItem('orphanView') || '{}') };
    return SORTS[v.sort] ? v : { ...v, sort: VIEW_DEFAULTS.sort };
  } catch {
    return VIEW_DEFAULTS;
  }
}

const isNeeded = (o) => o.needed_by.length > 0 || o.maybe_for?.length > 0;

/** A group of orphans as one item that sorts like a single piece. */
// A group sorts by when its first piece was added, so adding another colour
// (or changing a count) doesn't move it either.
function asGroup(key, members) {
  const sorted = [...members].sort(
    (a, b) => cmp(a.color_name, b.color_name) || cmp(a.part_num, b.part_num) || cmp(a.location, b.location) || a.id - b.id,
  );
  const oldest = [...members].sort(SORTS.oldest.fn)[0];
  const parts = new Set(members.map((o) => o.part_num));
  return {
    key,
    members: sorted,
    id: oldest.id,
    part_num: parts.size === 1 ? sorted[0].part_num : basePart(sorted[0].part_num),
    part_name: commonName(members),
    color_name: sorted[0].color_name,
    location: sorted.find((o) => o.location)?.location ?? null,
    quantity: members.reduce((n, o) => n + o.quantity, 0),
    created_at: oldest.created_at,
  };
}

export default function OrphansPage() {
  const { refreshStats, notify } = useApp();
  const [orphans, setOrphans] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [view, setView] = useState(loadView);
  const [open, setOpen] = useState(() => new Set());
  const [identifying, setIdentifying] = useState(false);
  const { sort, colour, place, neededOnly } = view;
  const grouping = GROUPINGS[view.group] ? view.group : VIEW_DEFAULTS.group;
  const [flash, setFlash] = useState(null);

  const set = (patch) =>
    setView((v) => {
      const next = { ...v, ...patch };
      localStorage.setItem('orphanView', JSON.stringify(next));
      return next;
    });

  const load = useCallback(() => api.orphans().then(setOrphans, setError), []);
  useEffect(() => {
    load();
  }, [load]);

  const changed = useCallback(() => {
    load();
    refreshStats();
  }, [load, refreshStats]);

  const colours = useMemo(() => countBy(orphans, (o) => (o.color_id == null ? NONE : o.color_name)), [orphans]);
  const places = useMemo(() => countBy(orphans, (o) => o.location || NONE), [orphans]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (orphans ?? [])
      .filter((o) => !neededOnly || isNeeded(o))
      .filter((o) => !colour || (colour === NONE ? o.color_id == null : o.color_id != null && o.color_name === colour))
      .filter((o) => !place || (place === NONE ? !o.location : o.location === place))
      .filter(
        (o) =>
          !q ||
          [o.element_id, o.part_num, o.part_name, o.color_name, o.location, o.notes].some(
            (v) => v && String(v).toLowerCase().includes(q),
          ),
      );
  }, [orphans, query, neededOnly, colour, place]);

  const items = useMemo(() => {
    if (grouping === 'none') return [...shown].sort(SORTS[sort].fn);
    const byGroup = new Map();
    for (const o of shown) {
      const k =
        grouping === 'part'
          ? o.part_num
            ? `p:${basePart(o.part_num).toLowerCase()}`
            : `e:${o.element_id}`
          : (o.group ?? `id:${o.id}`);
      byGroup.set(k, [...(byGroup.get(k) ?? []), o]);
    }
    return [...byGroup]
      .map(([k, members]) => (members.length === 1 ? members[0] : asGroup(k, members)))
      .sort(SORTS[sort].fn);
  }, [shown, grouping, sort]);

  // Just added a piece: show where it went (its tile may be further down).
  useEffect(() => {
    if (!flash) return undefined;
    document.querySelector('.flash')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const t = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(t);
  }, [flash, items]);
  const hasFlash = (it) => flash != null && (it.members ? it.members.some((o) => o.id === flash) : it.id === flash);

  const toggle = (key) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const pieces = (orphans ?? []).reduce((n, o) => n + o.quantity, 0);
  const neededCount = (orphans ?? []).filter((o) => o.needed_by.length).length;
  const maybeCount = (orphans ?? []).filter((o) => !o.needed_by.length && o.maybe_for?.length).length;
  const exact = query.trim() && shown.some((o) => o.element_id === query.trim() || o.part_num === query.trim());
  const filtered = Boolean(query.trim() || colour || place || neededOnly);

  return (
    <>
      <section className="hero">
        <div>
          <h1>Orphan pieces</h1>
          <p className="muted">
            Loose pieces we found but couldn’t place. {orphans && `${pieces} piece${pieces === 1 ? '' : 's'} of ${orphans.length} kind${orphans.length === 1 ? '' : 's'}.`}
            {neededCount > 0 && <strong className="good"> {neededCount} kind{neededCount === 1 ? ' is' : 's are'} missing from a set!</strong>}
            {maybeCount > 0 && (
              <span>
                {' '}
                {maybeCount} more may be, in a similar colour: check {maybeCount === 1 ? 'it' : 'them'} by eye.
              </span>
            )}
          </p>
        </div>
        <button className="btn btn-primary btn-lg" onClick={() => setIdentifying(true)}>
          📷 Identify piece
        </button>
      </section>
      {identifying && <IdentifyDialog onChanged={changed} onClose={() => setIdentifying(false)} />}

      <AddOrphan
        onAdded={(o) => {
          setFlash(o.id);
          changed();
        }}
        notify={notify}
      />

      <section className="toolbar">
        <input
          className="search search-big"
          type="search"
          placeholder="Is it in the pile? Type an element ID, part # or colour…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </section>
      <section className="toolbar toolbar-filters">
        <select value={colour} onChange={(e) => set({ colour: e.target.value })} aria-label="Colour">
          <option value="">All colours</option>
          {colours.map(([name, n]) => (
            <option key={name} value={name}>
              {name === NONE ? 'Colour not checked' : name} ({n})
            </option>
          ))}
        </select>
        {places.length > 1 || places[0]?.[0] !== NONE ? (
          <select value={place} onChange={(e) => set({ place: e.target.value })} aria-label="Where it’s kept">
            <option value="">Kept anywhere</option>
            {places.map(([name, n]) => (
              <option key={name} value={name}>
                {name === NONE ? 'Place not recorded' : name} ({n})
              </option>
            ))}
          </select>
        ) : null}
        <select value={sort} onChange={(e) => set({ sort: e.target.value })} aria-label="Sort">
          {Object.entries(SORTS).map(([k, v]) => (
            <option key={k} value={k}>
              Sort: {v.label}
            </option>
          ))}
        </select>
        <label className="toggle">
          <input type="checkbox" checked={neededOnly} onChange={(e) => set({ neededOnly: e.target.checked })} /> Only pieces a
          set is (or may be) missing
        </label>
        <select value={grouping} onChange={(e) => set({ group: e.target.value })} aria-label="Grouping">
          {Object.entries(GROUPINGS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {filtered && (
          <button
            className="link small"
            onClick={() => {
              setQuery('');
              set({ colour: '', place: '', neededOnly: false });
            }}
          >
            Show everything
          </button>
        )}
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
      {orphans && orphans.length > 0 && filtered && shown.length === 0 && (
        <p className="muted">No orphan pieces match. Try “Show everything”.</p>
      )}

      <div className="grid grid-pieces">
        {items.map((it) =>
          it.members ? (
            open.has(it.key) ? (
              <OpenGroup key={it.key} group={it} flash={flash} onClose={() => toggle(it.key)} onChanged={changed} notify={notify} />
            ) : (
              <GroupTile key={it.key} group={it} lookAlike={grouping === 'colour'} flash={hasFlash(it)} onOpen={() => toggle(it.key)} />
            )
          ) : (
            <OrphanTile key={it.id} orphan={it} flash={hasFlash(it)} onChanged={changed} notify={notify} />
          ),
        )}
      </div>
    </>
  );
}

/** [[value, how many orphans], …] sorted by value, "not recorded" last. */
function countBy(list, keyOf) {
  const m = new Map();
  for (const o of list ?? []) {
    const k = keyOf(o);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].sort(([a], [b]) => (a === NONE) - (b === NONE) || cmp(a, b));
}

/** One part (all its colours and prints, or just look-alike colours) as one tile. */
function GroupTile({ group: g, lookAlike, flash, onOpen }) {
  const needed = g.members.some((o) => o.needed_by.length);
  const maybe = !needed && g.members.some((o) => o.maybe_for?.length);
  const colours = [...new Map(g.members.map((o) => [o.color_id ?? NONE, o])).values()];
  const prints = new Set(g.members.map((o) => o.part_num).filter((p) => p && p !== basePart(p))).size;
  const places = [...new Set(g.members.map((o) => o.location).filter(Boolean))];
  const pics = g.members.slice(0, 3);
  const countOf = (c) => g.members.filter((o) => (o.color_id ?? NONE) === (c.color_id ?? NONE)).reduce((s, o) => s + o.quantity, 0);
  const short = colours.length <= 4 && colours.length === g.members.length;
  return (
    <div className={`card piece-card group-card ${needed ? 'is-needed' : ''} ${flash ? 'flash' : ''}`}>
      <button className="card-media piece-media group-media" onClick={onOpen} title="Show each one separately">
        {pics.map((o, i) => (
          <span key={o.id} className={`group-pic group-pic-${pics.length}-${i}`}>
            <BrickImage url={o.image_url} elementId={o.element_id} alt={o.part_name} />
          </span>
        ))}
        <span className="qty-tag">×{g.quantity}</span>
      </button>
      <div className="card-body">
        <PieceIds partNum={g.part_num ?? '?'} />
        <div className="piece-name" title={g.part_name}>
          {g.part_name || <span className="muted">Unnamed piece</span>}
        </div>
        {short ? (
          <ul className="group-colours">
            {colours.map((c) => (
              <li key={c.color_id ?? NONE}>
                {c.color_id == null ? (
                  <span className="color">{c.color_name ? `${c.color_name}?` : 'Colour not checked'}</span>
                ) : (
                  <ColorDot rgb={c.color_rgb} name={c.color_name} />
                )}{' '}
                <span className="muted">×{countOf(c)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <div className="dot-strip">
              {colours.map((c) => (
                <span
                  key={c.color_id ?? NONE}
                  className={`color-dot ${c.color_rgb ? '' : 'color-dot-unknown'}`}
                  style={c.color_rgb ? { background: `#${c.color_rgb}` } : undefined}
                  title={`${c.color_name ?? 'Colour not checked'} ×${countOf(c)}`}
                />
              ))}
            </div>
            <div className="small muted">
              {g.members.length} kinds: {colours.length} colour{colours.length === 1 ? '' : 's'}
              {prints > 0 && `, ${prints} print${prints === 1 ? '' : 's'}`}
            </div>
          </>
        )}
        {places.length > 0 && <div className="small muted">📦 {places.join(', ')}</div>}
        {lookAlike && colours.length > 1 && <div className="small muted">Colours that are easy to mix up: check them by eye.</div>}
        {needed && <div className="needed">★ A set is missing one of these</div>}
        {maybe && <div className="small warn">≈ A set may be missing one of these</div>}
        <button className="btn btn-sm group-open" onClick={onOpen}>
          Show all {g.members.length} ▾
        </button>
      </div>
    </div>
  );
}

function OpenGroup({ group: g, flash, onClose, onChanged, notify }) {
  return (
    <section className="group-open-panel">
      <header className="row gap">
        <strong className="grow">
          {g.part_name || g.part_num} · {g.members.length} kinds, {g.quantity} pieces
        </strong>
        <button className="btn btn-sm" onClick={onClose}>
          Show as one tile ▴
        </button>
      </header>
      <div className="grid grid-pieces">
        {g.members.map((o) => (
          <OrphanTile key={o.id} orphan={o} flash={flash === o.id} onChanged={onChanged} notify={notify} />
        ))}
      </div>
    </section>
  );
}

function OrphanTile({ orphan: o, flash, onChanged, notify }) {
  const [editing, setEditing] = useState(false);
  const [location, setLocation] = useState(o.location ?? '');

  async function setQty(q) {
    if (q === 0 && !confirm('Remove this piece from the orphan list?')) return;
    await api.updateOrphan(o.id, { quantity: q });
    onChanged();
  }

  async function giveOther(n) {
    const what = o.color_name ? `this ${o.color_name} piece` : 'this piece';
    if (!window.confirm(`Is ${what} really ${n.color_name}? One moves from the orphan pile into ${n.set_num} ${n.set_name}.`)) return;
    try {
      const r = await api.useOrphan(o.id, n.set_part_id, 1, true);
      notify(`Moved ${r.moved} into ${n.set_num} ${n.set_name}`);
    } catch (err) {
      notify(err.message, 'error');
    }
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
    <div className={`card piece-card ${o.needed_by.length ? 'is-needed' : ''} ${flash ? 'flash' : ''}`}>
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
        <MaybeFor orphan={o} onUse={giveOther} />
      </div>
    </div>
  );
}

/** Sets missing this part in a colour that looks like this one. */
function MaybeFor({ orphan: o, onUse }) {
  const [open, setOpen] = useState(false);
  const list = o.maybe_for ?? [];
  if (!list.length) return null;
  const sets = new Set(list.map((n) => n.set_id)).size;
  return (
    <div className="similar">
      <button className="similar-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        ≈ {sets === 1 ? `${list[0].set_num} is` : `${sets} sets are`} missing this part in a similar colour — check {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul className="similar-list">
          {list.map((n) => (
            <li key={n.set_part_id}>
              <span>
                <Link to={`/sets/${n.set_id}`}>{n.set_num}</Link> needs {n.missing_qty} in <ColorDot rgb={n.color_rgb} name={n.color_name} />
              </span>
              <button className="link small" title="Only if you’ve checked it is that colour" onClick={() => onUse(n)}>
                It’s this one — put one in
              </button>
            </li>
          ))}
        </ul>
      )}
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
      onAdded(o);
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

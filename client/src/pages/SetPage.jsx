import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { BrickImage, ColorDot, ErrorNote, PieceIds, STAGE_LABELS, Spinner, StatusBadge, Stepper } from '../components/ui.jsx';
import SamePiece from '../components/SamePiece.jsx';
import { formatDate } from '../plan.js';

export default function SetPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { refreshStats, notify } = useApp();
  const [set, setSet] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('all');
  const [filter, setFilter] = useState('');

  const load = useCallback(() => api.set(id).then(setSet, setError), [id]);
  useEffect(() => {
    setSet(null);
    load();
  }, [load]);

  const changeMissing = useCallback(
    async (part, value) => {
      setSet((s) => ({ ...s, parts: s.parts.map((p) => (p.id === part.id ? { ...p, missing_qty: value } : p)) }));
      try {
        await api.setMissing(part.id, value);
      } catch (err) {
        notify(err.message, 'error');
      }
      load();
      refreshStats();
    },
    [load, refreshStats, notify],
  );

  const takeOrphan = useCallback(
    async (part) => {
      try {
        await api.useOrphan(part.orphan_id, part.id, 1);
        notify(`Took ${part.element_id || part.part_num} from the orphan pile`);
      } catch (err) {
        notify(err.message, 'error');
      }
      load();
      refreshStats();
    },
    [load, refreshStats, notify],
  );

  if (error) return <ErrorNote error={error} />;
  if (!set) return <Spinner label="Loading set…" />;

  const regular = set.parts.filter((p) => !p.is_spare);
  const spares = set.parts.filter((p) => p.is_spare);
  const missing = set.parts.filter((p) => p.missing_qty > 0);
  const pool = tab === 'missing' ? missing : tab === 'spares' ? spares : regular;
  const f = filter.trim().toLowerCase();
  const shown = f
    ? pool.filter((p) =>
        [p.element_id, p.part_num, p.part_name, p.color_name].some((v) => v && String(v).toLowerCase().includes(f)),
      )
    : pool;

  return (
    <>
      <nav className="crumbs">
        <Link to="/">Our sets</Link> › {set.set_num}
      </nav>

      <section className="product">
        <div className="product-media">
          <BrickImage url={set.image_url} alt={set.name} />
        </div>
        <div className="product-info">
          <div className="set-num">{set.set_num}</div>
          <h1>{set.name}</h1>
          <div className="row gap wrap">
            <StatusBadge set={set} />
            {set.orphan_hits > 0 && (
              <span className="badge badge-good">★ {set.orphan_hits} may be in the orphan pile</span>
            )}
          </div>
          <StageControl
            set={set}
            onChange={async (stage) => {
              try {
                await api.setStage(set.id, stage);
                if (stage === 'done') {
                  notify(set.missing_count ? `Counted — ${set.missing_count} piece${set.missing_count === 1 ? '' : 's'} missing` : 'Counted — complete! 🎉', 'good');
                }
              } catch (err) {
                notify(err.message, 'error');
              }
              load();
              refreshStats();
            }}
          />
          <dl className="facts">
            <dt>Theme</dt>
            <dd>{set.theme || '—'}</dd>
            <dt>Year</dt>
            <dd>{set.year || '—'}</dd>
            <dt>Pieces</dt>
            <dd>
              {(set.num_parts ?? set.inventory_count).toLocaleString()}
              {spares.length > 0 && <span className="muted"> + {spares.reduce((n, p) => n + p.quantity, 0)} spare</span>}
            </dd>
            <dt>Missing</dt>
            <dd>
              {set.missing_count
                ? `${set.missing_count} piece${set.missing_count === 1 ? '' : 's'} (${set.missing_kinds} kind${set.missing_kinds === 1 ? '' : 's'})`
                : 'Nothing — all there!'}
            </dd>
          </dl>
          <SetDetailsForm set={set} onSaved={load} />
          <div className="row gap wrap">
            {set.rebrickable_url && (
              <a className="btn btn-sm" href={set.rebrickable_url} target="_blank" rel="noreferrer">
                View on Rebrickable ↗
              </a>
            )}
            {set.missing_count > 0 && (
              <button
                className="btn btn-sm"
                onClick={async () => {
                  if (!confirm('Mark every piece of this set as found?')) return;
                  await api.resetMissing(set.id);
                  load();
                  refreshStats();
                }}
              >
                Everything found
              </button>
            )}
            <button
              className="btn btn-sm btn-danger"
              onClick={async () => {
                if (!confirm(`Remove ${set.set_num} ${set.name} from the collection?`)) return;
                await api.deleteSet(set.id);
                refreshStats();
                notify(`Removed ${set.set_num}`);
                navigate('/');
              }}
            >
              Remove set
            </button>
          </div>
        </div>
      </section>

      <section className="pieces-section">
        <div className="section-head">
          <h2>Pieces</h2>
          <QuickMark set={set} onMark={changeMissing} />
        </div>

        <div className="toolbar">
          <div className="chips">
            <button className={`chip ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>
              All pieces <span className="chip-count">{regular.length}</span>
            </button>
            <button className={`chip ${tab === 'missing' ? 'active' : ''}`} onClick={() => setTab('missing')}>
              Missing <span className="chip-count">{missing.length}</span>
            </button>
            {spares.length > 0 && (
              <button className={`chip ${tab === 'spares' ? 'active' : ''}`} onClick={() => setTab('spares')}>
                Spare pieces <span className="chip-count">{spares.length}</span>
              </button>
            )}
          </div>
          <input
            className="search"
            type="search"
            placeholder="Filter by number, name or colour…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>

        {shown.length === 0 && (
          <p className="muted">{tab === 'missing' && !f ? 'No missing pieces. 🎉' : 'No pieces match.'}</p>
        )}

        <div className="grid grid-pieces">
          {shown.map((p) => (
            <PieceTile key={p.id} part={p} onMissing={changeMissing} onUseOrphan={takeOrphan} onLinked={load} notify={notify} />
          ))}
        </div>
      </section>
    </>
  );
}

function StageControl({ set, onChange }) {
  const next = { todo: ['counting', 'Start counting'], counting: ['done', 'Finish counting'] }[set.stage];
  return (
    <div className="stage-control">
      <div className="segmented" role="group" aria-label="Counting stage">
        {Object.entries(STAGE_LABELS).map(([stage, label]) => (
          <button
            key={stage}
            className={set.stage === stage ? 'active' : ''}
            aria-pressed={set.stage === stage}
            onClick={() => set.stage !== stage && onChange(stage)}
          >
            {label}
          </button>
        ))}
      </div>
      {next && (
        <button className="btn btn-primary btn-sm" onClick={() => onChange(next[0])}>
          {next[1]}
        </button>
      )}
      <div className="small muted">
        {set.stage === 'todo' && 'Not counted yet.'}
        {set.started_at && <>Started {formatDate(set.started_at)}</>}
        {set.done_at && <> · counted {formatDate(set.done_at)}</>}
      </div>
    </div>
  );
}

function SetDetailsForm({ set, onSaved }) {
  const [owner, setOwner] = useState(set.owner ?? '');
  const [notes, setNotes] = useState(set.notes ?? '');
  const dirty = owner !== (set.owner ?? '') || notes !== (set.notes ?? '');
  useEffect(() => {
    setOwner(set.owner ?? '');
    setNotes(set.notes ?? '');
  }, [set.owner, set.notes]);
  return (
    <form
      className="form form-compact"
      onSubmit={async (e) => {
        e.preventDefault();
        await api.updateSet(set.id, { owner, notes });
        onSaved();
      }}
    >
      <label>
        Whose set
        <input value={owner} placeholder="e.g. Emma" onChange={(e) => setOwner(e.target.value)} />
      </label>
      <label>
        Notes
        <textarea rows={2} value={notes} placeholder="Where it’s stored, its condition…" onChange={(e) => setNotes(e.target.value)} />
      </label>
      {dirty && <button className="btn btn-primary btn-sm">Save</button>}
    </form>
  );
}

/** While counting: type the element ID of a piece you can't find and it's marked missing. */
function QuickMark({ set, onMark }) {
  const [q, setQ] = useState('');
  const [matches, setMatches] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  const mark = (p) => {
    if (p.missing_qty >= p.quantity) {
      setMsg(`All ${p.quantity} of ${p.element_id || p.part_num} are already marked missing.`);
    } else {
      onMark(p, p.missing_qty + 1);
      setMsg(`Marked ${p.missing_qty + 1} of ${p.quantity} × ${p.part_name} (${p.color_name}) missing.`);
    }
    setMatches(null);
    setQ('');
    input.current?.focus();
  };

  async function submit(e) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const rows = await api.findInSet(set.id, q.trim());
      const live = set.parts.filter((p) => rows.some((r) => r.id === p.id));
      if (!live.length) setMsg(`${q.trim()} isn’t part of this set.`);
      else if (live.length === 1) mark(live[0]);
      else setMatches(live);
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="quickmark">
      <form onSubmit={submit} className="row gap">
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Element ID or part # of a missing piece"
          aria-label="Element ID or part number of a missing piece"
        />
        <button className="btn btn-primary" disabled={busy}>
          Mark missing
        </button>
      </form>
      {msg && <div className="quickmark-msg">{msg}</div>}
      {matches && (
        <div className="quickmark-choices">
          <span>Which one?</span>
          {matches.map((p) => (
            <button key={p.id} className="choice" onClick={() => mark(p)}>
              <BrickImage url={p.image_url} elementId={p.element_id} />
              <span>
                {p.color_name}
                {p.is_spare ? ' (spare)' : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PieceTile({ part: p, onMissing, onUseOrphan, onLinked, notify }) {
  const found = p.quantity - p.missing_qty;
  return (
    <div className={`card piece-card ${p.missing_qty > 0 ? 'is-missing' : ''}`}>
      <div className="card-media piece-media">
        <BrickImage url={p.image_url} elementId={p.element_id} alt={p.part_name} />
        <span className="qty-tag">×{p.quantity}</span>
        {p.is_spare ? <span className="spare-tag">spare</span> : null}
      </div>
      <div className="card-body">
        <PieceIds elementId={p.element_id} partNum={p.part_num} />
        <div className="piece-name" title={p.part_name}>
          {p.part_name}
        </div>
        <ColorDot rgb={p.color_rgb} name={p.color_name} />
        <div className="missing-row">
          <span className={p.missing_qty ? 'missing-label' : 'muted'}>
            {p.missing_qty ? `Missing ${p.missing_qty} of ${p.quantity}` : `Have ${found} of ${p.quantity}`}
          </span>
          <Stepper
            label="Missing count"
            value={p.missing_qty}
            max={p.quantity}
            onChange={(v) => onMissing(p, v)}
          />
        </div>
        {p.orphan_qty > 0 &&
          (p.missing_qty > 0 ? (
            <button className="orphan-hit" onClick={() => onUseOrphan(p)}>
              ★ {p.orphan_qty} in the orphan pile — use one
            </button>
          ) : (
            <div className="muted small">{p.orphan_qty} more in the orphan pile</div>
          ))}
        <SamePiece
          partNum={p.part_num}
          same={p.same_parts}
          canLink={p.missing_qty > 0 && !p.orphan_qty}
          onChanged={onLinked}
          notify={notify}
        />
      </div>
    </div>
  );
}

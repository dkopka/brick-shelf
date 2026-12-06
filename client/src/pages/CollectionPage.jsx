import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import AddSetDialog from '../components/AddSetDialog.jsx';
import { BrickImage, EmptyState, ErrorNote, Spinner, StatusBadge } from '../components/ui.jsx';

const SORTS = {
  recent: { label: 'Recently added', fn: (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id },
  name: { label: 'Name', fn: (a, b) => a.name.localeCompare(b.name) },
  number: { label: 'Set number', fn: (a, b) => a.set_num.localeCompare(b.set_num, undefined, { numeric: true }) },
  year: { label: 'Newest year', fn: (a, b) => (b.year ?? 0) - (a.year ?? 0) },
  missing: { label: 'Most missing', fn: (a, b) => b.missing_count - a.missing_count },
};

export default function CollectionPage() {
  const { stats } = useApp();
  const [sets, setSets] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [owner, setOwner] = useState('');
  const [sort, setSort] = useState('recent');

  const load = useCallback(() => api.sets().then(setSets, setError), []);
  useEffect(() => {
    load();
  }, [load]);

  const owners = useMemo(() => [...new Set((sets ?? []).map((s) => s.owner).filter(Boolean))].sort(), [sets]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (sets ?? [])
      .filter((s) => status === 'all' || s.status === status)
      .filter((s) => !owner || s.owner === owner)
      .filter((s) => !q || [s.name, s.set_num, s.theme, s.owner].some((v) => v?.toLowerCase().includes(q)))
      .sort(SORTS[sort].fn);
  }, [sets, query, status, owner, sort]);

  const count = (st) => (sets ?? []).filter((s) => st === 'all' || s.status === st).length;

  return (
    <>
      <section className="hero">
        <div>
          <h1>Our LEGO collection</h1>
          <p className="muted">
            Every set we own, and which ones still need a piece or two. Plan the counting on the{' '}
            <Link to="/board">board</Link>.
          </p>
        </div>
        <button className="btn btn-primary btn-lg" onClick={() => setAdding(true)}>
          + Add a set
        </button>
      </section>

      {stats && stats.sets > 0 && (
        <section className="stat-row">
          <div className="stat">
            <span className="stat-num">{stats.sets}</span>
            <span>sets</span>
          </div>
          <Link to="/board" className="stat stat-todo">
            <span className="stat-num">{stats.todo}</span>
            <span>to count</span>
          </Link>
          {stats.counting > 0 && (
            <Link to="/board" className="stat stat-counting">
              <span className="stat-num">{stats.counting}</span>
              <span>counting</span>
            </Link>
          )}
          <div className="stat stat-ok">
            <span className="stat-num">{stats.complete}</span>
            <span>complete</span>
          </div>
          <div className="stat stat-warn">
            <span className="stat-num">{stats.withMissing}</span>
            <span>missing pieces</span>
          </div>
          <Link to="/orphans" className="stat">
            <span className="stat-num">{stats.orphanPieces}</span>
            <span>orphan pieces</span>
          </Link>
          {stats.orphanHits > 0 && (
            <Link to="/missing" className="stat stat-good">
              <span className="stat-num">{stats.orphanHits}</span>
              <span>missing piece{stats.orphanHits === 1 ? '' : 's'} may be in the orphan pile!</span>
            </Link>
          )}
        </section>
      )}

      <section className="toolbar">
        <input
          className="search"
          type="search"
          placeholder="Search name, number, theme…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="chips" role="tablist">
          {[
            ['all', 'All'],
            ['todo', 'To count'],
            ['counting', 'Counting'],
            ['complete', 'Complete'],
            ['missing', 'Missing pieces'],
          ]
            .filter(([key]) => key === 'all' || key === status || count(key) > 0)
            .map(([key, label]) => (
              <button key={key} className={`chip ${status === key ? 'active' : ''}`} onClick={() => setStatus(key)}>
                {label} <span className="chip-count">{count(key)}</span>
              </button>
            ))}
        </div>
        {owners.length > 0 && (
          <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
            <option value="">Everyone’s</option>
            {owners.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          {Object.entries(SORTS).map(([k, v]) => (
            <option key={k} value={k}>
              Sort: {v.label}
            </option>
          ))}
        </select>
      </section>

      <ErrorNote error={error} />
      {!sets && !error && <Spinner label="Loading sets…" />}
      {sets && sets.length === 0 && (
        <EmptyState title="No sets yet">
          <p>Add your first set by its number — we’ll fetch the picture and the complete parts list.</p>
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            + Add a set
          </button>
        </EmptyState>
      )}
      {sets && sets.length > 0 && shown.length === 0 && <p className="muted">No sets match these filters.</p>}

      <section className="grid grid-sets">
        {shown.map((s) => (
          <Link key={s.id} to={`/sets/${s.id}`} className={`card set-card ${s.status}`}>
            <div className="card-media">
              <BrickImage url={s.image_url} alt={s.name} />
              <div className="card-badges">
                <StatusBadge set={s} />
              </div>
            </div>
            <div className="card-body">
              <div className="set-num">{s.set_num}</div>
              <h3 className="card-title">{s.name}</h3>
              <div className="card-meta">
                {[s.theme, s.year].filter(Boolean).join(' · ')}
              </div>
              <div className="card-foot">
                <span className="pieces">{(s.num_parts ?? s.inventory_count).toLocaleString()} pcs</span>
                {s.owner && <span className="owner">{s.owner}</span>}
              </div>
              {s.orphan_hits > 0 && <div className="hint-good">★ {s.orphan_hits} may be in the orphan pile</div>}
            </div>
          </Link>
        ))}
      </section>

      {adding && <AddSetDialog owners={owners} onAdded={load} onClose={() => setAdding(false)} />}
    </>
  );
}

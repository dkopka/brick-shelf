import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import SimilarColours from '../components/SimilarColours.jsx';
import { BrickImage, ColorDot, EmptyState, ErrorNote, PieceIds, Spinner } from '../components/ui.jsx';

export default function MissingPage() {
  const { refreshStats, notify } = useApp();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [onlyOrphans, setOnlyOrphans] = useState(false);

  const load = useCallback(() => api.missing().then(setRows, setError), []);
  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map();
    for (const r of rows ?? []) {
      if (onlyOrphans && !r.orphan_qty && !r.similar?.length) continue;
      if (!map.has(r.set_id)) map.set(r.set_id, { set_id: r.set_id, set_num: r.set_num, set_name: r.set_name, image: r.set_image_url, owner: r.owner, rows: [] });
      map.get(r.set_id).rows.push(r);
    }
    return [...map.values()];
  }, [rows, onlyOrphans]);

  const total = (rows ?? []).reduce((n, r) => n + r.missing_qty, 0);
  const hits = (rows ?? []).filter((r) => r.orphan_qty > 0).length;
  const maybe = (rows ?? []).filter((r) => !r.orphan_qty && r.similar?.length).length;

  // other: an orphan of a similar colour, checked by eye to be this piece.
  async function take(r, other = null) {
    try {
      await api.useOrphan(other?.id ?? r.orphan_id, r.id, 1, Boolean(other));
      notify(`Moved ${r.element_id || r.part_num} from the orphan pile into ${r.set_num}`);
    } catch (err) {
      notify(err.message, 'error');
    }
    load();
    refreshStats();
  }

  return (
    <>
      <section className="hero">
        <div>
          <h1>Missing pieces</h1>
          <p className="muted">
            {rows ? `${total} piece${total === 1 ? '' : 's'} missing across ${groups.length} set${groups.length === 1 ? '' : 's'}.` : ' '}
            {hits > 0 && <strong className="good"> {hits} of them may be in the orphan pile.</strong>}
            {maybe > 0 && (
              <span>
                {' '}
                {maybe} {hits > 0 ? 'more' : 'of them'} may be there in a similar colour: check{' '}
                {maybe === 1 ? 'it' : 'them'} by eye.
              </span>
            )}
          </p>
        </div>
        {hits + maybe > 0 && (
          <label className="toggle">
            <input type="checkbox" checked={onlyOrphans} onChange={(e) => setOnlyOrphans(e.target.checked)} /> Only show
            pieces in the orphan pile
          </label>
        )}
      </section>

      <ErrorNote error={error} />
      {!rows && !error && <Spinner />}
      {rows && rows.length === 0 && (
        <EmptyState title="Nothing is missing">
          <p>Every set is complete. When you count a set, mark pieces you can’t find on the set’s page.</p>
        </EmptyState>
      )}

      {groups.map((g) => (
        <section key={g.set_id} className="missing-group">
          <Link to={`/sets/${g.set_id}`} className="missing-group-head">
            <BrickImage url={g.image} alt="" className="thumb" />
            <div>
              <div className="set-num">{g.set_num}</div>
              <h3>{g.set_name}</h3>
            </div>
            {g.owner && <span className="owner">{g.owner}</span>}
          </Link>
          <div className="grid grid-pieces">
            {g.rows.map((r) => (
              <div key={r.id} className="card piece-card is-missing">
                <div className="card-media piece-media">
                  <BrickImage url={r.image_url} elementId={r.element_id} alt={r.part_name} />
                  <span className="qty-tag qty-missing">−{r.missing_qty}</span>
                  {r.is_spare ? <span className="spare-tag">spare</span> : null}
                </div>
                <div className="card-body">
                  <PieceIds elementId={r.element_id} partNum={r.part_num} />
                  <div className="piece-name" title={r.part_name}>
                    {r.part_name}
                  </div>
                  <ColorDot rgb={r.color_rgb} name={r.color_name} />
                  <div className="missing-label">
                    Missing {r.missing_qty} of {r.quantity}
                  </div>
                  {r.orphan_qty > 0 && (
                    <button className="orphan-hit" onClick={() => take(r)}>
                      ★ {r.orphan_qty} in the orphan pile — use one
                    </button>
                  )}
                  <SimilarColours part={r} onUse={(o) => take(r, o)} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

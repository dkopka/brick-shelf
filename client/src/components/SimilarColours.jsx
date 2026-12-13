import { useState } from 'react';
import { ColorDot } from './ui.jsx';

/**
 * A missing piece whose part is in the orphan pile in a similar colour (or
 * with no colour recorded): the colour may have been misread, so it's worth
 * checking by eye. If it is the piece, it can go into the set.
 */
export default function SimilarColours({ part, onUse }) {
  const [open, setOpen] = useState(false);
  const list = part.similar ?? [];
  if (!part.missing_qty || !list.length) return null;
  const count = list.reduce((n, o) => n + o.quantity, 0);
  return (
    <div className="similar">
      <button className="similar-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        ≈ {count} in a similar colour in the orphan pile — check {count === 1 ? 'it' : 'them'} {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul className="similar-list">
          {list.map((o) => (
            <li key={o.id}>
              <span>
                {o.color_id == null ? (
                  <span className="color">{o.color_name ? `${o.color_name} (colour not checked)` : 'colour not recorded'}</span>
                ) : (
                  <ColorDot rgb={o.color_rgb} name={o.color_name} />
                )}{' '}
                <span className="muted">
                  ×{o.quantity}
                  {o.location ? ` · ${o.location}` : ''}
                </span>
              </span>
              <button
                className="link small"
                title="Only if you’ve checked it is the right colour"
                onClick={() => {
                  const what = o.color_name ? `the ${o.color_name} one` : 'one';
                  if (window.confirm(`Is ${what} really ${part.color_name}? It moves from the orphan pile into this set.`)) onUse(o);
                }}
              >
                It’s this one — use it
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

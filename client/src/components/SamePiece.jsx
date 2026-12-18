import { useState } from 'react';
import { api } from '../api.js';

/**
 * Other design numbers of the same piece (a newer or older mould, e.g. 4367
 * replaced 32606), and, for a missing piece, a way to link one by hand:
 * "it's in the orphan pile under another number".
 */
export default function SamePiece({ partNum, same = [], canLink, onChanged, notify }) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!partNum || (!same.length && !canLink)) return null;

  async function link(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.linkSame(partNum, other.trim());
      notify?.(`#${partNum} and #${r.other} now count as the same piece`);
      setOther('');
      setOpen(false);
      onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function unlink(x) {
    if (!window.confirm(`#${partNum} and #${x} are not the same piece?`)) return;
    try {
      await api.unlinkSame(partNum, x);
      onChanged?.();
    } catch (err) {
      notify?.(err.message, 'error');
    }
  }

  return (
    <div className="same-piece">
      {same.length > 0 && (
        <div className="small muted" title="The same piece under another number (another mould). Orphans of either number count.">
          Same piece as{' '}
          {same.map((x, i) => (
            <span key={x} className="same-chip">
              {i > 0 && ', '}#{x}
              <button className="link tiny" onClick={() => unlink(x)} aria-label={`Not the same as ${x}`} title="Not the same piece">
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {canLink &&
        (open ? (
          <form className="same-form" onSubmit={link}>
            <input
              className="input-sm grow"
              autoFocus
              value={other}
              onChange={(e) => setOther(e.target.value)}
              placeholder="Its element ID or part #"
              aria-label="Element ID or part number of the same piece"
            />
            <button className="btn btn-sm" disabled={busy || !other.trim()}>
              Link
            </button>
            <button type="button" className="link small" onClick={() => setOpen(false)}>
              Cancel
            </button>
            {error && <div className="small error-text">{error}</div>}
          </form>
        ) : (
          <button className="link small" onClick={() => setOpen(true)} title="E.g. a newer mould that looks the same">
            🔗 In the pile under another number?
          </button>
        ))}
    </div>
  );
}

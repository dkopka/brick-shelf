import { useEffect, useState } from 'react';
import { imageSrc, legoElementImage } from '../api.js';

const PLACEHOLDER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="8" y="26" width="48" height="26" rx="4" fill="#d6dbe4"/><rect x="15" y="17" width="12" height="11" rx="3" fill="#d6dbe4"/><rect x="37" y="17" width="12" height="11" rx="3" fill="#d6dbe4"/></svg>`,
  );

/** A picture from the catalogue, with LEGO's element picture and a drawn brick as fallbacks. */
export function BrickImage({ url, elementId, alt, className = '' }) {
  const sources = [...new Set([imageSrc(url), imageSrc(legoElementImage(elementId)), PLACEHOLDER].filter(Boolean))];
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [url, elementId]);
  return (
    <img
      className={`brick-img ${className}`}
      src={sources[Math.min(i, sources.length - 1)]}
      alt={alt || ''}
      loading="lazy"
      onError={() => setI((n) => Math.min(n + 1, sources.length - 1))}
    />
  );
}

export const STAGE_LABELS = { todo: 'To count', counting: 'Counting', done: 'Counted' };

export function StatusBadge({ set }) {
  if (set.status === 'todo') return <span className="badge badge-todo">To count</span>;
  if (set.status === 'counting') {
    return (
      <span className="badge badge-counting">
        Counting{set.missing_count ? ` · ${set.missing_count} missing so far` : '…'}
      </span>
    );
  }
  if (set.status === 'complete') return <span className="badge badge-complete">✓ Complete</span>;
  return (
    <span className="badge badge-missing">
      {set.missing_count} missing piece{set.missing_count === 1 ? '' : 's'}
    </span>
  );
}

export function ColorDot({ rgb, name }) {
  if (!name) return null;
  return (
    <span className="color">
      {rgb && <span className="color-dot" style={{ background: `#${rgb}` }} />}
      {name}
    </span>
  );
}

export function Stepper({ value, min = 0, max, onChange, disabled, label }) {
  return (
    <span className="stepper" aria-label={label}>
      <button type="button" disabled={disabled || value <= min} onClick={() => onChange(value - 1)} aria-label="Less">
        −
      </button>
      <span className="stepper-value">{value}</span>
      <button
        type="button"
        disabled={disabled || (max !== undefined && value >= max)}
        onClick={() => onChange(value + 1)}
        aria-label="More"
      >
        +
      </button>
    </span>
  );
}

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Spinner({ label }) {
  return (
    <div className="spinner-wrap">
      <span className="spinner" />
      {label && <span>{label}</span>}
    </div>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return <div className="note note-error">{error.message || String(error)}</div>;
}

export function EmptyState({ title, children }) {
  return (
    <div className="empty">
      <img src={PLACEHOLDER} alt="" width="72" height="72" />
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function PieceIds({ elementId, partNum }) {
  return (
    <div className="piece-ids">
      {elementId ? <strong title="LEGO element ID (as printed in the instructions)">{elementId}</strong> : null}
      <span title="Design / part number">{elementId ? `#${partNum}` : <strong>#{partNum}</strong>}</span>
    </div>
  );
}

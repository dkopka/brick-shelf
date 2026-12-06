import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorNote, Modal, Spinner } from './ui.jsx';

let nextKey = 1;

/**
 * Enter (or "Add set"): add one set and open it.
 * Shift+Enter (or "Add next"): queue the set, clear the field and type the next one.
 * Queued sets are fetched one at a time in the background.
 */
export default function AddSetDialog({ onClose, onAdded, owners }) {
  const { refreshStats, notify } = useApp();
  const navigate = useNavigate();
  const [setNum, setSetNum] = useState('');
  const [owner, setOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [duplicate, setDuplicate] = useState(null);
  const [queue, setQueue] = useState([]);
  const input = useRef(null);

  const pending = queue.filter((q) => q.status === 'queued' || q.status === 'adding').length;
  const update = (key, patch) => setQueue((list) => list.map((q) => (q.key === key ? { ...q, ...patch } : q)));

  // Work through the queue, one set at a time.
  useEffect(() => {
    if (queue.some((q) => q.status === 'adding')) return;
    const item = queue.find((q) => q.status === 'queued');
    if (!item) return;
    update(item.key, { status: 'adding' });
    api
      .addSet({ setNum: item.setNum, owner: item.owner, allowDuplicate: item.allowDuplicate })
      .then((set) => {
        update(item.key, { status: 'added', set });
        refreshStats();
        onAdded?.();
      })
      .catch((err) =>
        update(item.key, err.code === 'DUPLICATE' ? { status: 'duplicate', error: err.message } : { status: 'error', error: err.message }),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  function addNext() {
    const num = setNum.trim();
    if (!num) return;
    setQueue((list) => [...list, { key: nextKey++, setNum: num, owner, status: 'queued' }]);
    setSetNum('');
    setDuplicate(null);
    setError(null);
    input.current?.focus();
  }

  async function addAndOpen(allowDuplicate = false) {
    if (!setNum.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const set = await api.addSet({ setNum, owner, allowDuplicate });
      refreshStats();
      notify(`Added ${set.set_num} ${set.name}`);
      navigate(`/sets/${set.id}`);
    } catch (err) {
      if (err.code === 'DUPLICATE') setDuplicate(err.data);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (pending && !confirm(`${pending} set${pending === 1 ? ' is' : 's are'} still waiting to be added. Stop and close?`)) return;
    onClose();
  }

  return (
    <Modal title="Add a set" onClose={close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          addAndOpen();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            addNext();
          }
        }}
      >
        <label>
          Set number
          <input
            ref={input}
            autoFocus
            inputMode="numeric"
            placeholder="e.g. 42652"
            value={setNum}
            disabled={busy}
            onChange={(e) => {
              setSetNum(e.target.value);
              setDuplicate(null);
            }}
          />
          <small>The number on the box. Add “-2” etc. for alternate versions.</small>
        </label>
        <label>
          <span>
            Whose set? <span className="muted">(optional)</span>
          </span>
          <input list="owners" placeholder="e.g. Emma, Dad, Shared" value={owner} onChange={(e) => setOwner(e.target.value)} />
          <datalist id="owners">
            {owners.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </label>

        <ErrorNote error={error} />
        {duplicate && (
          <div className="note note-warn">
            {duplicate.error}
            <div className="row gap">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => addAndOpen(true)} disabled={busy}>
                Yes, add another copy
              </button>
              <button type="button" className="btn btn-sm" onClick={() => navigate(`/sets/${duplicate.existingId}`)}>
                Open the one we have
              </button>
            </div>
          </div>
        )}

        {busy ? (
          <Spinner label="Fetching the set and its full parts list…" />
        ) : (
          <div className="row end gap wrap">
            <button type="button" className="btn" onClick={close}>
              {queue.length ? 'Done' : 'Cancel'}
            </button>
            <button type="button" className="btn" disabled={!setNum.trim()} onClick={addNext} title="Shift+Enter">
              Add next <kbd>⇧ Enter</kbd>
            </button>
            <button className="btn btn-primary" disabled={!setNum.trim() || pending > 0} title="Enter">
              Add set
            </button>
          </div>
        )}
        <p className="tiny keys-hint">
          <kbd>Enter</kbd> adds the set and opens it · <kbd>Shift</kbd>+<kbd>Enter</kbd> adds it and lets you type the next one
        </p>
      </form>

      {queue.length > 0 && (
        <div className="add-queue">
          <div className="add-queue-head">
            <strong>Added now</strong>
            <span className="small muted">
              {queue.filter((q) => q.status === 'added').length} added
              {pending ? ` · ${pending} to go` : ''}
            </span>
          </div>
          <ul>
            {[...queue].reverse().map((q) => (
              <li key={q.key} className={`q-${q.status}`}>
                <span className="q-icon">
                  {{ queued: '•', adding: '', added: '✓', error: '✗', duplicate: '!', skipped: '–' }[q.status]}
                  {q.status === 'adding' && <span className="spinner spinner-sm" />}
                </span>
                <span className="q-text">
                  {q.status === 'added' ? (
                    <>
                      <Link to={`/sets/${q.set.id}`}>{q.set.set_num}</Link> {q.set.name}
                    </>
                  ) : (
                    <>
                      <strong>{q.setNum}</strong>{' '}
                      <span className="muted">
                        {q.status === 'queued' && 'waiting…'}
                        {q.status === 'adding' && 'fetching parts list…'}
                        {q.status === 'skipped' && 'skipped'}
                        {q.status === 'error' && q.error}
                        {q.status === 'duplicate' && 'is already in the collection.'}
                      </span>
                    </>
                  )}
                  {q.owner && <span className="owner">{q.owner}</span>}
                </span>
                {q.status === 'duplicate' && (
                  <span className="q-actions">
                    <button className="btn btn-sm" onClick={() => update(q.key, { status: 'queued', allowDuplicate: true, error: null })}>
                      Add 2nd copy
                    </button>
                    <button className="btn btn-sm" onClick={() => update(q.key, { status: 'skipped' })}>
                      Skip
                    </button>
                  </span>
                )}
                {q.status === 'error' && (
                  <span className="q-actions">
                    <button className="btn btn-sm" onClick={() => update(q.key, { status: 'queued', error: null })}>
                      Retry
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorNote, Modal, Spinner } from './ui.jsx';

export default function AddSetDialog({ onClose, owners }) {
  const { refreshStats, notify } = useApp();
  const navigate = useNavigate();
  const [setNum, setSetNum] = useState('');
  const [owner, setOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [duplicate, setDuplicate] = useState(null);

  async function submit(e, allowDuplicate = false) {
    e?.preventDefault();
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

  return (
    <Modal title="Add a set" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <label>
          Set number
          <input
            autoFocus
            required
            inputMode="numeric"
            placeholder="e.g. 42652"
            value={setNum}
            onChange={(e) => {
              setSetNum(e.target.value);
              setDuplicate(null);
            }}
          />
          <small>The number on the box. Add “-2” etc. for alternate versions.</small>
        </label>
        <label>
          Whose set? <span className="muted">(optional)</span>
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
              <button type="button" className="btn btn-primary btn-sm" onClick={() => submit(null, true)} disabled={busy}>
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
          <div className="row end gap">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!setNum.trim()}>
              Add set
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}

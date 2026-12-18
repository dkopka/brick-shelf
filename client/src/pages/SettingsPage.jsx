import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorNote } from '../components/ui.jsx';

export default function SettingsPage() {
  const { settings, refreshSettings, notify } = useApp();
  const [key, setKey] = useState('');
  const [error, setError] = useState(null);
  const [testing, setTesting] = useState(false);

  async function save(e) {
    e.preventDefault();
    setError(null);
    try {
      await api.saveSettings({ apiKey: key });
      setKey('');
      await refreshSettings();
      notify(key ? 'API key saved' : 'API key removed');
    } catch (err) {
      setError(err);
    }
  }

  async function test() {
    setTesting(true);
    setError(null);
    try {
      await api.testSettings();
      notify('Rebrickable answered — the key works!');
    } catch (err) {
      setError(err);
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="narrow">
      <h1>Settings</h1>
      <div className="panel">
        <h2>Rebrickable API key</h2>
        <p>
          Set details, parts lists and piece pictures come from{' '}
          <a href="https://rebrickable.com" target="_blank" rel="noreferrer">
            Rebrickable
          </a>
          , a free LEGO catalogue. Create a free account, then get a key under{' '}
          <a href="https://rebrickable.com/users/profile/" target="_blank" rel="noreferrer">
            Profile → Settings → API
          </a>
          .
        </p>
        {settings?.hasApiKey ? (
          <p>
            Current key: <code>{settings.maskedKey}</code>{' '}
            {settings.source === 'env' ? '(from the .env file)' : '(saved here)'}{' '}
            <button className="btn btn-sm" onClick={test} disabled={testing}>
              {testing ? 'Testing…' : 'Test it'}
            </button>
          </p>
        ) : (
          <p className="note note-warn">No key yet — adding sets won’t work until you add one.</p>
        )}
        {settings?.source !== 'env' && (
          <form className="row gap" onSubmit={save}>
            <input
              className="grow"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={settings?.hasApiKey ? 'Paste a new key to replace it' : 'Paste your API key'}
              autoComplete="off"
            />
            <button className="btn btn-primary" disabled={!key.trim()}>
              Save
            </button>
            {settings?.hasApiKey && (
              <button type="button" className="btn" onClick={() => api.saveSettings({ apiKey: '' }).then(refreshSettings)}>
                Remove
              </button>
            )}
          </form>
        )}
        <ErrorNote error={error} />
      </div>
      <SamePieceStatus hasKey={settings?.hasApiKey} />
      <div className="panel">
        <h2>Your data</h2>
        <p>
          Everything is stored on this computer: the database is <code>data/brick-shelf.db</code> and downloaded pictures
          are in <code>data/images/</code>. Copy the <code>data</code> folder to back it up.
        </p>
      </div>
    </section>
  );
}

/** Pieces with more than one design number (a newer mould replaced an older one). */
function SamePieceStatus({ hasKey }) {
  const [st, setSt] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let stop = false;
    let timer;
    const poll = () =>
      api.sameStatus().then(
        (s) => {
          if (stop) return;
          setSt(s);
          if (s.running) timer = setTimeout(poll, 2000);
        },
        (err) => !stop && setError(err),
      );
    poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);

  async function check() {
    setError(null);
    try {
      setSt(await api.checkSame());
      const again = async () => {
        const s = await api.sameStatus();
        setSt(s);
        if (s.running) setTimeout(again, 2000);
      };
      setTimeout(again, 1500);
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="panel">
      <h2>Same piece, other number</h2>
      <p>
        LEGO sometimes replaces a mould with a new one that looks almost the same, under a new number: 6452531 (design 4367)
        replaced 6212994 (design 32606). Orphans of either number count for a set that is missing the piece. Rebrickable
        tells us which numbers belong together; you can also link two numbers yourself from a missing piece (🔗).
      </p>
      {st && (
        <p className="small muted">
          {st.running ? `Asking Rebrickable… ${st.waiting} part numbers to go. ` : ''}
          Checked {st.checked} part numbers: found {st.found} {st.found === 1 ? 'piece' : 'pieces'} with another mould
          {st.by_hand ? `, ${st.by_hand} linked by hand` : ''}.
          {st.error && <span className="error-text"> Last try failed: {st.error}</span>}
        </p>
      )}
      <button className="btn btn-sm" onClick={check} disabled={!hasKey || st?.running}>
        Check new part numbers now
      </button>
      <ErrorNote error={error} />
    </div>
  );
}

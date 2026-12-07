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
      <PriceSettings />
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

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'PLN', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'JPY', 'NZD'];
const REGIONS = [
  ['', 'Stores everywhere'],
  ['europe', 'Europe'],
  ['eu', 'European Union'],
  ['north_america', 'North America'],
  ['south_america', 'South America'],
  ['asia', 'Asia'],
  ['oceania', 'Oceania'],
  ['africa', 'Africa'],
  ['middle_east', 'Middle East'],
];
const COUNTRIES = [
  ['US', 'US (USD)'],
  ['UK', 'UK (GBP)'],
  ['CA', 'Canada (CAD)'],
  ['DE', 'Germany (EUR)'],
];
const NO_BRICKLINK = { consumerKey: '', consumerSecret: '', token: '', tokenSecret: '' };

/** Keys for Brickset (LEGO prices) and BrickLink (what sets sell for), and how to show prices. */
function PriceSettings() {
  const { notify } = useApp();
  const [cfg, setCfg] = useState(null);
  const [bricksetKey, setBricksetKey] = useState('');
  const [bl, setBl] = useState(NO_BRICKLINK);
  const [error, setError] = useState(null);
  const [testing, setTesting] = useState(null);

  useEffect(() => {
    api.priceSettings().then(setCfg, setError);
  }, []);

  async function save(body, done) {
    setError(null);
    try {
      setCfg(await api.savePriceSettings(body));
      done?.();
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  }

  async function test(service) {
    setTesting(service);
    setError(null);
    try {
      await api.testPrices(service);
      notify(`${service === 'brickset' ? 'Brickset' : 'BrickLink'} answered — the key${service === 'brickset' ? '' : 's'} work!`, 'good');
    } catch (err) {
      setError(err);
    } finally {
      setTesting(null);
    }
  }

  if (!cfg) return <ErrorNote error={error} />;
  const blReady = Object.values(bl).every((v) => v.trim());

  return (
    <div className="panel">
      <h2>Set prices</h2>
      <p>
        Two free services give each set two prices. Prices are looked up when you add a set, and again with <strong>Update prices</strong>{' '}
        on the collection page (at most once a week per set).
      </p>

      <h3>LEGO’s price — Brickset</h3>
      <p className="small">
        What the set cost at LEGO when it came out. Create a free account at{' '}
        <a href="https://brickset.com" target="_blank" rel="noreferrer">
          brickset.com
        </a>
        , then{' '}
        <a href="https://brickset.com/tools/webservices/requestkey" target="_blank" rel="noreferrer">
          request an API key
        </a>
        . A key allows about 100 lookups a day; more sets simply get their price the next day.
      </p>
      {cfg.brickset.hasKey && (
        <p>
          Current key: <code>{cfg.brickset.maskedKey}</code>{' '}
          <button className="btn btn-sm" onClick={() => test('brickset')} disabled={Boolean(testing)}>
            {testing === 'brickset' ? 'Testing…' : 'Test it'}
          </button>{' '}
          <button className="btn btn-sm" onClick={() => save({ bricksetKey: '' })}>
            Remove
          </button>
        </p>
      )}
      <form
        className="row gap"
        onSubmit={(e) => {
          e.preventDefault();
          save({ bricksetKey: bricksetKey.trim() }, () => {
            setBricksetKey('');
            notify('Brickset key saved');
          });
        }}
      >
        <input
          className="grow"
          value={bricksetKey}
          onChange={(e) => setBricksetKey(e.target.value)}
          placeholder={cfg.brickset.hasKey ? 'Paste a new key to replace it' : 'Paste your Brickset API key'}
          autoComplete="off"
        />
        <button className="btn btn-primary" disabled={!bricksetKey.trim()}>
          Save
        </button>
      </form>
      <label className="small row gap" style={{ marginTop: '0.6rem' }}>
        Show LEGO prices from
        <select value={cfg.retailCountry} onChange={(e) => save({ retailCountry: e.target.value })}>
          {COUNTRIES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>

      <h3 style={{ marginTop: '1.4rem' }}>What it sells for — BrickLink</h3>
      <p className="small">
        The average price the set sold for on BrickLink in the last 6 months, new and used. Log in at{' '}
        <a href="https://www.bricklink.com" target="_blank" rel="noreferrer">
          bricklink.com
        </a>{' '}
        and open the{' '}
        <a href="https://www.bricklink.com/v2/api/register_consumer.page" target="_blank" rel="noreferrer">
          API registration page
        </a>
        . It gives a <em>consumer key</em> and <em>consumer secret</em>. Then register the IP address this computer uses on the internet
        to get an <em>access token</em> and <em>token secret</em> (BrickLink only answers calls from that address). Copy all four here.
        BrickLink’s{' '}
        <a href="https://static.bricklink.com/alpha/default/api_wiki.html" target="_blank" rel="noreferrer">
          API guide
        </a>{' '}
        explains the same steps.
      </p>
      {cfg.bricklink.hasKeys && (
        <p>
          Current consumer key: <code>{cfg.bricklink.maskedKey}</code>{' '}
          <button className="btn btn-sm" onClick={() => test('bricklink')} disabled={Boolean(testing)}>
            {testing === 'bricklink' ? 'Testing…' : 'Test them'}
          </button>{' '}
          <button className="btn btn-sm" onClick={() => save({ bricklink: null })}>
            Remove
          </button>
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = Object.fromEntries(Object.entries(bl).map(([k, v]) => [k, v.trim()]));
          save({ bricklink: trimmed }, () => {
            setBl(NO_BRICKLINK);
            notify('BrickLink keys saved');
          });
        }}
      >
        <div className="settings-keys">
          {[
            ['consumerKey', 'Consumer key'],
            ['consumerSecret', 'Consumer secret'],
            ['token', 'Token value'],
            ['tokenSecret', 'Token secret'],
          ].map(([k, label]) => (
            <label key={k} className="small">
              {label}
              <input
                value={bl[k]}
                onChange={(e) => setBl((v) => ({ ...v, [k]: e.target.value }))}
                type={/secret/i.test(k) ? 'password' : 'text'}
                autoComplete="off"
              />
            </label>
          ))}
        </div>
        <button className="btn btn-primary" style={{ marginTop: '0.6rem' }} disabled={!blReady}>
          {cfg.bricklink.hasKeys ? 'Replace the keys' : 'Save'}
        </button>
      </form>
      <div className="row gap wrap" style={{ marginTop: '0.8rem' }}>
        <label className="small row gap">
          Prices in
          <select value={cfg.currency} onChange={(e) => save({ currency: e.target.value })}>
            {[...new Set([cfg.currency, ...CURRENCIES])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="small row gap">
          Sales from
          <select value={cfg.region} onChange={(e) => save({ region: e.target.value })}>
            {REGIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorNote error={error} />
    </div>
  );
}

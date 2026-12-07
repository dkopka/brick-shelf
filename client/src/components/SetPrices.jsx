import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ago, money, RETAIL } from '../money.js';

/**
 * What a set cost at LEGO when it came out (Brickset) and what it sells for
 * now (BrickLink, last 6 months of sales).
 */
export default function SetPrices({ set, onUpdated }) {
  const { notify } = useApp();
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const waited = useRef(0);

  useEffect(() => {
    api.priceSettings().then(setCfg, () => {});
  }, []);

  const retailDue = cfg?.brickset.hasKey && !set.retail_checked_at && !set.retail_error;
  const marketDue = cfg?.bricklink.hasKeys && !set.market_checked_at && !set.market_error;
  // A set just added is looked up in the background: check back for a little while.
  useEffect(() => {
    if (!(retailDue || marketDue) || waited.current >= 5) return;
    const t = setTimeout(() => {
      waited.current++;
      onUpdated();
    }, 2000);
    return () => clearTimeout(t);
  }, [retailDue, marketDue, set, onUpdated]);

  if (!cfg) return null;
  const configured = cfg.brickset.hasKey || cfg.bricklink.hasKeys;

  async function lookUp() {
    setBusy(true);
    try {
      const row = await api.lookUpPrices(set.id);
      const problems = [row.retail_error, row.market_error].filter(Boolean);
      if (problems.length) notify(problems.join(' · '), 'error');
      onUpdated();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const home = RETAIL[cfg.retailCountry] ?? RETAIL.US;
  const others = Object.entries(RETAIL).filter(([c, r]) => c !== cfg.retailCountry && set[r.field] != null);
  const anyRetail = set[home.field] != null || others.length > 0;
  const checked = [set.retail_checked_at, set.market_checked_at].filter(Boolean).sort().at(-1);
  const sold = (avg, n) =>
    avg != null ? (
      <>
        ≈ {money(avg, set.market_currency)}{' '}
        <span className="muted small">
          ({n} sold in the last 6 months)
        </span>
      </>
    ) : (
      <span className="muted">none sold in the last 6 months</span>
    );

  return (
    <div className="set-prices">
      <h3>Price</h3>
      {!configured ? (
        <p className="small muted">
          Add a Brickset key and BrickLink keys in <Link to="/settings">Settings</Link> to see what this set cost at LEGO and what it sells for
          now.
        </p>
      ) : (
        <>
          <dl className="facts">
            {(cfg.brickset.hasKey || anyRetail || set.retail_error) && (
              <>
                <dt>At LEGO</dt>
                <dd>
                  {anyRetail ? (
                    <>
                      {set[home.field] != null ? money(set[home.field], home.currency) : <span className="muted">no {home.label} price</span>}
                      {others.length > 0 && (
                        <span className="muted small">
                          {' · '}
                          {others.map(([c, r]) => money(set[r.field], r.currency)).join(' · ')}
                        </span>
                      )}
                      {set.launched && <span className="muted small"> · from {set.launched.slice(0, 4)}</span>}
                    </>
                  ) : (
                    <span className="muted">{set.retail_error || (set.retail_checked_at ? 'no price at LEGO' : 'not looked up yet')}</span>
                  )}
                </dd>
              </>
            )}
            {(cfg.bricklink.hasKeys || set.market_checked_at || set.market_error) && (
              <>
                <dt>Sells new</dt>
                <dd>{set.market_checked_at && !set.market_error ? sold(set.new_avg, set.new_sold) : <span className="muted">{set.market_error || 'not looked up yet'}</span>}</dd>
                {set.market_checked_at && !set.market_error && (
                  <>
                    <dt>Sells used</dt>
                    <dd>{sold(set.used_avg, set.used_sold)}</dd>
                  </>
                )}
              </>
            )}
          </dl>
          <p className="small muted price-foot">
            {checked ? `Updated ${ago(checked)}. ` : ''}
            LEGO prices from Brickset, sales on BrickLink{set.missing_count > 0 ? ' (for a complete set)' : ''}.{' '}
            <button className="link small" onClick={lookUp} disabled={busy}>
              {busy ? 'Looking up…' : checked ? 'Update' : 'Look up now'}
            </button>
          </p>
        </>
      )}
    </div>
  );
}

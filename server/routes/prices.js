import { Router } from 'express';
import { getSetting, setSetting } from '../db.js';
import { HttpError, intParam } from '../http.js';

export const PRICE_KEYS = {
  brickset: 'brickset_api_key',
  consumerKey: 'bricklink_consumer_key',
  consumerSecret: 'bricklink_consumer_secret',
  token: 'bricklink_token',
  tokenSecret: 'bricklink_token_secret',
  currency: 'price_currency',
  region: 'price_region',
  retailCountry: 'retail_country',
};

export const RETAIL_COUNTRIES = ['US', 'UK', 'CA', 'DE'];
// BrickLink's store regions; '' means stores everywhere.
export const MARKET_REGIONS = ['', 'europe', 'eu', 'north_america', 'south_america', 'asia', 'oceania', 'africa', 'middle_east'];
const STALE = '-7 days'; // prices are looked up again after a week

// Errors about the keys or the daily limit stop that service for the whole run;
// other errors belong to one set and are kept with it.
const STOPS_RETAIL = ['NO_BRICKSET_KEY', 'BRICKSET_KEY', 'BRICKSET_LIMIT'];
const STOPS_MARKET = ['NO_BRICKLINK_KEYS', 'BRICKLINK_AUTH'];

/**
 * Looks up and stores set prices, one set at a time (both services have
 * limits), and runs "update all prices" in the background.
 */
export function createPriceUpdater({ db, brickset, bricklink }) {
  const marketOptions = () => ({ currency: getSetting(db, PRICE_KEYS.currency) || 'USD', region: getSetting(db, PRICE_KEYS.region) || '' });
  const ensureRow = db.prepare('INSERT OR IGNORE INTO set_prices (set_num) VALUES (?)');
  const saveRetail = db.prepare(`
    UPDATE set_prices SET retail_us = @us, retail_uk = @uk, retail_ca = @ca, retail_de = @de, launched = @launched,
      retail_checked_at = datetime('now'), retail_error = @error
    WHERE set_num = @setNum`);
  const saveMarket = db.prepare(`
    UPDATE set_prices SET market_currency = @currency, market_region = @region, new_avg = @newAvg, new_sold = @newSold,
      used_avg = @usedAvg, used_sold = @usedSold, market_checked_at = datetime('now'), market_error = @error
    WHERE set_num = @setNum`);
  const retailFailed = db.prepare('UPDATE set_prices SET retail_error = ? WHERE set_num = ?');
  const marketFailed = db.prepare('UPDATE set_prices SET market_error = ? WHERE set_num = ?');

  async function lookUpRetail(setNum) {
    try {
      const r = await brickset.getRetail(setNum);
      const none = { us: null, uk: null, ca: null, de: null, launched: null };
      saveRetail.run({ ...none, ...r, setNum, error: r ? null : 'Brickset doesn’t list this set' });
    } catch (err) {
      if (STOPS_RETAIL.includes(err.code)) throw err;
      retailFailed.run(err.message, setNum);
    }
  }

  async function lookUpMarket(setNum) {
    const { currency, region } = marketOptions();
    try {
      const m = await bricklink.getMarket(setNum, { currency, region });
      saveMarket.run({
        setNum,
        currency: m?.currency ?? currency,
        region,
        newAvg: m?.new.avg ?? null,
        newSold: m?.new.sold ?? null,
        usedAvg: m?.used.avg ?? null,
        usedSold: m?.used.sold ?? null,
        error: m ? null : 'BrickLink doesn’t list this set',
      });
    } catch (err) {
      if (STOPS_MARKET.includes(err.code)) throw err;
      marketFailed.run(err.message, setNum);
    }
  }

  // One lookup at a time, in the order asked for.
  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  /** Looks up both prices of one set now (waits for lookups already queued). */
  function lookUp(setNum, { retail = brickset.hasKey(), market = bricklink.hasKeys() } = {}) {
    return enqueue(async () => {
      ensureRow.run(setNum);
      if (retail) await lookUpRetail(setNum);
      if (market) await lookUpMarket(setNum);
    });
  }

  const job = { running: false, done: 0, total: 0, stopped: [] };

  /** Sets with no price yet, or one older than a week (or every set, with all). */
  function due({ all = false } = {}) {
    const { currency, region } = marketOptions();
    return db
      .prepare(
        `SELECT DISTINCT s.set_num,
           (@all OR pr.retail_checked_at IS NULL OR pr.retail_checked_at < datetime('now', @stale)) AS retail,
           (@all OR pr.market_checked_at IS NULL OR pr.market_checked_at < datetime('now', @stale)
              OR pr.market_currency IS NOT @currency OR COALESCE(pr.market_region, '') <> @region) AS market
         FROM sets s LEFT JOIN set_prices pr ON pr.set_num = s.set_num
         ORDER BY s.set_num`,
      )
      .all({ all: all ? 1 : 0, stale: STALE, currency, region })
      .map((r) => ({ setNum: r.set_num, retail: Boolean(r.retail) && brickset.hasKey(), market: Boolean(r.market) && bricklink.hasKeys() }))
      .filter((r) => r.retail || r.market);
  }

  function updateAll({ all = false } = {}) {
    if (job.running) return status();
    const todo = due({ all });
    Object.assign(job, { running: todo.length > 0, done: 0, total: todo.length, stopped: [] });
    let retailStop = null;
    let marketStop = null;
    for (const item of todo) {
      enqueue(async () => {
        try {
          ensureRow.run(item.setNum);
          if (item.retail && !retailStop) await lookUpRetail(item.setNum).catch((err) => (retailStop = err.message));
          if (item.market && !marketStop) await lookUpMarket(item.setNum).catch((err) => (marketStop = err.message));
        } finally {
          job.done++;
          job.stopped = [retailStop, marketStop].filter(Boolean);
          if (job.done >= job.total) job.running = false;
        }
      });
    }
    return status();
  }

  const status = () => ({ ...job, stopped: [...job.stopped] });

  return {
    lookUp,
    updateAll,
    status,
    configured: () => brickset.hasKey() || bricklink.hasKeys(),
    /** After adding a set: look its price up in the background, if there's anything to look up. */
    lookUpLater(setNum) {
      const [item] = due().filter((d) => d.setNum === setNum);
      if (item) lookUp(setNum, item).catch(() => {});
    },
  };
}

const mask = (v) => (v ? `${v.slice(0, 4)}…${v.slice(-4)}` : null);

export function pricesRouter({ db, brickset, bricklink, updater }) {
  const r = Router();

  const info = () => ({
    brickset: { hasKey: brickset.hasKey(), maskedKey: mask(getSetting(db, PRICE_KEYS.brickset)) },
    bricklink: { hasKeys: bricklink.hasKeys(), maskedKey: mask(getSetting(db, PRICE_KEYS.consumerKey)) },
    currency: getSetting(db, PRICE_KEYS.currency) || 'USD',
    region: getSetting(db, PRICE_KEYS.region) || '',
    retailCountry: getSetting(db, PRICE_KEYS.retailCountry) || 'US',
  });

  r.get('/prices/settings', (req, res) => res.json(info()));

  // Any of: { bricksetKey, bricklink: { consumerKey, consumerSecret, token, tokenSecret }, currency, region, retailCountry }.
  // An empty bricksetKey or bricklink: null removes the keys.
  r.put('/prices/settings', (req, res) => {
    const body = req.body ?? {};
    const changes = [];
    if ('bricksetKey' in body) {
      const key = String(body.bricksetKey ?? '').trim();
      if (key && !/^[A-Za-z0-9-]{8,80}$/.test(key)) throw new HttpError(400, 'That does not look like a Brickset API key');
      changes.push([PRICE_KEYS.brickset, key || null]);
    }
    if ('bricklink' in body) {
      const bl = body.bricklink;
      const names = ['consumerKey', 'consumerSecret', 'token', 'tokenSecret'];
      if (bl) {
        for (const n of names) {
          const v = String(bl[n] ?? '').trim();
          if (!/^[A-Za-z0-9]{8,80}$/.test(v)) throw new HttpError(400, 'Fill in all four BrickLink values, copied from its API page');
          changes.push([PRICE_KEYS[n], v]);
        }
      } else {
        for (const n of names) changes.push([PRICE_KEYS[n], null]);
      }
    }
    if ('currency' in body) {
      const c = String(body.currency ?? '').toUpperCase();
      if (!/^[A-Z]{3}$/.test(c)) throw new HttpError(400, 'currency must be a three-letter code such as USD');
      changes.push([PRICE_KEYS.currency, c]);
    }
    if ('region' in body) {
      if (!MARKET_REGIONS.includes(body.region ?? '')) throw new HttpError(400, `region must be one of ${MARKET_REGIONS.filter(Boolean).join(', ')} or empty`);
      changes.push([PRICE_KEYS.region, body.region || null]);
    }
    if ('retailCountry' in body) {
      if (!RETAIL_COUNTRIES.includes(body.retailCountry)) throw new HttpError(400, `retailCountry must be one of ${RETAIL_COUNTRIES.join(', ')}`);
      changes.push([PRICE_KEYS.retailCountry, body.retailCountry]);
    }
    db.transaction(() => changes.forEach(([k, v]) => setSetting(db, k, v)))();
    res.json(info());
  });

  r.post('/prices/settings/test', async (req, res) => {
    const service = req.body?.service;
    if (service === 'brickset') await brickset.testKey();
    else if (service === 'bricklink') await bricklink.testKeys();
    else throw new HttpError(400, 'service must be brickset or bricklink');
    res.json({ ok: true });
  });

  // Look up the prices of one set now.
  r.post('/sets/:id/prices', async (req, res) => {
    const set = db.prepare('SELECT set_num FROM sets WHERE id = ?').get(intParam(req.params.id, 'set id'));
    if (!set) throw new HttpError(404, 'Set not found');
    if (!updater.configured()) throw new HttpError(400, 'Add a Brickset key or BrickLink keys on the Settings page first', 'NO_PRICE_KEYS');
    await updater.lookUp(set.set_num);
    res.json(db.prepare('SELECT * FROM set_prices WHERE set_num = ?').get(set.set_num));
  });

  // Update the prices of the whole collection in the background: { all } also redoes recent ones.
  r.post('/prices/update', (req, res) => {
    if (!updater.configured()) throw new HttpError(400, 'Add a Brickset key or BrickLink keys on the Settings page first', 'NO_PRICE_KEYS');
    res.json(updater.updateAll({ all: Boolean(req.body?.all) }));
  });
  r.get('/prices/update', (req, res) => res.json(updater.status()));

  return r;
}

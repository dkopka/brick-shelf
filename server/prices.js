// Prices of sets from two services:
// - Brickset (https://brickset.com/article/52664/api-version-3-documentation):
//   LEGO's own retail price at launch, in the US, UK, Canada and Germany.
// - BrickLink (https://www.bricklink.com/v3/api.page): what the set sold for
//   on the BrickLink marketplace in the last 6 months, new and used.
// Both answer errors with HTTP 200 and the error in the body.

import crypto from 'node:crypto';

export class PriceError extends Error {
  constructor(message, { status = 502, code = 'PRICE_ERROR' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** RFC 3986 percent-encoding, as OAuth 1.0 wants it. */
const enc = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The OAuth 1.0 HMAC-SHA1 signature of a request (https://oauth.net/core/1.0/#signing_process):
 * the query of `url` and the oauth_* values are signed together.
 */
export function oauthSignature({ method, url, oauth, consumerSecret, tokenSecret }) {
  const u = new URL(url);
  const pairs = [...u.searchParams.entries(), ...Object.entries(oauth)]
    .map(([k, v]) => [enc(k), enc(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0));
  const base = [
    method.toUpperCase(),
    enc(`${u.protocol}//${u.host}${u.pathname}`),
    enc(pairs.map(([k, v]) => `${k}=${v}`).join('&')),
  ].join('&');
  return crypto.createHmac('sha1', `${enc(consumerSecret)}&${enc(tokenSecret)}`).update(base).digest('base64');
}

/** The Authorization header for a BrickLink request. */
export function oauthHeader({ method = 'GET', url, consumerKey, consumerSecret, token, tokenSecret, nonce, timestamp }) {
  const oauth = {
    oauth_consumer_key: consumerKey,
    oauth_token: token,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(timestamp ?? Math.floor(Date.now() / 1000)),
    oauth_nonce: nonce ?? crypto.randomBytes(12).toString('hex'),
    oauth_version: '1.0',
  };
  oauth.oauth_signature = oauthSignature({ method, url, oauth, consumerSecret, tokenSecret });
  return `OAuth realm="", ${Object.entries(oauth)
    .map(([k, v]) => `${k}="${enc(v)}"`)
    .join(', ')}`;
}

async function getJson(fetchImpl, url, init, service) {
  let res;
  try {
    res = await fetchImpl(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  } catch (err) {
    throw new PriceError(`Could not reach ${service}: ${err.cause?.code || err.message}`, { code: 'UNREACHABLE' });
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new PriceError(`${service} sent an answer that isn't JSON (HTTP ${res.status})`);
  }
}

const COUNTRIES = ['US', 'UK', 'CA', 'DE'];

export function createBrickset({ baseUrl = 'https://brickset.com/api/v3.asmx', getKey, fetchImpl = fetch }) {
  async function call(method, params) {
    const key = getKey();
    if (!key) throw new PriceError('No Brickset API key yet. Add it on the Settings page.', { status: 400, code: 'NO_BRICKSET_KEY' });
    const url = new URL(`${baseUrl}/${method}`);
    url.searchParams.set('apiKey', key);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const body = await getJson(fetchImpl, url, {}, 'Brickset');
    if (body.status !== 'success') {
      const msg = body.message || 'unknown error';
      if (/limit/i.test(msg)) {
        throw new PriceError('Brickset’s daily limit of lookups is used up; the rest will be looked up tomorrow.', { status: 429, code: 'BRICKSET_LIMIT' });
      }
      if (/api key/i.test(msg)) throw new PriceError('Brickset says the API key is not valid.', { status: 400, code: 'BRICKSET_KEY' });
      throw new PriceError(`Brickset: ${msg}`);
    }
    return body;
  }

  return {
    hasKey: () => Boolean(getKey()),
    testKey: () => call('checkKey', {}),
    /** LEGO's retail prices of a set ("10179-1"), or null if Brickset doesn't know it. */
    async getRetail(setNum) {
      const body = await call('getSets', { userHash: '', params: JSON.stringify({ setNumber: setNum }) });
      const set = body.sets?.[0];
      if (!set) return null;
      const lego = set.LEGOCom ?? {};
      const price = (c) => {
        const v = Number(lego[c]?.retailPrice);
        return Number.isFinite(v) && v > 0 ? v : null;
      };
      const dates = COUNTRIES.map((c) => lego[c]?.dateFirstAvailable).filter(Boolean).sort();
      return {
        us: price('US'),
        uk: price('UK'),
        ca: price('CA'),
        de: price('DE'),
        launched: (dates[0] ?? set.launchDate ?? null)?.slice(0, 10) ?? null,
      };
    },
  };
}

export function createBrickLink({ baseUrl = 'https://api.bricklink.com/api/store/v1', getCreds, fetchImpl = fetch }) {
  const hasKeys = () => {
    const c = getCreds();
    return Boolean(c.consumerKey && c.consumerSecret && c.token && c.tokenSecret);
  };

  async function get(path, params = {}) {
    if (!hasKeys()) throw new PriceError('No BrickLink API keys yet. Add them on the Settings page.', { status: 400, code: 'NO_BRICKLINK_KEYS' });
    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    const headers = { Authorization: oauthHeader({ method: 'GET', url: url.href, ...getCreds() }) };
    const body = await getJson(fetchImpl, url, { headers }, 'BrickLink');
    const code = Number(body.meta?.code);
    if (code >= 200 && code < 300) return body.data;
    if (code === 404) return null;
    const detail = body.meta?.description || body.meta?.message || `error ${code}`;
    if (code === 401 || code === 403) {
      // e.g. "TOKEN_IP_MISMATCHED: consumer: …, IP: 203.0.113.5": the access token is tied to an IP address.
      const ip = /IP[_ ]MISMATCH/i.test(detail) ? detail.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/)?.[1] : null;
      throw new PriceError(
        ip
          ? `BrickLink refused the keys: this computer’s address (${ip}) isn’t the one registered for your access token. Register ${ip} on BrickLink’s API page and copy the new token here.`
          : `BrickLink refused the keys: ${detail}`,
        { status: 400, code: 'BRICKLINK_AUTH' },
      );
    }
    throw new PriceError(`BrickLink: ${detail}`);
  }

  const amount = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  };

  return {
    hasKeys,
    // A cheap call that needs valid keys.
    testKeys: () => get('/colors/1'),
    /**
     * Average price a set sold for in the last 6 months, new and used, or null
     * if BrickLink doesn't know it. region: e.g. 'europe' (all stores if empty).
     */
    async getMarket(setNum, { currency, region } = {}) {
      const guide = (condition) =>
        get(`/items/SET/${encodeURIComponent(setNum)}/price`, {
          guide_type: 'sold',
          new_or_used: condition,
          currency_code: currency,
          region,
        });
      const fresh = await guide('N');
      if (!fresh) return null;
      const used = await guide('U');
      const pick = (g) => ({ avg: g?.total_quantity > 0 ? amount(g.qty_avg_price ?? g.avg_price) : null, sold: g?.total_quantity ?? 0 });
      return { currency: fresh.currency_code || currency || null, new: pick(fresh), used: pick(used) };
    },
  };
}

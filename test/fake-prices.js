// Stand-ins for the Brickset and BrickLink APIs, answering the way the real
// ones do: HTTP 200 even for errors, with the error in the body.
import express from 'express';
import { oauthSignature } from '../server/prices.js';

export const BRICKSET_KEY = 'abcd-1234-efgh-5678';
export const BRICKLINK = { consumerKey: 'CK11112222333344', consumerSecret: 'CS55556666777788', token: 'TK99990000111122', tokenSecret: 'TS33334444555566' };

const listen = (app, path = '') =>
  new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ baseUrl: `http://127.0.0.1:${server.address().port}${path}`, close: () => server.close() }));
  });

export async function startFakeBrickset({ limit = Infinity } = {}) {
  const app = express();
  const calls = [];
  let used = 0;
  app.get('/api/v3.asmx/:method', (req, res) => {
    calls.push({ method: req.params.method, query: req.query });
    if (req.query.apiKey !== BRICKSET_KEY) return res.json({ status: 'error', message: 'Invalid API key' });
    if (req.params.method === 'checkKey') return res.json({ status: 'success' });
    if (req.params.method !== 'getSets') return res.status(404).end();
    if (++used > limit) return res.json({ status: 'error', message: 'API limit exceeded' });
    const { setNumber } = JSON.parse(req.query.params);
    if (setNumber !== '42652-1') return res.json({ status: 'success', matches: 0, sets: [] });
    res.json({
      status: 'success',
      matches: 1,
      sets: [
        {
          setID: 32000,
          number: '42652',
          numberVariant: 1,
          name: 'Holiday Tree',
          year: 2023,
          LEGOCom: {
            US: { retailPrice: 19.99, dateFirstAvailable: '2023-10-01T00:00:00Z' },
            UK: { retailPrice: 17.99, dateFirstAvailable: '2023-09-25T00:00:00Z' },
            CA: {},
            DE: { retailPrice: 19.99 },
          },
        },
      ],
    });
  });
  return { ...(await listen(app, '/api/v3.asmx')), calls };
}

export async function startFakeBrickLink({ ip = null } = {}) {
  const app = express();
  const calls = [];
  const meta = (code, message, description) => ({ meta: { code, message, description } });
  app.get('/api/store/v1/*rest', (req, res) => {
    calls.push({ path: req.path, query: req.query });
    // Check the OAuth header the way BrickLink does: signed with the secrets.
    const auth = req.get('authorization') ?? '';
    const p = Object.fromEntries([...auth.matchAll(/(oauth_\w+)="([^"]*)"/g)].map(([, k, v]) => [k, decodeURIComponent(v)]));
    if (!auth.startsWith('OAuth ') || !p.oauth_signature) return res.json(meta(401, 'BAD_OAUTH_REQUEST', 'PARAMETER_ABSENT: OAuth Parameters are Missing'));
    if (p.oauth_consumer_key !== BRICKLINK.consumerKey) return res.json(meta(401, 'BAD_OAUTH_REQUEST', 'CONSUMER_KEY_UNKNOWN'));
    const { oauth_signature: sig, ...oauth } = p;
    const url = `http://${req.get('host')}${req.originalUrl}`;
    const expected = oauthSignature({ method: 'GET', url, oauth, consumerSecret: BRICKLINK.consumerSecret, tokenSecret: BRICKLINK.tokenSecret });
    if (sig !== expected) return res.json(meta(401, 'BAD_OAUTH_REQUEST', 'SIGNATURE_INVALID'));
    if (ip) return res.json(meta(401, 'BAD_OAUTH_REQUEST', `TOKEN_IP_MISMATCHED: consumer: ${BRICKLINK.consumerKey} IP: ${ip}`));
    if (req.path === '/api/store/v1/colors/1') return res.json({ ...meta(200, 'OK', 'OK'), data: { color_id: 1, color_name: 'White' } });
    const m = req.path.match(/^\/api\/store\/v1\/items\/SET\/([^/]+)\/price$/);
    if (!m) return res.json(meta(404, 'RESOURCE_NOT_FOUND', 'not found'));
    if (decodeURIComponent(m[1]) !== '42652-1') return res.json(meta(404, 'RESOURCE_NOT_FOUND', 'Item not found'));
    const used = req.query.new_or_used === 'U';
    const currency = req.query.currency_code || 'USD';
    res.json({
      ...meta(200, 'OK', 'OK'),
      data: {
        item: { no: '42652-1', type: 'SET' },
        new_or_used: used ? 'U' : 'N',
        currency_code: currency,
        min_price: '10.0000',
        max_price: '40.0000',
        avg_price: used ? '14.5000' : '24.1234',
        qty_avg_price: used ? '13.9900' : '23.4567',
        unit_quantity: used ? 3 : 12,
        total_quantity: used ? 4 : 15,
        price_detail: [],
      },
    });
  });
  return { ...(await listen(app, '/api/store/v1')), calls };
}

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getSetting } from './db.js';
import { createBrickognize } from './brickognize.js';
import { createCaptureStore } from './capture.js';
import { createBrickLink, createBrickset } from './prices.js';
import { createRebrickable } from './rebrickable.js';
import { captureRouter } from './routes/capture.js';
import { API_KEY_SETTING, catalogRouter } from './routes/catalog.js';
import { orphansRouter } from './routes/orphans.js';
import { createPriceUpdater, PRICE_KEYS, pricesRouter } from './routes/prices.js';
import { setsRouter } from './routes/sets.js';

export function createApp({
  db,
  images,
  clientDist,
  envApiKey = '',
  rebrickableBase,
  catalog,
  minIntervalMs,
  captureDir,
  brickognizeUrl,
  bricksetBase,
  bricklinkBase,
  listen = { host: '127.0.0.1', port: 3001 },
}) {
  const brickognize = createBrickognize({ baseUrl: brickognizeUrl });
  const capture = createCaptureStore({ dir: captureDir, recognise: brickognize.identify });
  const clientReady = () => Boolean(clientDist && fs.existsSync(path.join(clientDist, 'index.html')));
  catalog ??= createRebrickable({
    baseUrl: rebrickableBase,
    getApiKey: () => envApiKey || getSetting(db, API_KEY_SETTING) || '',
    minIntervalMs,
  });
  const brickset = createBrickset({ baseUrl: bricksetBase, getKey: () => getSetting(db, PRICE_KEYS.brickset) || '' });
  const bricklink = createBrickLink({
    baseUrl: bricklinkBase,
    getCreds: () => ({
      consumerKey: getSetting(db, PRICE_KEYS.consumerKey),
      consumerSecret: getSetting(db, PRICE_KEYS.consumerSecret),
      token: getSetting(db, PRICE_KEYS.token),
      tokenSecret: getSetting(db, PRICE_KEYS.tokenSecret),
    }),
  });
  const prices = createPriceUpdater({ db, brickset, bricklink });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));

  const api = express.Router();
  api.get('/health', (req, res) => res.json({ ok: true }));
  api.use(setsRouter({ db, catalog, images, prices }));
  api.use(pricesRouter({ db, brickset, bricklink, updater: prices }));
  api.use(orphansRouter({ db }));
  api.use(catalogRouter({ db, catalog, images, envApiKey }));
  api.use(captureRouter({ store: capture, catalog, listen, clientReady }));
  api.use((req, res) => res.status(404).json({ error: 'Not found' }));
  app.use('/api', api);

  // Serve the built frontend (npm run build) with client-side routing.
  if (clientDist && fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 && !err.code ? 'Something went wrong on the server' : err.message, code: err.code });
  });

  return app;
}

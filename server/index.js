import { createApp } from './app.js';
import { config } from './config.js';
import { openDb } from './db.js';
import { createImageCache } from './images.js';

const db = openDb(config.dbFile);
const images = createImageCache({ dir: config.imageDir });
const app = createApp({
  db,
  images,
  clientDist: config.clientDist,
  envApiKey: config.rebrickableKey,
  rebrickableBase: config.rebrickableBase,
  captureDir: config.captureDir,
  brickognizeUrl: config.brickognizeUrl,
  bricksetBase: config.bricksetBase,
  bricklinkBase: config.bricklinkBase,
  listen: { host: config.host, port: config.port },
});

const server = app.listen(config.port, config.host, () => {
  console.log(`Brick Shelf API running on http://localhost:${config.port}`);
  console.log(`Database: ${config.dbFile}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}

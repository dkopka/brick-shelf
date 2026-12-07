import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

const dataDir = path.resolve(root, process.env.DATA_DIR || 'data');

export const config = {
  root,
  port: Number(process.env.PORT) || 3001,
  host: process.env.HOST || '127.0.0.1',
  dataDir,
  dbFile: path.join(dataDir, 'brick-shelf.db'),
  imageDir: path.join(dataDir, 'images'),
  captureDir: path.join(dataDir, 'captures'),
  brickognizeUrl: (process.env.BRICKOGNIZE_URL || 'https://api.brickognize.com').replace(/\/+$/, ''),
  clientDist: path.join(root, 'client', 'dist'),
  rebrickableKey: (process.env.REBRICKABLE_API_KEY || '').trim(),
  bricksetBase: (process.env.BRICKSET_BASE_URL || 'https://brickset.com/api/v3.asmx').replace(/\/+$/, ''),
  bricklinkBase: (process.env.BRICKLINK_BASE_URL || 'https://api.bricklink.com/api/store/v1').replace(/\/+$/, ''),
  rebrickableBase: (process.env.REBRICKABLE_BASE_URL || 'https://rebrickable.com/api/v3').replace(/\/+$/, ''),
};

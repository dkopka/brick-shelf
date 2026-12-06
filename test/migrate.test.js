import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDb } from '../server/db.js';

// The sets table as the first version of the app created it.
const V1_SCHEMA = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE sets (
  id INTEGER PRIMARY KEY, set_num TEXT NOT NULL, name TEXT NOT NULL, year INTEGER, theme TEXT,
  num_parts INTEGER, image_url TEXT, rebrickable_url TEXT, owner TEXT, notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE set_parts (
  id INTEGER PRIMARY KEY, set_id INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
  part_num TEXT NOT NULL, part_name TEXT, color_id INTEGER, color_name TEXT, color_rgb TEXT,
  element_id TEXT, quantity INTEGER NOT NULL CHECK (quantity > 0), is_spare INTEGER NOT NULL DEFAULT 0,
  image_url TEXT, missing_qty INTEGER NOT NULL DEFAULT 0 CHECK (missing_qty >= 0 AND missing_qty <= quantity));
`;

test('a database from the first version is upgraded without losing data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brickshelf-db-'));
  const file = path.join(dir, 'old.db');
  const old = new Database(file);
  old.exec(V1_SCHEMA);
  old.exec(`
    INSERT INTO sets (id, set_num, name, num_parts) VALUES (1, '42652-1', 'Untouched', 5), (2, '10294-1', 'Half counted', 9);
    INSERT INTO set_parts (set_id, part_num, quantity, missing_qty) VALUES (1, '3001', 2, 0), (2, '3001', 2, 1);
  `);
  old.close();

  const db = openDb(file);
  const sets = db.prepare('SELECT id, name, stage, board_pos, started_at FROM sets ORDER BY id').all();
  assert.equal(sets[0].stage, 'todo');
  assert.equal(sets[1].stage, 'counting', 'sets with missing pieces were being counted');
  assert.ok(sets[1].started_at);
  assert.deepEqual(sets.map((s) => s.board_pos), [1, 2]);
  assert.equal(db.prepare('SELECT missing_qty FROM set_parts WHERE set_id = 2').get().missing_qty, 1);
  db.close();

  // Opening again changes nothing.
  const again = openDb(file);
  assert.equal(again.prepare("SELECT COUNT(*) AS n FROM sets WHERE stage = 'counting'").get().n, 1);
  again.close();
  fs.rmSync(dir, { recursive: true });
});

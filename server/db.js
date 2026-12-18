import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  db.exec(SCHEMA);
  return db;
}

/** Brings databases created by older versions up to date (schema.sql describes the current shape). */
function migrate(db) {
  const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const setCols = columns('sets');
  if (setCols.length && !setCols.includes('stage')) {
    // v1.1: counting workflow. Sets that already have missing pieces marked were
    // being counted; everything else still has to be counted.
    db.transaction(() => {
      db.exec(`
        ALTER TABLE sets ADD COLUMN stage TEXT NOT NULL DEFAULT 'todo' CHECK (stage IN ('todo', 'counting', 'done'));
        ALTER TABLE sets ADD COLUMN board_pos REAL NOT NULL DEFAULT 0;
        ALTER TABLE sets ADD COLUMN started_at TEXT;
        ALTER TABLE sets ADD COLUMN done_at TEXT;
        UPDATE sets SET board_pos = id;
        UPDATE sets SET stage = 'counting', started_at = updated_at
          WHERE EXISTS (SELECT 1 FROM set_parts p WHERE p.set_id = sets.id AND p.missing_qty > 0);
      `);
    })();
  }
}

export function getSetting(db, key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
}

export function setSetting(db, key, value) {
  if (value === null || value === undefined || value === '') {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  } else {
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(key, value);
  }
}

/**
 * SQL condition: orphan `o` is the same piece as set part `p`.
 * Same LEGO element ID, or the same design number in the same colour, where
 * design numbers of one piece in different moulds count as the same (part_same).
 */
export const ORPHAN_MATCHES_PART = `(
  (o.element_id IS NOT NULL AND o.element_id = p.element_id)
  OR (o.color_id IS NOT NULL AND o.color_id = p.color_id
      AND (o.part_num = p.part_num
        OR EXISTS (SELECT 1 FROM part_same same_ WHERE same_.part_num = o.part_num AND same_.same_as = p.part_num)))
)`;

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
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
 * Same LEGO element ID, or same design number in the same colour.
 */
export const ORPHAN_MATCHES_PART = `(
  (o.element_id IS NOT NULL AND o.element_id = p.element_id)
  OR (o.color_id IS NOT NULL AND o.part_num = p.part_num AND o.color_id = p.color_id)
)`;

export function orphanMatchesPart(o, p) {
  return Boolean(
    (o.element_id && o.element_id === p.element_id) ||
      (o.color_id != null && o.part_num === p.part_num && o.color_id === p.color_id),
  );
}

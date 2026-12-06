import { Router } from 'express';
import { ORPHAN_MATCHES_PART } from '../db.js';
import { HttpError, intParam, optText } from '../http.js';
import { normalizeSetNum } from '../rebrickable.js';

const SET_SUMMARY_SQL = `
  SELECT s.*,
    COALESCE(SUM(CASE WHEN p.is_spare = 0 THEN p.missing_qty END), 0)               AS missing_count,
    COUNT(CASE WHEN p.is_spare = 0 AND p.missing_qty > 0 THEN 1 END)                AS missing_kinds,
    COALESCE(SUM(CASE WHEN p.is_spare = 0 THEN p.quantity END), 0)                  AS inventory_count,
    (SELECT COUNT(*) FROM set_parts p WHERE p.set_id = s.id AND p.missing_qty > 0
       AND EXISTS (SELECT 1 FROM orphans o WHERE ${ORPHAN_MATCHES_PART}))           AS orphan_hits
  FROM sets s
  LEFT JOIN set_parts p ON p.set_id = s.id
`;

function withStatus(row) {
  return row && { ...row, status: row.missing_count > 0 ? 'missing' : 'complete' };
}

export function setsRouter({ db, catalog, images }) {
  const r = Router();

  const getSummary = (id) => withStatus(db.prepare(`${SET_SUMMARY_SQL} WHERE s.id = ? GROUP BY s.id`).get(id));
  const mustGetSet = (id) => {
    const s = getSummary(intParam(id, 'set id'));
    if (!s) throw new HttpError(404, 'Set not found');
    return s;
  };

  r.get('/sets', (req, res) => {
    const rows = db.prepare(`${SET_SUMMARY_SQL} GROUP BY s.id ORDER BY s.created_at DESC, s.id DESC`).all();
    res.json(rows.map(withStatus));
  });

  r.post('/sets', async (req, res) => {
    const setNum = normalizeSetNum(req.body?.setNum);
    if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(setNum)) throw new HttpError(400, 'Enter a set number such as 42652');

    const existing = db.prepare('SELECT id FROM sets WHERE set_num = ?').all(setNum);
    if (existing.length && !req.body?.allowDuplicate) {
      return res.status(409).json({
        error: `Set ${setNum} is already in the collection. Add it again as a second copy?`,
        code: 'DUPLICATE',
        existingId: existing[0].id,
      });
    }

    const found = await catalog.getSetWithInventory(setNum);
    if (!found) throw new HttpError(404, `Set ${setNum} was not found on Rebrickable`);

    const insertSet = db.prepare(`
      INSERT INTO sets (set_num, name, year, theme, num_parts, image_url, rebrickable_url, owner)
      VALUES (@set_num, @name, @year, @theme, @num_parts, @image_url, @rebrickable_url, @owner)`);
    const insertPart = db.prepare(`
      INSERT INTO set_parts (set_id, part_num, part_name, color_id, color_name, color_rgb, element_id, quantity, is_spare, image_url)
      VALUES (@set_id, @part_num, @part_name, @color_id, @color_name, @color_rgb, @element_id, @quantity, @is_spare, @image_url)`);

    const id = db.transaction(() => {
      const { lastInsertRowid } = insertSet.run({ ...found.set, owner: optText(req.body?.owner, 60) });
      for (const p of found.parts) insertPart.run({ ...p, set_id: lastInsertRowid });
      return Number(lastInsertRowid);
    })();

    images?.prefetch([found.set.image_url, ...found.parts.map((p) => p.image_url)]);
    res.status(201).json(getSummary(id));
  });

  r.get('/sets/:id', (req, res) => {
    const set = mustGetSet(req.params.id);
    const parts = db
      .prepare(
        `SELECT p.*,
           COALESCE((SELECT SUM(o.quantity) FROM orphans o WHERE ${ORPHAN_MATCHES_PART}), 0) AS orphan_qty,
           (SELECT o.id FROM orphans o WHERE ${ORPHAN_MATCHES_PART} ORDER BY o.quantity DESC LIMIT 1) AS orphan_id
         FROM set_parts p
         WHERE p.set_id = ?
         ORDER BY p.is_spare, p.color_name COLLATE NOCASE, p.part_name COLLATE NOCASE`,
      )
      .all(set.id);
    res.json({ ...set, parts });
  });

  r.patch('/sets/:id', (req, res) => {
    const set = mustGetSet(req.params.id);
    const body = req.body ?? {};
    db.prepare(
      `UPDATE sets SET owner = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`,
    ).run(
      'owner' in body ? optText(body.owner, 60) : set.owner,
      'notes' in body ? optText(body.notes, 4000) : set.notes,
      set.id,
    );
    res.json(getSummary(set.id));
  });

  r.delete('/sets/:id', (req, res) => {
    const set = mustGetSet(req.params.id);
    db.prepare('DELETE FROM sets WHERE id = ?').run(set.id);
    res.status(204).end();
  });

  // Everything found again: clear all missing counts of a set.
  r.post('/sets/:id/reset-missing', (req, res) => {
    const set = mustGetSet(req.params.id);
    db.prepare('UPDATE set_parts SET missing_qty = 0 WHERE set_id = ?').run(set.id);
    res.json(getSummary(set.id));
  });

  // Find inventory rows for an element ID or design number typed while counting.
  r.get('/sets/:id/find', async (req, res) => {
    const set = mustGetSet(req.params.id);
    const q = String(req.query.q ?? '').trim();
    if (!q) return res.json([]);
    let rows = db
      .prepare(
        `SELECT * FROM set_parts WHERE set_id = ? AND (element_id = ? OR part_num = ? COLLATE NOCASE)
         ORDER BY is_spare, color_name`,
      )
      .all(set.id, q, q);
    if (!rows.length && /^\d{5,8}$/.test(q) && catalog.hasKey()) {
      // Maybe a different element ID for the same piece: resolve it to design + colour.
      const el = await catalog.getElement(q).catch(() => null);
      if (el) {
        rows = db
          .prepare('SELECT * FROM set_parts WHERE set_id = ? AND part_num = ? AND color_id = ? ORDER BY is_spare')
          .all(set.id, el.part_num, el.color_id);
      }
    }
    res.json(rows);
  });

  r.patch('/set-parts/:id', (req, res) => {
    const id = intParam(req.params.id, 'part id');
    const part = db.prepare('SELECT * FROM set_parts WHERE id = ?').get(id);
    if (!part) throw new HttpError(404, 'Piece not found');
    const missing = intParam(req.body?.missing_qty, 'missing_qty');
    if (missing < 0 || missing > part.quantity) {
      throw new HttpError(400, `Missing count must be between 0 and ${part.quantity}`);
    }
    db.prepare('UPDATE set_parts SET missing_qty = ? WHERE id = ?').run(missing, id);
    db.prepare(`UPDATE sets SET updated_at = datetime('now') WHERE id = ?`).run(part.set_id);
    res.json(db.prepare('SELECT * FROM set_parts WHERE id = ?').get(id));
  });

  // Every missing piece across the collection: a shopping / search list.
  r.get('/missing', (req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, s.set_num, s.name AS set_name, s.image_url AS set_image_url, s.owner,
           COALESCE((SELECT SUM(o.quantity) FROM orphans o WHERE ${ORPHAN_MATCHES_PART}), 0) AS orphan_qty,
           (SELECT o.id FROM orphans o WHERE ${ORPHAN_MATCHES_PART} ORDER BY o.quantity DESC LIMIT 1) AS orphan_id
         FROM set_parts p JOIN sets s ON s.id = p.set_id
         WHERE p.missing_qty > 0
         ORDER BY s.name COLLATE NOCASE, s.id, p.is_spare, p.color_name, p.part_name`,
      )
      .all();
    res.json(rows);
  });

  r.get('/stats', (req, res) => {
    const sets = db.prepare(`${SET_SUMMARY_SQL} GROUP BY s.id`).all();
    const orphans = db.prepare('SELECT COUNT(*) AS kinds, COALESCE(SUM(quantity), 0) AS pieces FROM orphans').get();
    res.json({
      sets: sets.length,
      complete: sets.filter((s) => s.missing_count === 0).length,
      withMissing: sets.filter((s) => s.missing_count > 0).length,
      missingPieces: sets.reduce((n, s) => n + s.missing_count, 0),
      orphanHits: sets.reduce((n, s) => n + s.orphan_hits, 0),
      orphanKinds: orphans.kinds,
      orphanPieces: orphans.pieces,
    });
  });

  return r;
}

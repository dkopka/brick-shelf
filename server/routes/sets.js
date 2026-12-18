import { Router } from 'express';
import { ORPHAN_MATCHES_PART, getSetting, setSetting } from '../db.js';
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

/** part_same as a list: other design numbers of the same piece (other moulds). */
const withSame = (p) => ({ ...p, same_parts: p.same_parts ? p.same_parts.split(' ') : [] });

export const STAGES = ['todo', 'counting', 'done'];

/**
 * todo / counting: not counted yet or counting in progress.
 * complete / missing: counted ('done'), with or without missing pieces.
 */
function withStatus(row) {
  if (!row) return row;
  const status = row.stage !== 'done' ? row.stage : row.missing_count > 0 ? 'missing' : 'complete';
  return { ...row, status };
}

/** Timestamps follow the stage: started when counting begins, done when finished. */
const STAGE_SQL = `
  stage = @stage,
  started_at = CASE WHEN @stage = 'todo' THEN NULL ELSE COALESCE(started_at, datetime('now')) END,
  done_at    = CASE WHEN @stage = 'done' THEN COALESCE(done_at, datetime('now')) ELSE NULL END,
  updated_at = datetime('now')`;

export function setsRouter({ db, catalog, images, partLinks }) {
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

    // New sets go to the end of the "to count" queue.
    const insertSet = db.prepare(`
      INSERT INTO sets (set_num, name, year, theme, num_parts, image_url, rebrickable_url, owner, stage, board_pos)
      VALUES (@set_num, @name, @year, @theme, @num_parts, @image_url, @rebrickable_url, @owner, 'todo',
              (SELECT COALESCE(MAX(board_pos), 0) + 1 FROM sets WHERE stage = 'todo'))`);
    const insertPart = db.prepare(`
      INSERT INTO set_parts (set_id, part_num, part_name, color_id, color_name, color_rgb, element_id, quantity, is_spare, image_url)
      VALUES (@set_id, @part_num, @part_name, @color_id, @color_name, @color_rgb, @element_id, @quantity, @is_spare, @image_url)`);

    const id = db.transaction(() => {
      const { lastInsertRowid } = insertSet.run({ ...found.set, owner: optText(req.body?.owner, 60) });
      for (const p of found.parts) insertPart.run({ ...p, set_id: lastInsertRowid });
      return Number(lastInsertRowid);
    })();

    images?.prefetch([found.set.image_url, ...found.parts.map((p) => p.image_url)]);
    partLinks?.checkLater(found.parts.map((p) => p.part_num));
    res.status(201).json(getSummary(id));
  });

  r.get('/sets/:id', (req, res) => {
    const set = mustGetSet(req.params.id);
    const parts = db
      .prepare(
        `SELECT p.*,
           (SELECT group_concat(same_as, ' ') FROM part_same WHERE part_num = p.part_num) AS same_parts,
           COALESCE((SELECT SUM(o.quantity) FROM orphans o WHERE ${ORPHAN_MATCHES_PART}), 0) AS orphan_qty,
           (SELECT o.id FROM orphans o WHERE ${ORPHAN_MATCHES_PART} ORDER BY o.quantity DESC LIMIT 1) AS orphan_id
         FROM set_parts p
         WHERE p.set_id = ?
         ORDER BY p.is_spare, p.color_name COLLATE NOCASE, p.part_name COLLATE NOCASE`,
      )
      .all(set.id)
      .map(withSame);
    res.json({ ...set, parts });
  });

  r.patch('/sets/:id', (req, res) => {
    const set = mustGetSet(req.params.id);
    const body = req.body ?? {};
    if ('stage' in body && body.stage !== set.stage) {
      if (!STAGES.includes(body.stage)) throw new HttpError(400, `stage must be one of ${STAGES.join(', ')}`);
      // Moving to another column puts the set at the end of it.
      db.prepare(
        `UPDATE sets SET ${STAGE_SQL},
           board_pos = (SELECT COALESCE(MAX(board_pos), 0) + 1 FROM sets WHERE stage = @stage)
         WHERE id = @id`,
      ).run({ stage: body.stage, id: set.id });
    }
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
    // Marking a piece missing on a set that wasn't started means counting has begun.
    if (missing > 0) {
      db.prepare(
        `UPDATE sets SET ${STAGE_SQL},
           board_pos = (SELECT COALESCE(MAX(board_pos), 0) + 1 FROM sets WHERE stage = 'counting')
         WHERE id = @id AND stage = 'todo'`,
      ).run({ stage: 'counting', id: part.set_id });
    }
    res.json(db.prepare('SELECT * FROM set_parts WHERE id = ?').get(id));
  });

  // Every missing piece across the collection: a shopping / search list.
  r.get('/missing', (req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, s.set_num, s.name AS set_name, s.image_url AS set_image_url, s.owner,
           (SELECT group_concat(same_as, ' ') FROM part_same WHERE part_num = p.part_num) AS same_parts,
           COALESCE((SELECT SUM(o.quantity) FROM orphans o WHERE ${ORPHAN_MATCHES_PART}), 0) AS orphan_qty,
           (SELECT o.id FROM orphans o WHERE ${ORPHAN_MATCHES_PART} ORDER BY o.quantity DESC LIMIT 1) AS orphan_id
         FROM set_parts p JOIN sets s ON s.id = p.set_id
         WHERE p.missing_qty > 0
         ORDER BY s.name COLLATE NOCASE, s.id, p.is_spare, p.color_name, p.part_name`,
      )
      .all()
      .map(withSame);
    res.json(rows);
  });

  // Board: the full new order of one column (and moves the listed sets into it).
  r.put('/board/:stage', (req, res) => {
    const stage = req.params.stage;
    if (!STAGES.includes(stage)) throw new HttpError(400, `stage must be one of ${STAGES.join(', ')}`);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((id) => intParam(id, 'set id')) : null;
    if (!ids) throw new HttpError(400, 'ids must be a list of set ids');
    const move = db.prepare(`UPDATE sets SET ${STAGE_SQL} WHERE id = @id AND stage <> @stage`);
    const order = db.prepare('UPDATE sets SET board_pos = ? WHERE id = ?');
    db.transaction(() => {
      ids.forEach((id, i) => {
        move.run({ stage, id });
        order.run(i + 1, id);
      });
    })();
    res.json(db.prepare(`${SET_SUMMARY_SQL} WHERE s.stage = ? GROUP BY s.id ORDER BY s.board_pos`).all(stage).map(withStatus));
  });

  // The counting plan: how much to count per week.
  const readPlan = () => ({
    unit: getSetting(db, 'plan_unit') === 'pieces' ? 'pieces' : 'sets',
    amount: Number(getSetting(db, 'plan_amount')) || null,
  });
  r.get('/plan', (req, res) => res.json(readPlan()));
  r.put('/plan', (req, res) => {
    const unit = req.body?.unit === 'pieces' ? 'pieces' : 'sets';
    const amount = req.body?.amount == null || req.body.amount === '' ? null : intParam(req.body.amount, 'amount');
    if (amount !== null && (amount < 1 || amount > 1_000_000)) throw new HttpError(400, 'amount must be at least 1');
    setSetting(db, 'plan_unit', unit);
    setSetting(db, 'plan_amount', amount === null ? null : String(amount));
    res.json(readPlan());
  });

  r.get('/stats', (req, res) => {
    const sets = db.prepare(`${SET_SUMMARY_SQL} GROUP BY s.id`).all().map(withStatus);
    const orphans = db.prepare('SELECT COUNT(*) AS kinds, COALESCE(SUM(quantity), 0) AS pieces FROM orphans').get();
    const by = (status) => sets.filter((s) => s.status === status).length;
    res.json({
      sets: sets.length,
      todo: by('todo'),
      counting: by('counting'),
      complete: by('complete'),
      withMissing: by('missing'),
      missingPieces: sets.reduce((n, s) => n + s.missing_count, 0),
      orphanHits: sets.reduce((n, s) => n + s.orphan_hits, 0),
      orphanKinds: orphans.kinds,
      orphanPieces: orphans.pieces,
    });
  });

  return r;
}

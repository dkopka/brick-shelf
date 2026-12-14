import { Router } from 'express';
import { mayBeMixedUp, similarColourGroups } from '../colors.js';
import { ORPHAN_MATCHES_PART, orphanMatchesPart } from '../db.js';
import { HttpError, intParam, optText } from '../http.js';
import { legoElementImage } from '../rebrickable.js';

export function orphansRouter({ db }) {
  const r = Router();

  const needsStmt = db.prepare(
    `SELECT p.id AS set_part_id, p.missing_qty, p.quantity, p.is_spare, s.id AS set_id, s.set_num, s.name AS set_name
     FROM orphans o, set_parts p JOIN sets s ON s.id = p.set_id
     WHERE o.id = ? AND p.missing_qty > 0 AND ${ORPHAN_MATCHES_PART}
     ORDER BY s.name COLLATE NOCASE`,
  );
  const withNeeds = (o) => o && { ...o, needed_by: needsStmt.all(o.id) };
  const getOrphan = (id) => withNeeds(db.prepare('SELECT * FROM orphans WHERE id = ?').get(id));
  const mustGet = (id) => {
    const o = getOrphan(intParam(id, 'orphan id'));
    if (!o) throw new HttpError(404, 'Orphan piece not found');
    return o;
  };

  // Missing pieces of the same part in another colour that looks alike: the
  // orphan's colour (or the set's) may have been misread, so worth a look.
  const missingStmt = db.prepare(
    `SELECT p.id AS set_part_id, p.part_num, p.color_id, p.color_name, p.color_rgb, p.element_id, p.missing_qty,
            s.id AS set_id, s.set_num, s.name AS set_name
     FROM set_parts p JOIN sets s ON s.id = p.set_id
     WHERE p.missing_qty > 0 AND p.part_num IS NOT NULL
     ORDER BY s.name COLLATE NOCASE`,
  );
  function maybeFinder() {
    const byPart = groupBy(missingStmt.all(), (p) => p.part_num.toLowerCase());
    return (o) =>
      (o.part_num ? (byPart.get(o.part_num.toLowerCase()) ?? []) : [])
        .filter(
          (p) =>
            !orphanMatchesPart(o, p) &&
            p.color_id !== o.color_id &&
            (o.color_id == null || mayBeMixedUp(o.color_rgb, p.color_rgb)),
        )
        .map(({ part_num, element_id, ...p }) => p);
  }

  r.get('/orphans', (req, res) => {
    const rows = db.prepare('SELECT * FROM orphans ORDER BY created_at DESC, id DESC').all();
    const maybeFor = maybeFinder();
    const groups = groupOrphans(rows);
    res.json(rows.map((o) => ({ ...withNeeds(o), maybe_for: maybeFor(o), group: groups.get(o.id) })));
  });

  r.post('/orphans', (req, res) => {
    const b = req.body ?? {};
    const piece = {
      part_num: optText(b.part_num, 40),
      part_name: optText(b.part_name, 200),
      color_id: b.color_id === '' || b.color_id == null ? null : intParam(b.color_id, 'color_id'),
      color_name: optText(b.color_name, 60),
      color_rgb: optText(b.color_rgb, 6),
      element_id: optText(b.element_id, 20),
      quantity: b.quantity == null || b.quantity === '' ? 1 : intParam(b.quantity, 'quantity'),
      location: optText(b.location, 120),
      notes: optText(b.notes, 1000),
    };
    piece.image_url = optText(b.image_url, 500) || legoElementImage(piece.element_id);
    if (!piece.part_num && !piece.element_id) throw new HttpError(400, 'Give an element ID or a part number');
    if (piece.quantity < 1 || piece.quantity > 9999) throw new HttpError(400, 'Quantity must be between 1 and 9999');

    // Same piece in the same place already listed? Just add to its count.
    const same = db
      .prepare(
        `SELECT id FROM orphans
         WHERE location IS ?
           AND ((? IS NOT NULL AND element_id = ?)
             OR (? IS NOT NULL AND ? IS NOT NULL AND part_num = ? AND color_id = ?))
         LIMIT 1`,
      )
      .get(piece.location, piece.element_id, piece.element_id, piece.part_num, piece.color_id, piece.part_num, piece.color_id);

    let id;
    if (same) {
      db.prepare(`UPDATE orphans SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?`).run(
        piece.quantity,
        same.id,
      );
      id = same.id;
    } else {
      id = Number(
        db
          .prepare(
            `INSERT INTO orphans (part_num, part_name, color_id, color_name, color_rgb, element_id, quantity, image_url, location, notes)
             VALUES (@part_num, @part_name, @color_id, @color_name, @color_rgb, @element_id, @quantity, @image_url, @location, @notes)`,
          )
          .run(piece).lastInsertRowid,
      );
    }
    res.status(same ? 200 : 201).json({ ...getOrphan(id), merged: Boolean(same) });
  });

  r.patch('/orphans/:id', (req, res) => {
    const o = mustGet(req.params.id);
    const b = req.body ?? {};
    const quantity = 'quantity' in b ? intParam(b.quantity, 'quantity') : o.quantity;
    if (quantity < 0 || quantity > 9999) throw new HttpError(400, 'Quantity must be between 0 and 9999');
    if (quantity === 0) {
      db.prepare('DELETE FROM orphans WHERE id = ?').run(o.id);
      return res.json({ id: o.id, deleted: true });
    }
    db.prepare(
      `UPDATE orphans SET quantity = ?, location = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`,
    ).run(
      quantity,
      'location' in b ? optText(b.location, 120) : o.location,
      'notes' in b ? optText(b.notes, 1000) : o.notes,
      o.id,
    );
    res.json(getOrphan(o.id));
  });

  r.delete('/orphans/:id', (req, res) => {
    const o = mustGet(req.params.id);
    db.prepare('DELETE FROM orphans WHERE id = ?').run(o.id);
    res.status(204).end();
  });

  // Found it! Move orphan piece(s) back into a set that is missing them.
  // { otherColour: true }: the orphan's colour was misread, it's the set's piece after all
  // (allowed for the same part in a similar colour, or with no colour recorded).
  r.post('/orphans/:id/use', (req, res) => {
    const orphanId = intParam(req.params.id, 'orphan id');
    const setPartId = intParam(req.body?.setPartId, 'setPartId');
    const wanted = req.body?.quantity == null ? 1 : intParam(req.body.quantity, 'quantity');
    const otherColour = req.body?.otherColour === true;

    const result = db.transaction(() => {
      const o = db.prepare('SELECT * FROM orphans WHERE id = ?').get(orphanId);
      const p = db.prepare('SELECT * FROM set_parts WHERE id = ?').get(setPartId);
      if (!o) throw new HttpError(404, 'Orphan piece not found');
      if (!p) throw new HttpError(404, 'Set piece not found');
      const sameIfRecoloured =
        otherColour &&
        o.part_num?.toLowerCase() === p.part_num?.toLowerCase() &&
        (o.color_id == null || mayBeMixedUp(o.color_rgb, p.color_rgb));
      if (!orphanMatchesPart(o, p) && !sameIfRecoloured) throw new HttpError(400, 'That orphan is not the same piece');
      const n = Math.min(wanted, o.quantity, p.missing_qty);
      if (n <= 0) throw new HttpError(400, 'Nothing to move: the set is not missing this piece');
      db.prepare('UPDATE set_parts SET missing_qty = missing_qty - ? WHERE id = ?').run(n, p.id);
      db.prepare(`UPDATE sets SET updated_at = datetime('now') WHERE id = ?`).run(p.set_id);
      if (o.quantity - n === 0) db.prepare('DELETE FROM orphans WHERE id = ?').run(o.id);
      else db.prepare(`UPDATE orphans SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?`).run(n, o.id);
      return { moved: n, setId: p.set_id, orphanLeft: o.quantity - n };
    })();
    res.json(result);
  });

  return r;
}

/**
 * Orphan id -> group key. One group holds the same part in colours that are
 * easily taken for each other (and the same piece kept in different places),
 * so it can be shown as one tile. Pieces with no colour recorded get a group
 * of their own per part.
 */
export function groupOrphans(rows) {
  const out = new Map();
  const byPiece = groupBy(rows, (o) => (o.part_num ? `p:${o.part_num.toLowerCase()}` : `e:${o.element_id}`));
  for (const [piece, list] of byPiece) {
    const colourKey = (o) => (piece.startsWith('e:') ? 'all' : o.color_id == null ? 'none' : String(o.color_id));
    const colours = new Map();
    for (const o of list) if (!colours.has(colourKey(o))) colours.set(colourKey(o), o.color_rgb);
    const known = [...colours].filter(([key]) => key !== 'none' && key !== 'all');
    const sets = [
      ...similarColourGroups(known.map(([key, rgb]) => ({ key, rgb }))),
      ...[...colours.keys()].filter((key) => key === 'none' || key === 'all').map((key) => [key]),
    ];
    for (const keys of sets) {
      const members = list.filter((o) => keys.includes(colourKey(o)));
      const id = `${piece}|${Math.min(...members.map((o) => o.id))}`;
      for (const o of members) out.set(o.id, id);
    }
  }
  return out;
}

function groupBy(list, keyOf) {
  const m = new Map();
  for (const x of list) {
    const k = keyOf(x);
    if (m.has(k)) m.get(k).push(x);
    else m.set(k, [x]);
  }
  return m;
}

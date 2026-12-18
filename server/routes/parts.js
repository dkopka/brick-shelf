import { Router } from 'express';
import { HttpError } from '../http.js';

const PART_NUM = /^[A-Za-z0-9][\w.-]{0,39}$/;

/** Design numbers that are the same piece (other moulds): view, link by hand, unlink. */
export function partsRouter({ db, catalog, partLinks }) {
  const r = Router();

  const known = db.prepare(
    `SELECT part_num FROM set_parts WHERE part_num = ? COLLATE NOCASE
     UNION SELECT part_num FROM orphans WHERE part_num = ? COLLATE NOCASE LIMIT 1`,
  );
  const byElement = db.prepare(
    `SELECT part_num FROM orphans WHERE element_id = ? AND part_num IS NOT NULL
     UNION SELECT part_num FROM set_parts WHERE element_id = ? LIMIT 1`,
  );

  /** A design number, or the design number of an element ID (e.g. 6212994 -> 32606). */
  async function resolve(input) {
    const q = String(input ?? '').trim();
    if (!q) throw new HttpError(400, 'Type the other part number or element ID');
    const local = byElement.get(q, q);
    if (local) return local.part_num;
    if (/^\d{6,8}$/.test(q) && !known.get(q, q)) {
      const el = catalog.hasKey() ? await catalog.getElement(q).catch(() => null) : null;
      if (el) return el.part_num;
      throw new HttpError(400, `Couldn't find element ${q}. Type its part number instead (e.g. 32606).`);
    }
    if (!PART_NUM.test(q)) throw new HttpError(400, `${q} doesn't look like a part number`);
    return q;
  }

  const partParam = (v) => {
    const p = String(v ?? '').trim();
    if (!PART_NUM.test(p)) throw new HttpError(400, 'Give a part number');
    return p;
  };

  r.get('/parts/same', (req, res) => res.json(partLinks.status()));

  // Look up every part number in the sets and the orphan pile (in the background).
  r.post('/parts/same/check', (req, res) => {
    partLinks.checkAll();
    res.json(partLinks.status());
  });

  r.get('/parts/:part/same', (req, res) => {
    const part = partParam(req.params.part);
    res.json({ part_num: part, same_as: partLinks.sameAs(part) });
  });

  // { other: "6212994" or "32606" }: the same piece under another number.
  r.post('/parts/:part/same', async (req, res) => {
    const part = partParam(req.params.part);
    const other = await resolve(req.body?.other);
    if (other.toLowerCase() === part.toLowerCase()) throw new HttpError(400, `That is ${part} itself`);
    partLinks.link(part, other);
    res.json({ part_num: part, other, same_as: partLinks.sameAs(part) });
  });

  r.delete('/parts/:part/same/:other', (req, res) => {
    const part = partParam(req.params.part);
    const other = partParam(req.params.other);
    if (!partLinks.unlink(part, other)) {
      const via = partLinks.sameAs(part).filter((p) => p.toLowerCase() !== other.toLowerCase());
      throw new HttpError(
        400,
        `${part} and ${other} are only linked through ${via.join(', ') || 'another part'}. Undo that link instead.`,
      );
    }
    res.json({ part_num: part, same_as: partLinks.sameAs(part) });
  });

  return r;
}

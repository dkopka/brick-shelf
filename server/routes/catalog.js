import { Router } from 'express';
import { getSetting, setSetting } from '../db.js';
import { HttpError } from '../http.js';
import { legoElementImage } from '../rebrickable.js';

export const API_KEY_SETTING = 'rebrickable_api_key';

export function catalogRouter({ db, catalog, images, envApiKey, partLinks }) {
  const r = Router();

  // Identify a piece from an element ID or a design number.
  // Pieces already in our sets are found locally (works without an API key);
  // the Rebrickable catalogue is asked as well when a key is configured.
  r.get('/catalog/lookup', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (!q) throw new HttpError(400, 'Type an element ID or a part number');

    const local = db
      .prepare(
        `SELECT element_id, part_num, part_name, color_id, color_name, color_rgb, image_url
         FROM set_parts WHERE element_id = ? OR part_num = ? COLLATE NOCASE
         GROUP BY part_num, color_id, element_id ORDER BY color_name`,
      )
      .all(q, q)
      .map((c) => ({ ...c, source: 'collection' }));

    let remote = [];
    let warning = null;
    if (catalog.hasKey()) {
      try {
        const looksLikeElement = /^\d{6,8}$/.test(q);
        const tryElement = async () => {
          const el = await catalog.getElement(q);
          return el ? [el] : [];
        };
        const tryPart = async () => (await catalog.getPartWithColors(q))?.variants ?? [];
        remote = looksLikeElement ? await tryElement() : await tryPart();
        if (!remote.length) remote = looksLikeElement ? await tryPart() : await tryElement();
        remote = remote.map((c) => ({ ...c, source: 'rebrickable' }));
      } catch (err) {
        warning = err.message;
      }
    } else {
      warning = 'No Rebrickable API key: only pieces from your own sets can be looked up.';
    }

    const seen = new Set();
    const candidates = [];
    for (const c of [...local, ...remote]) {
      const key = `${c.part_num}|${c.color_id}|${c.element_id ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(c);
    }
    // Which sets are missing each candidate, and how many are already in the orphan pile.
    const neededStmt = db.prepare(
      `SELECT p.id AS set_part_id, p.missing_qty, p.quantity, p.is_spare, s.id AS set_id, s.set_num, s.name AS set_name
       FROM set_parts p JOIN sets s ON s.id = p.set_id
       WHERE p.missing_qty > 0
         AND ((@element_id IS NOT NULL AND p.element_id = @element_id)
           OR (p.color_id IS @color_id AND (p.part_num = @part_num
             OR EXISTS (SELECT 1 FROM part_same x WHERE x.part_num = p.part_num AND x.same_as = @part_num))))
       ORDER BY s.name COLLATE NOCASE`,
    );
    const orphanStmt = db.prepare(
      `SELECT COALESCE(SUM(quantity), 0) AS n FROM orphans
       WHERE (@element_id IS NOT NULL AND element_id = @element_id)
          OR (color_id IS @color_id AND (part_num = @part_num
            OR EXISTS (SELECT 1 FROM part_same x WHERE x.part_num = orphans.part_num AND x.same_as = @part_num)))`,
    );
    partLinks?.checkLater([...new Set(candidates.map((c) => c.part_num))]);
    for (const c of candidates) {
      c.same_parts = partLinks?.sameAs(c.part_num) ?? [];
      const key = { element_id: c.element_id ?? null, part_num: c.part_num, color_id: c.color_id ?? null };
      c.needed_by = neededStmt.all(key);
      c.orphan_qty = orphanStmt.get(key).n;
    }

    // Unknown everywhere but looks like an element ID: offer LEGO's own picture.
    const fallback =
      !candidates.length && /^\d{6,8}$/.test(q) ? { element_id: q, image_url: legoElementImage(q) } : null;
    res.json({ query: q, candidates, fallback, warning });
  });

  r.get('/img', async (req, res) => {
    try {
      const file = await images.get(String(req.query.u ?? ''));
      res.sendFile(file, { maxAge: '30d', immutable: true });
    } catch (err) {
      res.status(err.status || 404).end();
    }
  });

  const keyInfo = () => {
    const stored = getSetting(db, API_KEY_SETTING);
    const key = envApiKey || stored;
    return {
      hasApiKey: Boolean(key),
      source: envApiKey ? 'env' : stored ? 'settings' : null,
      maskedKey: key ? `${key.slice(0, 4)}…${key.slice(-4)}` : null,
    };
  };

  r.get('/settings', (req, res) => res.json(keyInfo()));

  r.put('/settings', (req, res) => {
    const key = String(req.body?.apiKey ?? '').trim();
    if (key && !/^[A-Za-z0-9]{16,64}$/.test(key)) throw new HttpError(400, 'That does not look like a Rebrickable API key');
    setSetting(db, API_KEY_SETTING, key || null);
    if (key) partLinks?.checkAll();
    res.json(keyInfo());
  });

  r.post('/settings/test', async (req, res) => {
    await catalog.testKey();
    res.json({ ok: true });
  });

  return r;
}

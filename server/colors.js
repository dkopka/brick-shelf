// How alike two LEGO colours look, to point out pieces that may have been
// given the wrong colour (by the photo recognition, or by eye).

/** "C91A09" -> CIE L*a*b* (D65). */
export function hexToLab(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const lin = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIEDE2000 colour difference: about 1 is barely visible, 2–10 similar, 50+ different. */
export function deltaE2000([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (b, a) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lpm = (L1 + L2) / 2;
  const Cpm = (C1p + C2p) / 2;
  let hpm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hpm += h1p + h2p < 360 ? 360 : -360;
    hpm /= 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hpm - 30) * rad) +
    0.24 * Math.cos(2 * hpm * rad) +
    0.32 * Math.cos((3 * hpm + 6) * rad) -
    0.2 * Math.cos((4 * hpm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hpm - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lpm - 50) ** 2) / Math.sqrt(20 + (Lpm - 50) ** 2);
  const SC = 1 + 0.045 * Cpm;
  const SH = 1 + 0.015 * Cpm * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;
  return Math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
}

/** How different two colours look (CIEDE2000), or null if either isn't known. */
export function colourDistance(hexA, hexB) {
  const a = hexToLab(hexA);
  const b = hexToLab(hexB);
  return a && b ? deltaE2000(a, b) : null;
}

// Up to this difference two colours count as "may have been mixed up".
// Dark colours are the hardest to tell apart in a photo (black and dark
// bluish grey are 32 apart), so the limit is higher when one of them is dark.
export const SIMILAR = 25;
export const SIMILAR_DARK = 33;

/** True if a piece of colour `a` could easily be taken for colour `b`. */
export function mayBeMixedUp(hexA, hexB) {
  const a = hexToLab(hexA);
  const b = hexToLab(hexB);
  if (!a || !b) return false;
  return deltaE2000(a, b) <= (Math.min(a[0], b[0]) < 40 ? SIMILAR_DARK : SIMILAR);
}

/**
 * Orphans of the same part in a colour that looks like the set's (or with no
 * colour recorded): worth a look when a piece is missing. Closest first.
 */
export function similarOrphanFinder(db) {
  const stmt = db.prepare(
    `SELECT id, color_id, color_name, color_rgb, quantity, location, element_id FROM orphans
     WHERE part_num = ? COLLATE NOCASE AND color_id IS NOT ?`,
  );
  return (part) => {
    if (!part.part_num) return [];
    return stmt
      .all(part.part_num, part.color_id ?? null)
      .filter((o) => !(o.element_id && o.element_id === part.element_id))
      .map((o) => ({ ...o, distance: o.color_id == null ? null : colourDistance(part.color_rgb, o.color_rgb) }))
      .filter((o) => o.color_id == null || (o.distance !== null && mayBeMixedUp(part.color_rgb, o.color_rgb)))
      .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))
      .slice(0, 4)
      .map(({ element_id, ...o }) => ({ ...o, distance: o.distance == null ? null : Math.round(o.distance * 10) / 10 }));
  };
}

/**
 * Split colours into groups that could all be mistaken for each other
 * (every pair in a group may be mixed up). Closest colours are joined first,
 * so a chain like white → light grey → dark grey → black does not end up as
 * one group. `colours` are {key, rgb}; returns arrays of keys.
 */
export function similarColourGroups(colours) {
  const lab = new Map(colours.map((c) => [c.key, hexToLab(c.rgb)]));
  const dist = (a, b) => {
    const la = lab.get(a);
    const lb = lab.get(b);
    if (!la || !lb) return Infinity;
    const d = deltaE2000(la, lb);
    return d <= (Math.min(la[0], lb[0]) < 40 ? SIMILAR_DARK : SIMILAR) ? d : Infinity;
  };
  const groups = colours.map((c) => [c.key]);
  for (;;) {
    let best = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        let worst = 0;
        for (const a of groups[i]) for (const b of groups[j]) worst = Math.max(worst, dist(a, b));
        if (worst < Infinity && (!best || worst < best.worst)) best = { i, j, worst };
      }
    }
    if (!best) return groups;
    groups[best.i].push(...groups[best.j]);
    groups.splice(best.j, 1);
  }
}

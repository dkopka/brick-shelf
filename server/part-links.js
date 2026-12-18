// Design numbers that are one and the same piece. LEGO sometimes replaces a
// mould: 6452531 (design 4367) replaced 6212994 (design 32606), and they look
// almost identical, so a set may list one while the orphan pile has the other.
// Rebrickable lists such moulds for each part; links can also be made by hand.

const BATCH = 100; // part numbers per Rebrickable request

export function createPartLinks({ db, catalog }) {
  const st = {
    links: db.prepare(`SELECT part_a, part_b FROM part_links WHERE source != 'ignored'`),
    get: db.prepare('SELECT source FROM part_links WHERE part_a = ? AND part_b = ?'),
    put: db.prepare(
      `INSERT INTO part_links (part_a, part_b, source) VALUES (?, ?, ?)
       ON CONFLICT (part_a, part_b) DO UPDATE SET source = excluded.source`,
    ),
    clearSame: db.prepare('DELETE FROM part_same'),
    addSame: db.prepare('INSERT OR IGNORE INTO part_same (part_num, same_as) VALUES (?, ?)'),
    sameAs: db.prepare('SELECT same_as FROM part_same WHERE part_num = ? ORDER BY same_as'),
    checked: db.prepare('SELECT 1 FROM part_checked WHERE part_num = ?'),
    markChecked: db.prepare(
      `INSERT INTO part_checked (part_num) VALUES (?) ON CONFLICT (part_num) DO UPDATE SET checked_at = datetime('now')`,
    ),
    allParts: db.prepare(
      `SELECT part_num FROM set_parts WHERE part_num IS NOT NULL
       UNION SELECT part_num FROM orphans WHERE part_num IS NOT NULL`,
    ),
    counts: db.prepare(
      `SELECT (SELECT COUNT(*) FROM part_checked) AS checked,
              (SELECT COUNT(*) FROM part_links WHERE source = 'rebrickable') AS found,
              (SELECT COUNT(*) FROM part_links WHERE source = 'user') AS by_hand`,
    ),
  };

  const pair = (a, b) => [a, b].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()));

  /** Rebuild part_same: every part linked to another, directly or through others. */
  function rebuild() {
    const parent = new Map();
    const name = new Map();
    const find = (x) => {
      while (parent.get(x) !== x) {
        parent.set(x, parent.get(parent.get(x)));
        x = parent.get(x);
      }
      return x;
    };
    const add = (p) => {
      const k = p.toLowerCase();
      if (!parent.has(k)) {
        parent.set(k, k);
        name.set(k, p);
      }
      return k;
    };
    for (const { part_a, part_b } of st.links.all()) {
      const a = find(add(part_a));
      const b = find(add(part_b));
      if (a !== b) parent.set(a, b);
    }
    const groups = new Map();
    for (const k of parent.keys()) {
      const root = find(k);
      groups.set(root, [...(groups.get(root) ?? []), name.get(k)]);
    }
    db.transaction(() => {
      st.clearSame.run();
      for (const members of groups.values()) {
        for (const a of members) for (const b of members) if (a !== b) st.addSame.run(a, b);
      }
    })();
  }

  /** Store a link; a link made or undone by hand is never overruled by Rebrickable. */
  function put(a, b, source) {
    if (!a || !b || a.toLowerCase() === b.toLowerCase()) return false;
    const [x, y] = pair(a, b);
    const prev = st.get.get(x, y)?.source;
    if (source === 'rebrickable' && prev) return false;
    if (prev === source) return false;
    st.put.run(x, y, source);
    return true;
  }

  // ---- looking up moulds at Rebrickable, in the background ----
  const queue = new Set();
  let running = null;
  let lastError = null;

  function checkLater(partNums) {
    if (!catalog.hasKey()) return;
    for (const p of partNums) if (p && !st.checked.get(p)) queue.add(p);
    if (queue.size && !running) {
      running = work().finally(() => {
        running = null;
      });
    }
  }

  async function work() {
    lastError = null;
    while (queue.size) {
      const batch = [...queue].slice(0, BATCH);
      let parts;
      try {
        parts = await catalog.getMoulds(batch);
      } catch (err) {
        // Try again later (next start, or when these parts come up again).
        lastError = err.message;
        queue.clear();
        return;
      }
      let changed = false;
      db.transaction(() => {
        for (const p of parts) for (const m of p.molds) changed = put(p.part_num, m, 'rebrickable') || changed;
        for (const p of batch) st.markChecked.run(p);
      })();
      for (const p of batch) queue.delete(p);
      if (changed) rebuild();
    }
  }

  return {
    rebuild,
    sameAs: (partNum) => (partNum ? st.sameAs.all(partNum).map((r) => r.same_as) : []),
    link(a, b) {
      if (put(a, b, 'user')) rebuild();
    },
    /** Undo a direct link. Returns false if the two are only linked through another part. */
    unlink(a, b) {
      const [x, y] = pair(a, b);
      const prev = st.get.get(x, y)?.source;
      if (!prev || prev === 'ignored') return false;
      st.put.run(x, y, 'ignored');
      rebuild();
      return true;
    },
    checkLater,
    checkAll: () => checkLater(st.allParts.all().map((r) => r.part_num)),
    idle: () => running ?? Promise.resolve(),
    status: () => ({ ...st.counts.get(), waiting: queue.size, running: Boolean(running), error: lastError }),
  };
}

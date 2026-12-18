-- Brick Shelf database schema (SQLite).
-- Applied on every start; every statement is idempotent.

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- One row per physical set we own (the same set number may be owned twice).
CREATE TABLE IF NOT EXISTS sets (
  id              INTEGER PRIMARY KEY,
  set_num         TEXT    NOT NULL,          -- Rebrickable number, e.g. "42652-1"
  name            TEXT    NOT NULL,
  year            INTEGER,
  theme           TEXT,
  num_parts       INTEGER,
  image_url       TEXT,
  rebrickable_url TEXT,
  owner           TEXT,                      -- free text, e.g. "Dad", "Emma", "Shared"
  notes           TEXT,
  -- Counting workflow: 'todo' (not counted yet) -> 'counting' -> 'done'.
  stage           TEXT    NOT NULL DEFAULT 'todo' CHECK (stage IN ('todo', 'counting', 'done')),
  board_pos       REAL    NOT NULL DEFAULT 0,  -- order within its board column (the plan)
  started_at      TEXT,                        -- when counting started
  done_at         TEXT,                        -- when counting was finished
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sets_set_num ON sets(set_num);
CREATE INDEX IF NOT EXISTS idx_sets_stage   ON sets(stage, board_pos);

-- The inventory of a set, copied from the catalog when the set is added.
-- missing_qty is what we found missing while counting.
CREATE TABLE IF NOT EXISTS set_parts (
  id          INTEGER PRIMARY KEY,
  set_id      INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
  part_num    TEXT    NOT NULL,              -- design number, e.g. "3001"
  part_name   TEXT,
  color_id    INTEGER,
  color_name  TEXT,
  color_rgb   TEXT,
  element_id  TEXT,                          -- LEGO element ID (printed in instructions), e.g. "6312452"
  quantity    INTEGER NOT NULL CHECK (quantity > 0),
  is_spare    INTEGER NOT NULL DEFAULT 0,
  image_url   TEXT,
  missing_qty INTEGER NOT NULL DEFAULT 0 CHECK (missing_qty >= 0 AND missing_qty <= quantity)
);
CREATE INDEX IF NOT EXISTS idx_set_parts_set        ON set_parts(set_id);
CREATE INDEX IF NOT EXISTS idx_set_parts_element    ON set_parts(element_id);
CREATE INDEX IF NOT EXISTS idx_set_parts_part_color ON set_parts(part_num, color_id);

-- Loose pieces that we could not place in any set.
CREATE TABLE IF NOT EXISTS orphans (
  id          INTEGER PRIMARY KEY,
  part_num    TEXT,
  part_name   TEXT,
  color_id    INTEGER,
  color_name  TEXT,
  color_rgb   TEXT,
  element_id  TEXT,
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  image_url   TEXT,
  location    TEXT,                          -- e.g. "Blue box under the bed"
  notes       TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  CHECK (part_num IS NOT NULL OR element_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_orphans_element    ON orphans(element_id);
CREATE INDEX IF NOT EXISTS idx_orphans_part_color ON orphans(part_num, color_id);

-- Design numbers that are the same piece, e.g. a newer mould that replaced an
-- older one (6452531 / design 4367 replaced 6212994 / design 32606). Found in
-- Rebrickable's "molds" list, or linked by hand. 'ignored': said not to be.
CREATE TABLE IF NOT EXISTS part_links (
  part_a  TEXT NOT NULL COLLATE NOCASE,
  part_b  TEXT NOT NULL COLLATE NOCASE,
  source  TEXT NOT NULL CHECK (source IN ('rebrickable', 'user', 'ignored')),
  PRIMARY KEY (part_a, part_b)
) WITHOUT ROWID;

-- Every pair that counts as the same piece, both ways, links followed through
-- (rebuilt from part_links). Used when matching orphans to missing pieces.
CREATE TABLE IF NOT EXISTS part_same (
  part_num TEXT NOT NULL COLLATE NOCASE,
  same_as  TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (part_num, same_as)
) WITHOUT ROWID;

-- Design numbers already looked up at Rebrickable for other moulds.
CREATE TABLE IF NOT EXISTS part_checked (
  part_num   TEXT PRIMARY KEY COLLATE NOCASE,
  checked_at TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS admin_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  revision INTEGER NOT NULL
);
INSERT OR IGNORE INTO admin_state(singleton, revision) VALUES (1, 0);
CREATE TABLE IF NOT EXISTS admin_product_override (
  product_id TEXT PRIMARY KEY NOT NULL,
  fields TEXT NOT NULL CHECK (json_valid(fields) AND json_type(fields) = 'object')
);
CREATE TABLE IF NOT EXISTS admin_category_hidden (
  category TEXT PRIMARY KEY NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_operation (
  id INTEGER PRIMARY KEY,
  happened_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  changes TEXT NOT NULL CHECK (json_valid(changes) AND json_type(changes) = 'array')
);

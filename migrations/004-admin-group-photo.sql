CREATE TABLE IF NOT EXISTS admin_photo_blob (
  digest TEXT PRIMARY KEY NOT NULL CHECK (length(digest) = 64),
  contents BLOB NOT NULL CHECK (typeof(contents) = 'blob' AND length(contents) BETWEEN 1 AND 2097152)
);
CREATE TABLE IF NOT EXISTS admin_photo_group (
  id TEXT PRIMARY KEY NOT NULL,
  digest TEXT REFERENCES admin_photo_blob(digest)
);
CREATE TABLE IF NOT EXISTS admin_photo_group_member (
  group_id TEXT NOT NULL REFERENCES admin_photo_group(id),
  product_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY (group_id, product_id)
);
CREATE TABLE IF NOT EXISTS admin_photo_migration (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  report TEXT NOT NULL CHECK (json_valid(report))
);

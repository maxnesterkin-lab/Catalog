CREATE TABLE IF NOT EXISTS admin_product_photo (
  product_id TEXT PRIMARY KEY NOT NULL,
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  contents BLOB NOT NULL CHECK (typeof(contents) = 'blob' AND length(contents) BETWEEN 1 AND 2097152)
);

CREATE TABLE IF NOT EXISTS catalog_meta (singleton INTEGER PRIMARY KEY CHECK(singleton=1), payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS catalog_store (ord INTEGER PRIMARY KEY CHECK(ord>=0), payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_category (ord INTEGER PRIMARY KEY CHECK(ord>=0), payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_group (category_ord INTEGER NOT NULL REFERENCES catalog_category(ord) ON DELETE CASCADE, ord INTEGER NOT NULL CHECK(ord>=0), payload TEXT NOT NULL, PRIMARY KEY(category_ord,ord));
CREATE TABLE IF NOT EXISTS catalog_product (id TEXT PRIMARY KEY NOT NULL, category_ord INTEGER NOT NULL, group_ord INTEGER NOT NULL, ord INTEGER NOT NULL CHECK(ord>=0), payload TEXT NOT NULL, FOREIGN KEY(category_ord,group_ord) REFERENCES catalog_group(category_ord,ord) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS catalog_stock (product_id TEXT NOT NULL REFERENCES catalog_product(id) ON DELETE CASCADE, store_ord INTEGER NOT NULL REFERENCES catalog_store(ord) ON DELETE CASCADE, status TEXT NOT NULL CHECK(status IN ('available','zero','negative')), negative REAL, CHECK ((status='negative' AND negative IS NOT NULL AND negative<0) OR (status<>'negative' AND negative IS NULL)), PRIMARY KEY(product_id,store_ord));
CREATE INDEX IF NOT EXISTS catalog_product_order ON catalog_product(category_ord,group_ord,ord);
CREATE TABLE IF NOT EXISTS catalog_sync_log (id INTEGER PRIMARY KEY, mode TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ended_at TEXT, outcome TEXT NOT NULL, detail TEXT);

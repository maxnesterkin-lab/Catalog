CREATE TABLE IF NOT EXISTS admin_login_lockout (
  scope TEXT PRIMARY KEY NOT NULL,
  block_count INTEGER NOT NULL CHECK (block_count > 0)
);

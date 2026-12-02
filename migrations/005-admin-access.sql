CREATE TABLE IF NOT EXISTS admin_role (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_permission (
  id TEXT PRIMARY KEY NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_role_permission (
  role_id TEXT NOT NULL REFERENCES admin_role(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES admin_permission(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS admin_user (
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES admin_role(id),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS admin_user_role ON admin_user(role_id, enabled);

CREATE TABLE IF NOT EXISTS admin_session (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES admin_user(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_session_expiry ON admin_session(expires_at);
CREATE INDEX IF NOT EXISTS admin_session_user ON admin_session(user_id);

CREATE TABLE IF NOT EXISTS admin_login_limit (
  scope TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_operation_actor (
  operation_id INTEGER PRIMARY KEY REFERENCES admin_operation(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES admin_user(id),
  display_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_preference (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value))
);

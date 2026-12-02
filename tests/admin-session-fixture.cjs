'use strict';

const { randomBytes, createHash } = require('node:crypto');
const { migrateAdmin } = require('../src/admin-overrides.cjs');
const { migrateAccess } = require('../src/admin-access.cjs');
const { createAuth } = require('../src/admin-auth.cjs');

// Seed an authenticated request without adding an operation to history-based test cases.
function testSession(db) {
  migrateAdmin(db);
  migrateAccess(db);
  db.exec("INSERT OR IGNORE INTO admin_user(login,display_name,password_hash,role_id,created_at) VALUES ('fixture','Fixture','disabled','administrator',CURRENT_TIMESTAMP)");
  const token = randomBytes(32).toString('base64url');
  db.prepare("INSERT INTO admin_session SELECT ?,id,? FROM admin_user WHERE login='fixture'")
    .run(createHash('sha256').update(token).digest('hex'), Date.now() + 3600000);
  return { auth: createAuth(db), cookie: 'sever_admin_session=' + token };
}
module.exports = { testSession };

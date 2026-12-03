'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { transaction } = require('./db.cjs');

const permission = Object.freeze({
  productsRead: 'products.read',
  productsEdit: 'products.edit',
  photosManage: 'photos.manage',
  stopListManage: 'stop-list.manage',
  historyRead: 'history.read',
  syncRead: 'sync.read',
  syncRun: 'sync.run',
  scheduleManage: 'schedule.manage',
  accountsManage: 'accounts.manage',
  systemManage: 'system.manage',
});

const catalogRead = 'catalog.read';

const builtInRoles = [
  ['administrator', 'Администратор', Object.values(permission)],
  ['operator', 'Оператор', [
    permission.productsRead, permission.productsEdit, permission.photosManage,
    permission.stopListManage, permission.historyRead, permission.syncRead,
  ]],
];

function syncBuiltInRoles(db, preparingRecovery = false) {
  const managers = db.prepare(`SELECT 1 FROM admin_user u JOIN admin_role_permission rp ON u.role_id=rp.role_id
    WHERE u.enabled=1 AND rp.permission_id=? LIMIT 1`);
  const hadManager = managers.get(permission.accountsManage);
  const addRole = db.prepare('INSERT OR IGNORE INTO admin_role(id, name) VALUES (?, ?)');
  const grant = db.prepare('INSERT INTO admin_role_permission(role_id, permission_id) VALUES (?, ?)');
  for (const [id, name, permissions] of builtInRoles) {
    const inserted = addRole.run(id, name).changes;
    if (preparingRecovery && !inserted) continue;
    db.prepare('DELETE FROM admin_role_permission WHERE role_id=?').run(id);
    for (const allowed of permissions) grant.run(id, allowed);
  }
  if (hadManager && !managers.get(permission.accountsManage))
    throw Error('Для обновления прав восстановите администратора через admin:recover.');
}

function migrateAccess(db, { preparingRecovery = false } = {}) {
  transaction(db, () => {
    for (const migration of ['005-admin-access.sql', '006-admin-login-lockout.sql']) {
      db.exec(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'));
    }
    if (!db.prepare('PRAGMA table_info(admin_user)').all().some(column => column.name === 'login_generation')) {
      db.exec('ALTER TABLE admin_user ADD COLUMN login_generation INTEGER NOT NULL DEFAULT 0');
    }
    if (!db.prepare("PRAGMA table_info(admin_login_lockout)").all().some(column => column.name === 'updated_at')) {
      db.exec('ALTER TABLE admin_login_lockout ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0');
      db.prepare('UPDATE admin_login_lockout SET updated_at=?').run(Date.now());
    }
    db.prepare("DELETE FROM admin_login_limit WHERE scope='all'").run();
    const addPermission = db.prepare('INSERT OR IGNORE INTO admin_permission(id) VALUES (?)');
    for (const id of [...Object.values(permission), catalogRead]) addPermission.run(id);
    syncBuiltInRoles(db, preparingRecovery);
  });
}

function rolePermissions(db, roleId) {
  return db.prepare('SELECT permission_id FROM admin_role_permission WHERE role_id=? ORDER BY permission_id')
    .all(roleId).map(row => row.permission_id);
}

module.exports = { permission, catalogRead, migrateAccess, rolePermissions, syncBuiltInRoles };

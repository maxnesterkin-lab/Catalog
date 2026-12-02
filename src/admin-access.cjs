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

const builtInRoles = [
  ['administrator', 'Администратор', Object.values(permission)],
  ['operator', 'Оператор', [
    permission.productsRead, permission.productsEdit, permission.photosManage,
    permission.stopListManage, permission.historyRead, permission.syncRead,
  ]],
];

function migrateAccess(db) {
  transaction(db, () => {
    for (const migration of ['005-admin-access.sql', '006-admin-login-lockout.sql']) {
      db.exec(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'));
    }
    const addPermission = db.prepare('INSERT OR IGNORE INTO admin_permission(id) VALUES (?)');
    for (const id of Object.values(permission)) addPermission.run(id);
    const addRole = db.prepare('INSERT OR IGNORE INTO admin_role(id, name) VALUES (?, ?)');
    const grant = db.prepare('INSERT INTO admin_role_permission(role_id, permission_id) VALUES (?, ?)');
    for (const [id, name, permissions] of builtInRoles) {
      if (!addRole.run(id, name).changes) continue;
      for (const allowed of permissions) grant.run(id, allowed);
    }
  });
}

function rolePermissions(db, roleId) {
  return db.prepare('SELECT permission_id FROM admin_role_permission WHERE role_id=? ORDER BY permission_id')
    .all(roleId).map(row => row.permission_id);
}

module.exports = { permission, migrateAccess, rolePermissions };

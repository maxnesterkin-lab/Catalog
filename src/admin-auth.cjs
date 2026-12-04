'use strict';

const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { sessionTransport, isProxySession } = require('./request-security.cjs');
const { transaction } = require('./db.cjs');
const { AdminWriteError, recordOperation } = require('./admin-overrides.cjs');
const { permission, catalogRead, rolePermissions, syncBuiltInRoles } = require('./admin-access.cjs');

const derive = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const unknownHash = 'scrypt-v1:' + '0'.repeat(32) + ':' + '0'.repeat(128);
const adminCookie = 'sever_admin_session';
const catalogCookie = 'sever_catalog_session';
const catalogSignedOut = 'sever_catalog_signed_out';
const canReadCatalog = grants => grants.includes(catalogRead) || grants.includes(permission.productsRead);
const canOpenAdmin = grants => Object.values(permission).some(grant => grants.includes(grant));
const hour = 3600000;
const minute = 60000;
const windowMs = 15 * minute;
const lockoutMinutes = [2, 5, 15, 30];
const minimumPasswordLength = 8;
const loginLimit = 5;
const historyLifetime = 24 * hour;
const providers = new WeakMap();
const loginScope = login => 'login:' + login;

class AttemptLimitError extends AdminWriteError {
  constructor(serverTime, retryAt) {
    super(429, 'Слишком много попыток. Дождитесь окончания блокировки.');
    this.serverTime = serverTime;
    this.retryAt = retryAt;
  }
}

function fail(status, message) {
  throw new AdminWriteError(status, message);
}

function requireObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'Некорректные данные запроса.');
  return input;
}

function normalizeLogin(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function checkPasswordInput(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && Buffer.byteLength(value) <= 512;
}

async function hashPassword(password) {
  if (!checkPasswordInput(password) || [...password].length < minimumPasswordLength) {
    fail(400, 'Пароль должен содержать не менее ' + minimumPasswordLength + ' символов и занимать до 512 байт.');
  }
  const salt = randomBytes(16);
  const digest = await derive(password, salt, 64, scryptOptions);
  return 'scrypt-v1:' + salt.toString('hex') + ':' + digest.toString('hex');
}

async function verifyPassword(password, hash) {
  if (!checkPasswordInput(password)) return false;
  const stored = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(hash ?? '');
  const [, salt, digest] = stored ?? unknownHash.split(':');
  const actual = await derive(password, Buffer.from(salt, 'hex'), 64, scryptOptions);
  return timingSafeEqual(actual, Buffer.from(digest, 'hex')) && Boolean(stored);
}

function cookieToken(header = '', name = adminCookie) {
  const matches = header.split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
  const value = matches.length === 1 ? matches[0].slice(name.length + 1) : '';
  return /^[\w-]{43}$/.test(value) ? value : null;
}

function cookie(value, secure, age, name = adminCookie) {
  return name + '=' + value + '; Path=/; HttpOnly; SameSite=Strict' +
    (secure ? '; Secure' : '') + (age === undefined ? '' : '; Max-Age=' + age);
}

function sessionName(catalog, proxied) {
  return (proxied ? '__Host-' : '') + (catalog ? catalogCookie : adminCookie);
}

function tokenHash(token, catalog = false, proxied = false) {
  const digest = createHash('sha256').update(token).digest('hex');
  return (proxied ? 'https:' : '') + (catalog ? 'catalog:' : '') + digest;
}

const fields = 'u.id,u.login,u.display_name,u.enabled,u.role_id,u.created_at,u.last_login_at,r.name AS role_name';
const joinedUsers = ' FROM admin_user u JOIN admin_role r ON r.id=u.role_id ';
function expose(row) {
  return {
    id: row.id, login: row.login, displayName: row.display_name, enabled: Boolean(row.enabled),
    role: { id: row.role_id, name: row.role_name }, createdAt: row.created_at, lastLoginAt: row.last_login_at,
  };
}

function validateDisplayName(value) {
  const displayName = typeof value === 'string' ? value.trim() : '';
  if (!displayName || displayName.length > 100 || /[\x00-\x1f\x7f]/.test(displayName)) fail(400, 'Введите отображаемое имя до 100 символов.');
  return displayName;
}

function accountFields(db, input) {
  const login = normalizeLogin(input.login);
  const displayName = validateDisplayName(input.displayName);
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(login)) fail(400, 'Логин должен содержать 3–64 латинских буквы, цифры, точки, дефисы или подчёркивания.');
  if (typeof input.roleId !== 'string' || !db.prepare('SELECT 1 FROM admin_role WHERE id=?').get(input.roleId)) fail(400, 'Выберите существующую роль.');
  return { login, displayName, roleId: input.roleId };
}

function addAccount(db, input, hash) {
  const fields = accountFields(db, input);
  if (db.prepare('SELECT 1 FROM admin_user WHERE login=?').get(fields.login)) fail(409, 'Такой логин уже используется.');
  return Number(db.prepare('INSERT INTO admin_user(login,display_name,password_hash,role_id,created_at) VALUES (?,?,?,?,?)')
    .run(fields.login, fields.displayName, hash, fields.roleId, new Date().toISOString()).lastInsertRowid);
}

function revokeUser(db, id) {
  db.prepare('DELETE FROM admin_session WHERE user_id=?').run(id);
}

function clearLoginLimit(db, login) {
  db.prepare('DELETE FROM admin_login_limit WHERE scope=?').run(loginScope(login));
  db.prepare('DELETE FROM admin_login_lockout WHERE scope=?').run(loginScope(login));
  db.prepare('UPDATE admin_user SET login_generation=login_generation+1 WHERE login=?').run(login);
}

function nameChange(before, after) {
  return { action: 'Имя изменено', field: 'Имя', before, after };
}

function createAuth(db, now = Date.now) {
  let cleanupAt = 0;
  let activePasswords = 0;
  const peers = new Map();
  const byId = id => db.prepare('SELECT ' + fields + ',u.password_hash,u.login_generation' + joinedUsers + 'WHERE u.id=?').get(id);
  const byLogin = login => db.prepare('SELECT ' + fields + ',u.password_hash,u.login_generation' + joinedUsers + 'WHERE u.login=?').get(login);
  function cleanup() {
    const timestamp = now();
    if (timestamp < cleanupAt) return;
    db.prepare('DELETE FROM admin_session WHERE expires_at<=?').run(timestamp);
    db.prepare('DELETE FROM admin_login_limit WHERE expires_at<=?').run(timestamp);
    db.prepare('DELETE FROM admin_login_lockout WHERE updated_at<=?').run(timestamp - historyLifetime);
    cleanupAt = timestamp + 600000;
  }
  function session(headers, catalog = false) {
    cleanup();
    const proxied = isProxySession(headers);
    const token = cookieToken(headers.cookie,sessionName(catalog,proxied));
    if (!token) return null;
    const digest = tokenHash(token,catalog,proxied);
    const row = db.prepare('SELECT ' + fields + ',s.expires_at' + joinedUsers +
      'JOIN admin_session s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>? AND u.enabled=1').get(digest, now());
    if (!row) return null;
    const permissions = rolePermissions(db,row.role_id);
    if (!catalog && !canOpenAdmin(permissions)) return null;
    return { ...expose(row), permissions, expiresAt:row.expires_at, digest };
  }
  function requireCatalog(headers, localFallback = true) {
    const signedOut = headers.cookie?.split(';').some(part=>part.trim()===catalogSignedOut+'=1');
    const account = session(headers,true) || (localFallback && !signedOut && session(headers));
    if (!account) fail(401,'Войдите в каталог.');
    if (!canReadCatalog(account.permissions)) fail(403,'Доступ к каталогу закрыт.');
    return account;
  }
  function required(headers, allowed) {
    const account = session(headers);
    if (!account) fail(401, 'Войдите в админ-панель.');
    if (allowed && !account.permissions.includes(allowed)) fail(403, 'У вашей роли нет разрешения на это действие.');
    return account;
  }
  function identity(account) {
    const { digest, ...profile } = account;
    return profile;
  }
  const loginAttempt = db.prepare('SELECT attempts,expires_at FROM admin_login_limit WHERE scope=?');
  const getBlocks = db.prepare('SELECT block_count FROM admin_login_lockout WHERE scope=? AND updated_at>?');
  const saveAttempt = db.prepare(`INSERT INTO admin_login_limit(scope,attempts,expires_at) VALUES (?,?,?)
    ON CONFLICT(scope) DO UPDATE SET attempts=excluded.attempts,expires_at=excluded.expires_at`);
  function lockedUntil(row, limit, timestamp) {
    return row?.expires_at > timestamp && row.attempts >= limit ? row.expires_at : null;
  }

  // expires_at represents the time at which all consumed credits have refilled.
  function consumeBucket(key, capacity, timestamp) {
    const interval = windowMs / capacity;
    const debtEnd = Math.max(timestamp, loginAttempt.get(key)?.expires_at ?? 0);
    const retryAt = debtEnd - (capacity - 1) * interval;
    if (retryAt > timestamp) throw new AttemptLimitError(timestamp, retryAt);
    saveAttempt.run(key, 1, debtEnd + interval);
  }
  function reserveLogin(scope, peer) {
    cleanup();
    const timestamp = now();
    return transaction(db, () => {
      const personal = loginAttempt.get(scope);
      const retryAt = lockedUntil(personal, loginLimit, timestamp);
      if (retryAt) throw new AttemptLimitError(timestamp, retryAt);
      if (peer) {
        consumeBucket('peer:' + peer, 50, timestamp);
        consumeBucket('server', 150, timestamp);
      } else {
        const live = personal?.expires_at > timestamp;
        saveAttempt.run(scope, live ? personal.attempts + 1 : 1, live ? personal.expires_at : timestamp + windowMs);
      }
      return getBlocks.get(scope, timestamp - historyLifetime)?.block_count ?? 0;
    });
  }

  function recordLoginFailure(scope, login, account, observedBlocks) {
    transaction(db, () => {
      // A failure against superseded credentials must not undo an administrative reset.
      const current = byLogin(login);
      if (current?.password_hash !== account?.password_hash || current?.login_generation !== account?.login_generation) return;
      const timestamp = now();
      const previous = loginAttempt.get(scope);
      const retryAt = lockedUntil(previous, loginLimit, timestamp);
      if (retryAt) throw new AttemptLimitError(timestamp, retryAt);
      const blocks = getBlocks.get(scope, timestamp - historyLifetime)?.block_count ?? 0;
      if (blocks !== observedBlocks) return;
      const live = previous?.expires_at > timestamp;
      const failures = live ? previous.attempts + 1 : 1;
      if (failures === loginLimit) {
        const duration = lockoutMinutes[Math.min(blocks, lockoutMinutes.length - 1)];
        db.prepare(`INSERT INTO admin_login_lockout(scope,block_count,updated_at) VALUES (?,?,?)
          ON CONFLICT(scope) DO UPDATE SET block_count=excluded.block_count,updated_at=excluded.updated_at`).run(scope, Math.min(blocks + 1, 4), timestamp);
        saveAttempt.run(scope, failures, timestamp + duration * minute);
      } else {
        saveAttempt.run(scope, failures, live ? previous.expires_at : timestamp + windowMs);
      }
    });
  }

  async function checkCredentials(work) {
    if (activePasswords >= 4) {
      const timestamp = now();
      throw new AttemptLimitError(timestamp, timestamp + 1000);
    }
    activePasswords++;
    try { return await work(); }
    finally { activePasswords--; }
  }
  async function login(input, req, catalog = false) {
    requireObject(input);
    const login = normalizeLogin(input.login);
    const generic = 'Неверный логин или пароль.';
    if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(login) || !checkPasswordInput(input.password)) fail(401, generic);
    if (input.remember !== undefined && typeof input.remember !== 'boolean') fail(400, 'Некорректный режим сессии.');
    const scope = loginScope(login);
    const transport = sessionTransport(req);
    const proxied = isProxySession(req.headers);
    const name = sessionName(catalog,proxied);
    const peer = transport.peer.replace(/^::ffff:/i, '');
    const active = peers.get(peer) ?? 0;
    if (active >= 2) throw new AttemptLimitError(now(), now() + 1000);
    let account, observedBlocks;
    const valid = await checkCredentials(async () => {
      peers.set(peer, active + 1);
      try {
        observedBlocks = reserveLogin(scope, peer);
        account = byLogin(login);
        return await verifyPassword(input.password, account?.password_hash);
      } finally {
        const remaining = peers.get(peer) - 1;
        if (remaining) peers.set(peer, remaining);
        else peers.delete(peer);
      }
    });
    if (!valid || !account.enabled) {
      recordLoginFailure(scope, login, account, observedBlocks);
      fail(401, generic);
    }
    const token = randomBytes(32).toString('base64url');
    const expires = input.remember ? 30 * 24 * hour : 12 * hour;
    transaction(db, () => {
      const current = byId(account.id);
      if (!current?.enabled || current.password_hash !== account.password_hash) fail(401, generic);
      const timestamp = now();
      const retryAt = lockedUntil(loginAttempt.get(scope), loginLimit, timestamp);
      if (retryAt) throw new AttemptLimitError(timestamp, retryAt);
      const grants = rolePermissions(db,current.role_id);
      if (!(catalog ? canReadCatalog(grants) : canOpenAdmin(grants))) fail(403,'Доступ закрыт.');
      const old = cookieToken(req.headers.cookie,name);
      if (old) db.prepare('DELETE FROM admin_session WHERE token_hash=?').run(tokenHash(old,catalog,proxied));
      db.prepare('INSERT INTO admin_session(token_hash,user_id,expires_at) VALUES (?,?,?)').run(tokenHash(token,catalog,proxied), account.id, now() + expires);
      db.prepare('UPDATE admin_user SET last_login_at=? WHERE id=?').run(new Date(now()).toISOString(), account.id);
      clearLoginLimit(db, login);
    });
    return cookie(token, transport.secure, input.remember ? expires / 1000 : undefined,name);
  }
  function logout(req, catalog = false) {
    const proxied = isProxySession(req.headers);
    const name = sessionName(catalog,proxied);
    const secure = sessionTransport(req).secure;
    const token = cookieToken(req.headers.cookie,name);
    if (token) db.prepare('DELETE FROM admin_session WHERE token_hash=?').run(tokenHash(token,catalog,proxied));
    const cleared = cookie('',secure,0,name);
    return catalog && !proxied ? [cleared,cookie('1',secure,undefined,catalogSignedOut)] : cleared;
  }
  function list() {
    const serverTime = now();
    return {
      users: db.prepare('SELECT ' + fields + joinedUsers + 'ORDER BY u.id').all().map(row => ({
        ...expose(row), lockedUntil: lockedUntil(loginAttempt.get(loginScope(row.login)), loginLimit, serverTime),
      })),
      serverTime,
      roles: db.prepare('SELECT id,name FROM admin_role ORDER BY name').all(),
    };
  }
  async function create(input, headers) {
    requireObject(input);
    const hash = await checkCredentials(() => hashPassword(input.password));
    return transaction(db, () => {
      const actor = required(headers, permission.accountsManage);
      const id = addAccount(db, input, hash);
      const account = expose(byId(id));
      recordOperation(db, 'account', [{ action: 'Аккаунт создан', accountId: id, accountName: account.displayName, field: 'Роль', after: account.role.name }], actor);
      return account;
    });
  }
  async function update(id, input, headers) {
    requireObject(input);
    const keys = Object.keys(input);
    if (!keys.length || keys.some(key => !['roleId', 'enabled', 'password', 'displayName'].includes(key))) fail(400, 'Неизвестный параметр аккаунта.');
    if ('enabled' in input && typeof input.enabled !== 'boolean') fail(400, 'Укажите состояние аккаунта.');
    const displayName = 'displayName' in input ? validateDisplayName(input.displayName) : undefined;
    if ('password' in input && required(headers, permission.accountsManage).id === id)
      fail(403, 'Смените свой пароль через профиль с подтверждением текущего пароля.');
    const hash = 'password' in input ? await checkCredentials(() => hashPassword(input.password)) : undefined;
    return transaction(db, () => {
      const actor = required(headers, permission.accountsManage);
      const previous = byId(id);
      if (!previous) fail(404, 'Аккаунт не найден.');
      const enabled = input.enabled ?? Boolean(previous.enabled);
      const roleId = 'roleId' in input ? input.roleId : previous.role_id;
      const role = typeof roleId === 'string' && db.prepare('SELECT id,name FROM admin_role WHERE id=?').get(roleId);
      if (!role) fail(400, 'Выберите существующую роль.');
      if (previous.enabled && rolePermissions(db, previous.role_id).includes(permission.accountsManage) &&
        (!enabled || !rolePermissions(db, roleId).includes(permission.accountsManage))) {
        const other = db.prepare(`SELECT 1 FROM admin_user u JOIN admin_role_permission rp ON rp.role_id=u.role_id
          WHERE u.enabled=1 AND u.id<>? AND rp.permission_id=? LIMIT 1`).get(id, permission.accountsManage);
        if (!other) fail(409, 'Нельзя отключить или понизить роль последнего активного администратора.');
      }
      const fields = [];
      const securityChanged = hash || roleId !== previous.role_id || Number(enabled) !== previous.enabled;
      if (displayName !== undefined && displayName !== previous.display_name) fields.push(nameChange(previous.display_name, displayName));
      if (roleId !== previous.role_id) fields.push({ action: 'Роль изменена', field: 'Роль', before: previous.role_name, after: role.name });
      if (Number(enabled) !== previous.enabled) fields.push({ action: enabled ? 'Доступ восстановлен' : 'Доступ отключён',
        field: 'Доступ', before: previous.enabled ? 'Включён' : 'Отключён', after: enabled ? 'Включён' : 'Отключён' });
      if (hash) fields.push({ action: 'Пароль сброшен', field: 'Пароль', after: 'Сброшен' });
      if (fields.length) {
        db.prepare('UPDATE admin_user SET role_id=?,enabled=?,password_hash=?,display_name=? WHERE id=?')
          .run(roleId, Number(enabled), hash ?? previous.password_hash, displayName ?? previous.display_name, id);
        if (securityChanged) revokeUser(db, id);
        if (hash) clearLoginLimit(db, previous.login);
        recordOperation(db, 'account', fields.map(field => ({ ...field, accountId: id, accountName: previous.display_name })), actor);
      }
      return expose(byId(id));
    });
  }
  function unlock(id, headers) {
    return transaction(db, () => {
      const actor = required(headers, permission.accountsManage);
      const account = byId(id);
      if (!account) fail(404, 'Аккаунт не найден.');
      const scope = loginScope(account.login);
      const applied = Boolean(loginAttempt.get(scope) || getBlocks.get(scope, now() - historyLifetime));
      if (applied) {
        clearLoginLimit(db, account.login);
        recordOperation(db, 'account', [{ action: 'Блокировка входа снята', accountId: id, accountName: account.display_name,
          field: 'Временная блокировка', before: 'Активна', after: 'Снята' }], actor);
      }
      return { unlocked: applied };
    });
  }

  function renameSelf(input, headers) {
    requireObject(input);
    if (Object.keys(input).some(key => key !== 'displayName')) fail(400, 'Разрешено изменить только отображаемое имя.');
    const displayName = validateDisplayName(input.displayName);
    return transaction(db, () => {
      const actor = required(headers);
      if (displayName !== actor.displayName) {
        db.prepare('UPDATE admin_user SET display_name=? WHERE id=?').run(displayName, actor.id);
        recordOperation(db, 'account', [{ ...nameChange(actor.displayName, displayName),
          accountId: actor.id, accountName: actor.displayName }], actor);
      }
      return { displayName };
    });
  }

  async function changePassword(input, headers) {
    requireObject(input);
    const account = required(headers);
    const initialHash = byId(account.id).password_hash;
    reserveLogin(loginScope('self:' + account.id));
    const hash = await checkCredentials(async () => {
      if (!await verifyPassword(input.currentPassword, initialHash)) fail(400, 'Текущий пароль неверен.');
      return hashPassword(input.password);
    });
    transaction(db, () => {
      const actor = required(headers);
      if (actor.id !== account.id || byId(account.id).password_hash !== initialHash) fail(409, 'Пароль изменился. Войдите снова.');
      db.prepare('UPDATE admin_user SET password_hash=? WHERE id=?').run(hash, account.id);
      revokeUser(db, account.id);
      clearLoginLimit(db, 'self:' + account.id);
      recordOperation(db, 'account', [{ action: 'Пароль изменён', accountId: actor.id, accountName: actor.displayName,
        field: 'Пароль', after: 'Изменён' }], actor);
    });
  }
  const provider = Object.freeze({ session, required, requireCatalog, identity, login, logout, list, create, update, unlock, renameSelf, changePassword });
  providers.set(provider, db);
  return provider;
}

async function manageLocalAdministrator(db, mode, input) {
  const hash = await hashPassword(input.password);
  const actor = { id: null, displayName: 'Локальная CLI' };
  return transaction(db, () => {
    const accounts = db.prepare('SELECT count(*) AS n FROM admin_user').get().n;
    if (mode === 'init' && accounts) fail(409, 'Аккаунт уже существует. Для восстановления используйте команду recover.');
    const fields = accountFields(db, { ...input, roleId: 'administrator' });
    const previous = db.prepare('SELECT id FROM admin_user WHERE login=?').get(fields.login);
    if ('expectedId' in input && input.expectedId !== (previous?.id ?? null))
      fail(409, 'Аккаунт изменился после подтверждения. Повторите команду.');
    if (mode === 'recover') db.exec("DELETE FROM admin_login_limit WHERE scope IN ('server','peer:127.0.0.1','peer:::1','peer:local')");
    const id = previous?.id ?? addAccount(db, fields, hash);
    if (previous) {
      db.prepare("UPDATE admin_user SET display_name=?,password_hash=?,role_id='administrator',enabled=1 WHERE id=?")
        .run(fields.displayName, hash, id);
      revokeUser(db, id);
    }
    if (mode === 'recover') syncBuiltInRoles(db);
    clearLoginLimit(db, fields.login);
    clearLoginLimit(db, 'self:' + id);
    recordOperation(db, 'account', [{ action: mode === 'init' ? 'Первый администратор создан' : 'Административный доступ восстановлен',
      accountId: id, accountName: fields.displayName, field: 'Доступ', after: 'Включён' }], actor);
    return id;
  });
}

module.exports = { validAuth: (auth, db) => providers.has(auth) && providers.get(auth) === db, createAuth, manageLocalAdministrator, AttemptLimitError, minimumPasswordLength };

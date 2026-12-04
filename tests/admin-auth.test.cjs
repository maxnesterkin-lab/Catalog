'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { open, load, migrate, save } = require('../src/db.cjs');
const { migrateAdmin, adminOperation } = require('../src/admin-overrides.cjs');
const { migrateAccess } = require('../src/admin-access.cjs');
const { createAuth, manageLocalAdministrator } = require('../src/admin-auth.cjs');
const { createAdminHandler } = require('../src/admin-api.cjs');
const { cache, createServer } = require('../src/server.cjs');

const source = path.resolve(__dirname, '../source');
const directory = path.resolve(__dirname, '../admin');
const snapshot = require('./private-fixture.cjs').data;
const password = 'example test password one';
const replacement = 'example test password two';
const hour = 3600000;

async function fixture(t, { sync } = {}) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sever-auth-'));
  const file = path.join(temp, 'catalog.sqlite');
  let db, server, origin;
  let now = Date.now();
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    db?.close();
    db = null;
  }
  async function start() {
    db = open(file);
    if (!db.prepare("SELECT name FROM sqlite_schema WHERE name='catalog_meta'").get()) {
      migrate(db);
      save(db, snapshot);
      migrateAdmin(db);
      migrateAccess(db);
      await manageLocalAdministrator(db, 'init', { login: 'owner', displayName: 'Владелец', password });
    }
    const auth = createAuth(db, () => now);
    const admin = await createAdminHandler({ db, source, directory, writable: true, auth, runSync: sync });
    server = await createServer({ source, getCatalog: cache(db, 0, admin.readCatalog, admin.catalogRevision), admin });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  t.after(async () => { await stop(); await fs.rm(temp, { recursive: true, force: true }); });
  await start();
  async function request(url, { method = 'GET', body, session, headers = {}, status = 200, raw = false } = {}) {
    const response = await fetch(origin + url, {
      method, redirect: 'manual', headers: {
        ...(!['GET', 'HEAD'].includes(method) ? { Origin: origin } : {}),
        ...(session ? { Cookie: session } : {}),
        ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body && !Buffer.isBuffer(body) ? JSON.stringify(body) : body,
    });
    if (raw || response.status !== status) {
      assert.equal(response.status, status);
      return response;
    }
    return response.json();
  }
  const api = (route, options) => request('/api/admin/v1' + route, options);
  async function login(login = 'owner', value = password, remember = false, session) {
    const result = await api('/auth/login', { method: 'POST', body: { login, password: value, remember }, session, raw: true });
    const setCookie = result.headers.get('set-cookie');
    return { header: setCookie, session: setCookie.split(';')[0] };
  }
  async function operator(session, login = 'operator') {
    return api('/accounts', { method: 'POST', session, status: 201,
      body: { login, displayName: 'Оператор теста', password, roleId: 'operator' } });
  }
  return { request, api, login, operator, db: () => db, advance: time => { now += time; },
    restart: async () => { await stop(); await start(); } };
}

test('login uses indistinguishable errors, scrypt salts and resistant session cookies', async t => {
  const f = await fixture(t);
  const known = await f.api('/auth/login', { method: 'POST', status: 401, body: { login: 'owner', password: replacement } });
  const missing = await f.api('/auth/login', { method: 'POST', status: 401, body: { login: 'absent', password: replacement } });
  assert.deepEqual(known, missing);
  const { header, session } = await f.login('OWNER');
  assert.match(header, /HttpOnly; SameSite=Strict$/);
  assert.match(session, /^sever_admin_session=[\w-]{43}$/);
  await f.operator(session);
  const rows = f.db().prepare('SELECT password_hash FROM admin_user ORDER BY id').all();
  assert.notEqual(rows[0].password_hash, rows[1].password_hash);
  assert(rows.every(row => /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/.test(row.password_hash)));
  const stored = f.db().prepare('SELECT token_hash FROM admin_session').get().token_hash;
  assert.match(stored, /^[a-f0-9]{64}$/);
  assert.notEqual(stored, session.split('=')[1]);
  const login = await createAuth(f.db()).login({ login: 'owner', password }, { headers: {}, socket: { encrypted: true } });
  assert.match(login, /; Secure$/);
  const profile = await f.api('/auth/session', { session });
  assert.equal(profile.displayName, 'Владелец');
  assert.equal(profile.role.id, 'administrator');
  assert.equal(profile.permissions.length, 10);
  assert.equal(Object.keys(profile).some(key => /hash|digest|password/i.test(key)), false);
  await f.api('/sync/start', { method: 'POST', session, status: 503, body: { mode: 'stock' } });
});

test('server rate limit survives restart and reopens after its window', async t => {
  const f = await fixture(t);
  const attempt = status => f.api('/auth/login', { method: 'POST', status,
    body: { login: 'owner', password: replacement } });
  for (let n = 0; n < 5; n++) await attempt(401);
  await f.restart();
  await attempt(429);
  f.advance(2 * 60000);
  await f.login();
  assert.equal(f.db().prepare("SELECT count(*) n FROM admin_login_limit WHERE scope='login:owner'").get().n, 0);
});

test('anonymous access, cross-origin writes, fixed tokens and stale cookie copies are rejected', async t => {
  const f = await fixture(t);
  const page = await f.request('/admin/', { status: 303, raw: true });
  assert.equal(page.headers.get('location'), '/admin/login');
  const loginPage = await f.request('/admin/login', { raw: true });
  assert.match(await loginPage.text(), /Вход в админ-панель/);
  assert.match(loginPage.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const route of ['/products', '/accounts', '/history', '/photo-groups', '/sync/runs', '/settings/schedule']) {
    await f.api(route, { status: 401 });
  }
  await f.api('/products/14407', { method: 'PATCH', status: 401, body: {} });
  await f.api('/auth/login', { method: 'POST', status: 403, headers: { Origin: 'https://other.invalid' }, body: { login: 'owner', password } });
  const proposed = 'sever_admin_session=' + 'A'.repeat(43);
  const loggedIn = await f.login('owner', password, false, proposed);
  assert.notEqual(loggedIn.session, proposed);
  await f.api('/auth/session', { session: proposed, status: 401 });
  await f.api('/auth/logout', { method: 'POST', session: loggedIn.session, status: 403, headers: { Origin: 'null' }, body: {} });
  const newLogin = await f.login('owner', password, false, loggedIn.session);
  await f.api('/auth/session', { session: loggedIn.session, status: 401 });
  const logout = await f.api('/auth/logout', { method: 'POST', session: newLogin.session, body: {}, raw: true });
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0$/);
  await f.api('/auth/session', { session: newLogin.session, status: 401 });
});

test('12-hour and remembered 30-day server sessions expire and are cleaned', async t => {
  const f = await fixture(t);
  const normal = await f.login();
  const extended = await f.login('owner', password, true);
  assert.match(extended.header, /Max-Age=2592000$/);
  f.advance(12 * hour);
  await f.api('/auth/session', { session: normal.session, status: 401 });
  await f.api('/auth/session', { session: extended.session });
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_session').get().n, 1);
  f.advance(30 * 24 * hour - 12 * hour);
  await f.api('/auth/session', { session: extended.session, status: 401 });
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_session').get().n, 0);
});

test('operator can manage catalog, photos and stop-list, while permissions govern direct requests and manual sync', async t => {
  let complete;
  const calls = [];
  const f = await fixture(t, { sync: mode => { calls.push(mode); return new Promise(resolve => { complete = resolve; }); } });
  const admin = (await f.login()).session;
  const user = await f.operator(admin);
  const operator = (await f.login(user.login)).session;
  for (const route of ['/products', '/photo-groups', '/history', '/sync/runs']) await f.api(route, { session: operator });
  for (const route of ['/accounts', '/settings/schedule', '/settings/system']) await f.api(route, { session: operator, status: 403 });
  await f.api('/sync/start', { method: 'POST', session: operator, status: 403, body: { mode: 'stock' } });
  await f.api('/settings/schedule', { method: 'PUT', session: operator, status: 403, body: { stockMinutes: 45, fullTime: '' } });
  await f.api('/settings/system', { method: 'PUT', session: operator, status: 403, body: { productPageSize: 50 } });
  await f.api('/sync/start', { method: 'POST', session: admin, status: 202, body: { mode: 'stock' } });
  await f.api('/sync/start', { method: 'POST', session: admin, status: 409, body: { mode: 'full' } });
  assert.deepEqual(calls, ['stock']);
  complete();
  const item = await f.api('/products/8323', { session: operator });
  const edit = await f.api('/products/8323', { method: 'PATCH', session: operator, body: { version: item.version, changes: { name: 'Ручное имя' } } });
  const image = await fs.readFile(path.join(source, 'assets/device-photos/smoant--pasito-2.webp'));
  const photo = await f.api('/photo-groups/' + item.photoGroupId + '/photo', { method: 'PUT', session: operator, body: image,
    headers: { 'Content-Type': 'image/webp', 'X-Catalog-Version': edit.version } });
  const publicPhoto = '/catalog/group-photos/' + item.photoGroupId;
  assert.equal((await f.request(publicPhoto, { raw: true })).headers.get('content-type'), 'image/webp');
  await f.api('/photo-groups/' + item.photoGroupId + '/photo', { status: 401 });
  await f.api('/visibility', { method: 'POST', session: operator,
    body: { version: photo.version, target: 'categories', ids: [item.category], hidden: true } });
  await f.request(publicPhoto, { status: 404 });
  const history = await f.api('/history', { session: operator });
  for (const operation of history.items.slice(0, 3)) {
    assert.deepEqual(operation.actor, { id: user.id, displayName: user.displayName });
  }
  assert.deepEqual(history.items.slice(0, 3).map(operation => operation.kind), ['visibility', 'photo', 'product']);

  f.db().exec("INSERT INTO admin_role VALUES ('viewer','Наблюдатель'); INSERT INTO admin_role_permission VALUES ('viewer','products.read')");
  const viewer = await f.api('/accounts', { method: 'POST', session: admin, status: 201,
    body: { login: 'viewer', displayName: 'Наблюдатель', password, roleId: 'viewer' } });
  const restricted = (await f.login(viewer.login)).session;
  await f.api('/products', { session: restricted });
  await f.api('/products/8323', { method: 'PATCH', session: restricted, status: 403, body: {} });
  await f.api('/history', { session: restricted, status: 403 });
  f.db().exec("INSERT INTO admin_role_permission VALUES ('viewer','history.read')");
  await f.api('/history', { session: restricted });
});

test('role changes, disable, reset and self-change revoke sessions and protect the final administrator', async t => {
  const f = await fixture(t);
  const owner = (await f.login()).session;
  const profile = await f.api('/auth/session', { session: owner });
  const patch = (id, body, session = owner, status = 200) =>
    f.api('/accounts/' + id, { method: 'PATCH', session, status, body });
  await patch(profile.id, { enabled: false }, owner, 409);
  await patch(profile.id, { roleId: 'operator' }, owner, 409);
  const user = await f.operator(owner);
  const loggedIn = (await f.login(user.login)).session;
  await patch(user.id, { enabled: false });
  await f.api('/auth/session', { session: loggedIn, status: 401 });
  await f.api('/auth/login', { method: 'POST', status: 401, body: { login: user.login, password } });
  await patch(user.id, { enabled: true });
  const active = (await f.login(user.login)).session;
  await patch(user.id, { roleId: 'administrator' });
  await f.api('/auth/session', { session: active, status: 401 });
  const otherAdmin = (await f.login(user.login)).session;
  await patch(profile.id, { roleId: 'operator' }, otherAdmin);
  await f.api('/auth/session', { session: owner, status: 401 });
  await patch(user.id, { password: replacement }, otherAdmin, 403);
  await f.api('/auth/password', { method: 'POST', session: otherAdmin, body: { currentPassword: password, password: replacement } });
  await f.api('/auth/session', { session: otherAdmin, status: 401 });
  const renewed = (await f.login(user.login, replacement)).session;
  const ownPassword = (currentPassword, status) => f.api('/auth/password',
    { method: 'POST', session: renewed, status, body: { currentPassword, password } });
  await ownPassword('incorrect', 400);
  const otherDevice = (await f.login(user.login, replacement)).session;
  await ownPassword(replacement, 200);
  await f.api('/auth/session', { session: renewed, status: 401 });
  await f.api('/auth/session', { session: otherDevice, status: 401 });
  const current = (await f.login(user.login)).session;
  const history = await f.api('/history', { session: current });
  assert.equal(history.items[0].actor.id, user.id);
  assert.equal(history.items[0].changes[0].action, 'Пароль изменён');
  assert(!JSON.stringify(history).includes(password));
  assert(!JSON.stringify(history).includes(replacement));
});

test('audit preserves legacy authors and accounts, sessions and prefs survive repeat import, restart and CLI recovery', async t => {
  const f = await fixture(t);
  const owner = (await f.login()).session;
  await f.operator(owner);
  await f.api('/settings/schedule', { method: 'PUT', session: owner, body: { stockMinutes: 45, fullTime: '07:25' } });
  await f.api('/settings/system', { method: 'PUT', session: owner, body: { productPageSize: 50 } });
  adminOperation(f.db(), '1:0', () => ({ kind: 'product', changes: [{ field: 'name', before: 'old', after: 'new' }] }));
  assert.equal((await f.api('/history', { session: owner })).items[0].actor.displayName, 'Локальное управление');
  save(f.db(), load(f.db()).data);
  await f.restart();
  assert.equal((await f.api('/auth/session', { session: owner })).productPageSize, 50);
  assert.deepEqual(await f.api('/settings/schedule', { session: owner }), { stockMinutes: 45, fullTime: '07:25' });
  assert.equal((await f.api('/accounts', { session: owner })).users.length, 2);
  await assert.rejects(manageLocalAdministrator(f.db(), 'init', { login: 'new-owner', displayName: 'Имя', password }), { status: 409 });
  await manageLocalAdministrator(f.db(), 'recover', { login: 'owner', displayName: 'Владелец', password: replacement });
  await f.api('/auth/session', { session: owner, status: 401 });
  await f.login('owner', replacement);
  assert.equal(f.db().prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db().prepare('PRAGMA foreign_key_check').all(), []);
});

test('reset replaces the hash, revokes sessions and clears the login lock without changing the global limit', async t => {
  const f = await fixture(t);
  const admin = (await f.login()).session;
  const user = await f.operator(admin);
  const active = (await f.login(user.login)).session;
  const bad = login => f.api('/auth/login', { method: 'POST', status: 401, body: { login, password: 'wrong demo value' } });
  for (let n = 0; n < 5; n++) await bad(user.login);
  const state = scope => f.db().prepare('SELECT attempts,expires_at FROM admin_login_limit WHERE scope=?').get(scope);
  const hash = () => f.db().prepare('SELECT password_hash FROM admin_user WHERE id=?').get(user.id).password_hash;
  const priorHash = hash();
  const priorGlobal = state('peer:127.0.0.1');
  const lock = state('login:' + user.login);
  const blocked = await f.api('/auth/login', { method: 'POST', status: 429, raw: true, body: { login: user.login, password } });
  const info = await blocked.json();
  assert.equal(info.retryAt, lock.expires_at);
  assert.equal(info.retryAt - info.serverTime, 120000);
  assert.equal(blocked.headers.get('retry-after'), '120');
  assert.equal((await f.api('/accounts', { session: admin })).users.find(row => row.id === user.id).lockedUntil, info.retryAt);

  await f.api('/accounts/' + user.id, { method: 'PATCH', session: admin, body: { password: 'newlower' } });
  assert.notEqual(hash(), priorHash);
  assert.equal(state('login:' + user.login), undefined);
  assert.deepEqual(state('peer:127.0.0.1'), priorGlobal);
  await f.api('/auth/session', { session: active, status: 401 });
  await f.api('/auth/login', { method: 'POST', status: 401, body: { login: user.login, password } });
  await f.login(user.login, 'newlower');
  assert.equal((await f.api('/accounts', { session: admin })).users.find(row => row.id === user.id).lockedUntil, null);
});

test('only an account manager can unlock a login; unknown logins and the shared limit retain the same response rules', async t => {
  const f = await fixture(t);
  const admin = (await f.login()).session;
  const user = await f.operator(admin);
  const active = (await f.login(user.login)).session;
  const missing = 'nonexistent';
  const attempt = (login, status, raw = false) => f.api('/auth/login', { method: 'POST', status, raw, body: { login, password: 'wrong demo value' } });
  for (let n = 0; n < 5; n++) {
    await attempt(user.login, 401);
    await attempt(missing, 401);
  }
  f.advance(2100);
  const existing = await attempt(user.login, 429, true);
  assert.equal(existing.headers.get('retry-after'), '118');
  assert.deepEqual(await existing.json(), await attempt(missing, 429));
  const unlock = '/accounts/' + user.id + '/unlock';
  await f.api(unlock, { method: 'POST', status: 401 });
  await f.api(unlock, { method: 'POST', session: active, status: 403 });
  const select = scope => f.db().prepare('SELECT attempts,expires_at FROM admin_login_limit WHERE scope=?').get(scope);
  const before = select('peer:127.0.0.1');
  assert.deepEqual(await f.api(unlock, { method: 'POST', session: admin }), { unlocked: true });
  assert.deepEqual(await f.api(unlock, { method: 'POST', session: admin }), { unlocked: false });
  assert.deepEqual(select('peer:127.0.0.1'), before);
  assert.equal(select('login:' + missing).attempts, 5);
  assert.equal((await f.api('/auth/session', { session: active })).id, user.id);
  const audit = (await f.api('/history', { session: admin })).items.filter(item => item.changes[0].action === 'Блокировка входа снята');
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].actor, { id: 1, displayName: 'Владелец' });
  assert.equal(audit[0].changes[0].accountId, user.id);

  const time = (await f.api('/accounts', { session: admin })).serverTime;
  f.db().prepare("UPDATE admin_login_limit SET expires_at=? WHERE scope='peer:127.0.0.1'").run(time + 900000);
  const globallyBlocked = await f.api('/auth/login', { method: 'POST', status: 429, body: { login: user.login, password } });
  assert.equal(globallyBlocked.retryAt, time + 18000);
  assert.deepEqual(globallyBlocked, await attempt('unseen-login', 429));
  await manageLocalAdministrator(f.db(), 'recover', { login: 'owner', displayName: 'Владелец', password: 'lowercli' });
  assert.equal(select('peer:127.0.0.1'), undefined);
  await f.login('owner', 'lowercli');
});

test('self and administrative display-name changes preserve sessions, credentials, permissions and historical author names', async t => {
  const f = await fixture(t);
  const admin = (await f.login()).session;
  const user = await f.operator(admin);
  const active = (await f.login(user.login)).session;
  const profile = () => f.api('/auth/session', { session: active });
  const scope = '/accounts/' + user.id;
  const rename = (displayName, status = 200) =>
    f.api('/auth/profile', { method: 'PATCH', session: active, status, body: { displayName } });
  const original = await profile();
  const originalHash = f.db().prepare('SELECT password_hash FROM admin_user WHERE id=?').get(user.id).password_hash;
  const edit = async name => {
    const { version } = await f.api('/products/14407', { session: active });
    await f.api('/products/14407', { method: 'PATCH', session: active, body: { version, changes: { name } } });
  };
  await edit('До смены имени');
  await f.api('/auth/profile', { method: 'PATCH', status: 401, body: { displayName: 'Имя' } });
  await f.api('/auth/profile', { method: 'PATCH', session: active, status: 400, body: { displayName: 'Имя', roleId: 'administrator' } });
  await rename('   ', 400);
  assert.deepEqual(await rename('  Новое имя  '), { displayName: 'Новое имя' });
  await f.api(scope, { method: 'PATCH', session: active, status: 403, body: { displayName: 'Запрещено' } });
  await edit('После самостоятельной смены');
  await f.api(scope, { method: 'PATCH', session: admin, body: { displayName: 'Имя от администратора' } });
  const updated = await profile();
  assert.equal(updated.displayName, 'Имя от администратора');
  assert.equal(updated.login, original.login);
  assert.deepEqual(updated.role, original.role);
  assert.deepEqual(updated.permissions, original.permissions);
  assert.equal(f.db().prepare('SELECT password_hash FROM admin_user WHERE id=?').get(user.id).password_hash, originalHash);
  await f.login(user.login);
  const items = (await f.api('/history', { session: active })).items.slice(0, 4);
  assert.deepEqual(items.map(item => item.actor.displayName), ['Владелец', 'Новое имя', user.displayName, user.displayName]);
  assert.equal(items[0].changes[0].before, 'Новое имя');
  assert.equal(items[0].changes[0].after, updated.displayName);
});

test('the eight-character password minimum applies to CLI, create, reset and self-change', async t => {
  const f = await fixture(t);
  await assert.rejects(manageLocalAdministrator(f.db(), 'recover', {
    login: 'owner', displayName: 'Владелец', password: 'sevenxx',
  }), { status: 400 });
  const admin = (await f.login()).session;
  const account = password => ({ login: 'short-pass', displayName: 'Оператор', roleId: 'operator', password });
  await f.api('/accounts', { method: 'POST', status: 400, session: admin, body: account('sevenxx') });
  const created = await f.api('/accounts', { method: 'POST', status: 201, session: admin, body: account('xxxxabcd') });
  const reset = (password, status) => f.api('/accounts/' + created.id, { method: 'PATCH', session: admin, status, body: { password } });
  await reset('sevenxx', 400);
  await reset('password', 200);
  const active = (await f.login(created.login, 'password')).session;
  const change = (password, status) => f.api('/auth/password', { method: 'POST', session: active, status, body: { currentPassword: 'password', password } });
  await change('sevenxx', 400);
  await change('abcdefgh', 200);
  await f.login(created.login, 'abcdefgh');
  await manageLocalAdministrator(f.db(), 'recover', { login: 'owner', displayName: 'Владелец', password: 'lowercli' });
  await f.login('owner', 'lowercli');
});

test('five failed sign-ins escalate to 2, 5, 15, 30 and 30 minutes across restarts and reset on successful sign-in', async t => {
  const f = await fixture(t);
  const scope = 'login:owner';
  const attempts = () => f.db().prepare('SELECT attempts,expires_at FROM admin_login_limit WHERE scope=?').get(scope);
  const count = () => f.db().prepare('SELECT block_count FROM admin_login_lockout WHERE scope=?').get(scope)?.block_count;
  const failLogin = (status, raw = false) => f.api('/auth/login', { method: 'POST', status, raw,
    body: { login: 'OWNER', password: replacement } });
  for (const [index, minutes] of [2, 5, 15, 30, 30].entries()) {
    for (let n = 0; n < 4; n++) await failLogin(401);
    assert.equal(attempts().attempts, 4);
    assert.equal(count(), index || undefined);
    f.advance(17000);
    await failLogin(401);
    if (index === 0 || index === 2) await f.restart();
    const response = await failLogin(429, true);
    assert.equal(response.headers.get('retry-after'), String(minutes * 60));
    const { serverTime, retryAt } = await response.json();
    assert.equal(retryAt - serverTime, minutes * 60000);
    assert.equal(count(), Math.min(4,index + 1));
    f.advance(minutes * 60000 - 1);
    const justBefore = await failLogin(429, true);
    assert.equal(justBefore.headers.get('retry-after'), '1');
    assert.equal(count(), Math.min(4,index + 1));
    f.advance(1);
  }
  await f.login();
  assert.equal(count(), undefined);

  for (let n = 0; n < 4; n++) await failLogin(401);
  await f.login(); // A correct fifth attempt does not create a new block.
  assert.equal(count(), undefined);
  for (let n = 0; n < 5; n++) await failLogin(401);
  assert.equal((await failLogin(429, true)).headers.get('retry-after'), '120');
});

test('manual unlock and administrative reset restart escalation only for that login', async t => {
  const f = await fixture(t);
  const admin = (await f.login()).session;
  const target = await f.operator(admin);
  const scope = '/accounts/' + target.id;
  const blocks = login => f.db().prepare('SELECT block_count FROM admin_login_lockout WHERE scope=?').get('login:' + login)?.block_count;
  const failLogin = (login, status, raw = false) => f.api('/auth/login', { method: 'POST', status, raw,
    body: { login, password: 'wrong demo value' } });
  for (const login of [target.login, 'unregistered']) {
    for (let n = 0; n < 5; n++) await failLogin(login, 401);
  }
  await f.api(scope + '/unlock', { method: 'POST', session: admin });
  assert.equal(blocks(target.login), undefined);
  for (let n = 0; n < 5; n++) await failLogin(target.login, 401);
  assert.equal((await failLogin(target.login, 429, true)).headers.get('retry-after'), '120');
  await f.api(scope, { method: 'PATCH', session: admin, body: { password: 'newlower' } });
  assert.equal(blocks(target.login), undefined);
  await f.api('/auth/login', { method: 'POST', status: 401, body: { login: target.login, password } });
  await f.login(target.login, 'newlower');
  assert.equal(blocks(target.login), undefined);
  assert.equal(blocks('unregistered'), 1);
  assert.equal((await failLogin('unregistered', 429, true)).headers.get('retry-after'), '120');
});

test('access migration preserves active login deadlines and retires the legacy shared limit', async t => {
  const f = await fixture(t);
  const db = f.db();
  db.exec('DROP TABLE admin_login_lockout');
  const start = Date.now();
  const insert = db.prepare('INSERT INTO admin_login_limit(scope,attempts,expires_at) VALUES (?,?,?)');
  insert.run('login:owner', 5, start + 600000);
  insert.run('all', 9, start + 900000);
  const previous = db.prepare('SELECT * FROM admin_login_limit ORDER BY scope').all();
  migrateAccess(db);
  migrateAccess(db);
  assert.deepEqual(db.prepare('SELECT * FROM admin_login_limit ORDER BY scope').all(), previous.filter(row => row.scope !== 'all'));
  await f.restart();
  const blocked = await f.api('/auth/login', { method: 'POST', status: 429, body: { login: 'owner', password } });
  assert.equal(blocked.retryAt, start + 600000);
  f.advance(601000);
  await f.login();
  assert.equal(f.db().prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db().prepare('PRAGMA foreign_key_check').all(), []);
});

test('handler refuses absent, incomplete and foreign auth before serving any route', async t => {
  const f = await fixture(t);
  const other = open(':memory:');
  t.after(() => other.close());
  for (const writable of [true,false]) {
    for (const auth of [undefined, {}, { required: () => ({}) }, createAuth(f.db())]) {
      await assert.rejects(createAdminHandler({db:other,directory,writable,auth}), /authorization provider/);
    }
  }
});

test('different peers share server capacity fairly; forwarded address ignored and busy work is not charged', async t => {
  const f = await fixture(t);
  const now = Date.now();
  const auth = createAuth(f.db(), () => now);
  const enter = (peer, login, value) => auth.login({login,password:value},
    {socket:{remoteAddress:peer},headers:{'x-forwarded-for':'another-peer'}});
  const bad = ['alpha','bravo','charlie'].map(login => enter('127.0.0.1',login,replacement));
  const results = await Promise.allSettled([...bad,enter('::1','owner',password)]);
  assert.deepEqual(results.slice(0,3).map(r => r.reason.status),[401,401,429]);
  assert.equal(results[3].status,'fulfilled');
  const deadline = key => f.db().prepare('SELECT expires_at FROM admin_login_limit WHERE scope=?').get(key).expires_at;
  assert.equal(deadline('peer:127.0.0.1'),now + 36000);
  assert.equal(deadline('server'),now + 18000);
  f.db().prepare("UPDATE admin_login_limit SET expires_at=? WHERE scope='peer:127.0.0.1'").run(now + 900000);
  await assert.rejects(enter('::ffff:127.0.0.1','owner',password),e => e.status===429 && e.retryAt===now+18000);
  await enter('::1','owner',password);
  f.db().prepare("UPDATE admin_login_limit SET expires_at=? WHERE scope='server'").run(now + 900000);
  await assert.rejects(enter('::1','owner',password),e => e.status===429 && e.retryAt===now+6000);
});

test('expired escalation and orphan login histories are cleared, CLI resets live escalation and revokes sessions', async t => {
  const f = await fixture(t);
  const session = (await f.login()).session;
  const now = (await f.api('/accounts',{session})).serverTime;
  const insert = f.db().prepare('INSERT INTO admin_login_lockout(scope,block_count,updated_at) VALUES (?,3,?)');
  insert.run('login:owner', now);
  insert.run('login:orphan', now);
  f.advance(24 * hour + 1);
  await f.api('/auth/login',{method:'POST',status:401,body:{login:'owner',password:replacement}});
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_login_lockout').get().n,0);
  insert.run('login:owner', now+24*hour);
  await manageLocalAdministrator(f.db(),'recover',{login:'owner',displayName:'Owner',password:replacement,expectedId:1});
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_login_lockout').get().n,0);
  await f.api('/auth/session',{session,status:401});
  await f.login('owner',replacement);
});

test('built-in grants converge, custom roles, current sessions and history survive repeated migration', async t => {
  const f = await fixture(t), db = f.db();
  const session = (await f.login()).session;
  const user = await f.operator(session);
  const operator = (await f.login(user.login)).session;
  db.exec("DELETE FROM admin_role_permission WHERE role_id='administrator' AND permission_id='photos.manage'; INSERT INTO admin_role_permission VALUES('operator','sync.run'); INSERT INTO admin_role VALUES ('custom','Custom'); INSERT INTO admin_role_permission VALUES('custom','sync.run')");
  const history = db.prepare('SELECT * FROM admin_operation ORDER BY id').all();
  migrateAccess(db); migrateAccess(db);
  assert((await f.api('/auth/session',{session})).permissions.includes('photos.manage'));
  assert(!(await f.api('/auth/session',{session:operator})).permissions.includes('sync.run'));
  assert.equal(db.prepare("SELECT permission_id FROM admin_role_permission WHERE role_id='custom'").get().permission_id,'sync.run');
  assert.deepEqual(db.prepare('SELECT * FROM admin_operation ORDER BY id').all(),history);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('recovery requires the same target as the CLI confirmation', async t => {
  const f = await fixture(t);
  await assert.rejects(manageLocalAdministrator(f.db(),'recover',{login:'owner',displayName:'Owner',password:replacement,expectedId:null}),{status:409});
  await f.login();
  await manageLocalAdministrator(f.db(),'recover',{login:'new-owner',displayName:'New',password:replacement,expectedId:null});
  await f.login('new-owner',replacement);
});

test('migration rolls back removal of the last account manager until confirmed local recovery', async t => {
  const f = await fixture(t), db = f.db();
  db.exec("UPDATE admin_user SET role_id='operator'; INSERT INTO admin_role_permission VALUES ('operator','accounts.manage')");
  assert.throws(() => migrateAccess(db), /admin:recover/);
  const canManage = () => db.prepare("SELECT count(*) n FROM admin_role_permission WHERE role_id='operator' AND permission_id='accounts.manage'").get().n;
  assert.equal(canManage(),1);
  migrateAccess(db, { preparingRecovery:true });
  assert.equal(canManage(),1);
  await manageLocalAdministrator(db,'recover',{login:'owner',displayName:'Owner',password:replacement,expectedId:1});
  assert.equal(canManage(),0);
  const {session} = await f.login('owner',replacement);
  assert((await f.api('/auth/session',{session})).permissions.includes('accounts.manage'));
});

test('all administrative route families require a session for reads and mutations', async t => {
  const f = await fixture(t);
  const routes = {
    GET:['/dashboard','/products','/products/1','/stores','/catalog-facets','/history','/photo-groups','/photo-group-facets','/photo-groups/1','/products/1/photo','/photo-groups/1/photo','/sync/runs','/sync/runs/1','/accounts','/auth/session','/settings/system','/settings/schedule'],
    POST:['/auth/logout','/auth/password','/accounts','/accounts/1/unlock','/visibility','/sync/start'],
    PATCH:['/auth/profile','/accounts/1','/products/1'],
    PUT:['/settings/system','/settings/schedule','/photo-groups/1/photo'],
    DELETE:['/photo-groups/1/photo'],
  };
  for (const [method,paths] of Object.entries(routes)) {
    for (const path of paths) await f.api(path,{method,status:401});
  }
});

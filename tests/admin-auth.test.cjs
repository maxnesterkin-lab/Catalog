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
const snapshot = require('../source/data.json');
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
  f.advance(16 * 60000);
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
  await patch(user.id, { password: replacement }, otherAdmin);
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

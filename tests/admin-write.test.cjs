'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { open, migrate, save, saveFull, load } = require('../src/db.cjs');
const { migrateAdmin } = require('../src/admin-overrides.cjs');
const { createAdminHandler } = require('../src/admin-api.cjs');
const { cache, createServer } = require('../src/server.cjs');

const source = path.resolve(__dirname, '../source');
const directory = path.resolve(__dirname, '../admin');
const snapshot = require('./private-fixture.cjs').data;
const products = data => data.categories.flatMap(category => category.items).flatMap(group => group.flavors);

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'admin-write-'));
  const file = path.join(root, 'catalog.sqlite');
  let db, server, origin, cookie;
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    db?.close();
    db = null;
  }
  async function start() {
    db = open(file);
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='catalog_meta'").get()) {
      migrate(db);
      save(db, snapshot);
    }
    migrateAdmin(db);
    const session = require('./admin-session-fixture.cjs').testSession(db);
    cookie = session.cookie;
    const admin = await createAdminHandler({ db, source, directory, writable: true, auth: session.auth });
    server = await createServer({ source, getCatalog: cache(db, 0, admin.readCatalog, admin.catalogRevision), admin });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  t.after(async () => { await stop(); await fs.rm(root, { force: true, recursive: true }); });
  await start();
  async function request(route, { method = 'GET', data, status = 200, headers } = {}) {
    const res = await fetch(origin + route, {
      method, headers: { Cookie: cookie, ...(headers ?? (data === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' })) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const body = await res.json();
    assert.equal(res.status, status, JSON.stringify(body));
    return body;
  }
  const api = (route, options) => request('/api/admin/v1' + route, options);
  return {
    api, db: () => db, file,
    photoRequest: (id, method = 'GET', version, contents, type, scope = 'products') => fetch(origin + '/api/admin/v1/' + scope + '/' + id + '/photo', {
      method, headers: { Cookie: cookie, ...(version ? { Origin: origin, 'X-Catalog-Version': version } : {}),
        ...(type ? { 'Content-Type': type } : {}) },
      body: contents,
    }),
    restart: async () => { await stop(); await start(); },
    catalog: () => request('/data.json'),
    product: id => api('/products/' + id),
    edit: (id, version, fields, status) => api('/products/' + id, { method: 'PATCH', data: { version, ...fields }, status }),
    visibility: (version, target, ids, hidden, status) => api('/visibility', { method: 'POST', data: { version, target, ids, hidden }, status }),
  };
}

test('product edits are grouped, persisted, and reset per field without touching the imported values', async t => {
  const f = await fixture(t);
  const original = products(snapshot).find(item => item.name !== item.sourceName);
  const id = String(original.id);
  const initial = await f.product(id);
  assert.equal(initial.stocks.length, 11);
  const { categories } = await f.api('/catalog-facets');
  const to = categories.find(category => category !== initial.category && category === 'Батарейки') ??
    categories.find(category => category !== initial.category);
  const changes = { name: 'Ручное название', category: to, brand: 'Тестовый бренд', line: 'Линейка 0.2', taste: 'Ананас' };
  const mutation = await f.edit(id, initial.version, { changes });
  assert.equal(mutation.changed, 5);
  assert.equal(mutation.operationId, 1);
  assert.equal((await f.edit(id, mutation.version, { changes })).operationId, null);
  const history = await f.api('/history');
  assert.equal(history.total, 1);
  assert.equal(history.items[0].id, mutation.operationId);
  assert.match(history.items[0].happenedAt, /T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  for (const change of history.items[0].changes) {
    assert.equal(change.before, initial[change.field]);
    assert.equal(change.after, changes[change.field]);
    assert.equal(change.productId, id);
  }
  const query = new URLSearchParams({ q: changes.taste, category: to, brand: changes.brand, line: changes.line });
  assert.deepEqual((await f.api('/products?' + query)).items.map(item => item.id), [id]);
  const facets = await f.api('/catalog-facets');
  assert(facets.combinations.some(item => item.category === to && item.brand === changes.brand && item.line === changes.line));
  assert.equal(products(load(f.db()).data).find(item => String(item.id) === id).sourceName, original.sourceName);
  const projected = await f.catalog();
  assert(products(projected).some(item => String(item.id) === id && item.name === changes.name && item.baseName === original.name && item.adminTaste === changes.taste));
  await f.restart();
  assert.equal((await f.product(id)).name, changes.name);
  assert.equal((await f.api('/history')).total, 1);
  const partial = await f.edit(id, mutation.version, { reset: ['name'] });
  const partlyReset = await f.product(id);
  assert.equal(partlyReset.name, initial.name);
  assert.equal(partlyReset.brand, changes.brand);
  await f.edit(id, partial.version, { reset: 'all' });
  assert.deepEqual((await f.product(id)).overrides, {});
  assert.equal((await f.api('/history')).total, 3);
});

test('bulk visibility applies to storefront, keeps individual edits, and records each operation once', async t => {
  const f = await fixture(t);
  const id = String(products(snapshot)[0].id);
  const item = await f.product(id);
  const secondId = String(products(snapshot)[1].id);
  const edited = await f.edit(id, item.version, { changes: { name: 'Локальная правка' } });
  const hidden = await f.visibility(edited.version, 'products', [id, secondId, id], true);
  assert.equal(hidden.changed, 2);
  assert.equal((await f.api('/products?visibility=individual')).total, 2);
  assert(!products(await f.catalog()).some(product => String(product.id) === id));
  const another = (await f.api('/catalog-facets')).categories.find(c => c !== item.category);
  const categories = await f.visibility(hidden.version, 'categories', [item.category, another], true);
  await f.visibility(categories.version, 'products', [secondId], false);
  assert.equal((await f.product(secondId)).categoryHidden, true);
  const version = (await f.product(id)).version;
  await f.visibility(version, 'categories', [item.category, another], false);
  assert.equal((await f.product(id)).name, 'Локальная правка');
  assert.equal((await f.product(id)).individuallyHidden, true);
  assert.equal((await f.product(secondId)).hidden, false);
  assert.equal((await f.api('/history')).total, 5);
});

test('independent migration and repeat import preserve overrides, history and SQLite integrity', async t => {
  const f = await fixture(t);
  const id = String(products(snapshot)[10].id);
  const item = await f.product(id);
  await f.edit(id, item.version, { changes: { name: 'Не перезаписывать' } });
  const replacement = structuredClone(snapshot);
  const sourceItem = products(replacement).find(product => String(product.id) === id);
  sourceItem.sourceName = 'Новое исходное имя';
  sourceItem.name = 'Новое базовое имя';
  save(f.db(), replacement);
  migrateAdmin(f.db());
  assert.equal((await f.product(id)).name, 'Не перезаписывать');
  assert.equal((await f.product(id)).sourceName, 'Новое исходное имя');
  assert.equal((await f.api('/history')).total, 1);
  assert.equal(f.db().prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db().prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(f.db().prepare('SELECT count(*) n FROM catalog_product').get().n, 6114);
  assert.equal(f.db().prepare('SELECT count(*) n FROM catalog_stock').get().n, 67254);
});

test('write validation, version conflicts and failed audit insertion leave SQLite unchanged', async t => {
  const f = await fixture(t);
  const id = String(products(snapshot)[0].id);
  const item = await f.product(id);
  const url = '/products/' + id;
  await f.api(url, { method: 'PATCH', data: { version: item.version }, headers: { Origin: 'https://other.invalid' }, status: 403 });
  await f.api(url, { method: 'PATCH', data: { version: item.version }, headers: { 'Content-Type': 'application/json' }, status: 403 });
  await f.edit(id, item.version, { changes: { price: 99.5 } }, 400);
  await f.edit(id, item.version, { reset: ['price'] }, 400);
  await f.edit(id, item.version, { changes: { name: '  ' } }, 400);
  await f.edit(id, item.version, { changes: { category: 'Несуществующая категория' } }, 400);
  await f.edit(id, '0:0', { changes: { name: 'Устаревшая версия' } }, 409);
  await f.visibility(item.version, 'products', [id, 'missing-id'], true, 404);
  f.db().exec("CREATE TRIGGER reject_audit BEFORE INSERT ON admin_operation BEGIN SELECT RAISE(ABORT, 'test only'); END");
  await f.edit(id, item.version, { changes: { name: 'Изменение не сохранится' } }, 503);
  assert.deepEqual((await f.product(id)).overrides, {});
  assert.equal((await f.product(id)).version, item.version);
  assert.equal((await f.product(id)).price, item.price);
  assert.equal((await f.api('/history')).total, 0);
});

test('history interprets calendar dates in Moscow and filters and paginates operations', async t => {
  const f = await fixture(t);
  const add = f.db().prepare("INSERT INTO admin_operation(happened_at, kind, changes) VALUES (?, 'product', '[]')");
  for (const time of ['2026-11-29T20:59:59.999Z', '2026-11-29T21:00:00.000Z',
    '2026-11-30T20:59:59.999Z', '2026-11-30T21:00:00.000Z']) add.run(time);
  const query = '/history?from=2026-11-30&to=2026-11-30&limit=1';
  const recent = await f.api(query);
  assert.equal(recent.total, 2);
  assert.equal(recent.items[0].id, 3);
  assert.equal((await f.api(query + '&page=2')).items[0].id, 2);
  await f.api('/history?from=2026-11-31', { status: 400 });
  await f.api('/history?from=2026-12-01&to=2026-11-30', { status: 400 });
});

test('stock diagnostics and existing reserve price survive presentation; price failures are flagged by ID', async t => {
  const f = await fixture(t);
  const flat = products(snapshot);
  const negative = flat.find(item => item.stockStatus.includes('negative'));
  const id = String(negative.id);
  const index = negative.stockStatus.indexOf('negative');
  const item = await f.product(id);
  assert.equal(item.stocks[index].quantity, negative.negativeBalances[index]);
  assert.equal(item.stocks[index].status, 'negative');
  const fallback = flat.find(item => item.priceStatus === 'manual_fallback');
  const fallbackItem = await f.product(fallback.id);
  assert.equal(fallbackItem.priceStatus, 'manual_fallback');
  assert.equal(fallbackItem.price, fallback.price);
  f.db().prepare("INSERT INTO catalog_sync_log(mode, outcome, detail) VALUES ('full', 'failed', ?)")
    .run(JSON.stringify({ error: 'No confirmed price available for ID(s): ' + id }));
  const withError = await f.product(id);
  assert.equal(withError.priceStatus, item.priceStatus);
  assert.equal(withError.priceError, true);
  assert.deepEqual((await f.api('/products?priceStatus=error')).items.map(product => product.id), [id]);
});

test('mixed stock 14407, exact positive balance and store-specific statuses', async t => {
  const f = await fixture(t);
  const initial = await f.product('14407');
  assert.equal(initial.stocks[0].quantity, null);
  const list = await f.api('/products?q=14407');
  assert.equal(list.items[0].availability, 'available');
  assert.equal(list.items[0].hasNegativeStock, true);
  const baumana = await f.api('/products?q=14407&store=' + initial.stocks[0].storeId);
  assert.equal(baumana.items[0].storeStock.status, 'available');
  assert.equal(baumana.items[0].hasNegativeStock, false);
  const negative = await f.api('/products?q=14407&availability=negative&store=' + initial.stocks[4].storeId);
  assert.equal(negative.items[0].storeStock.quantity, -1);
  const previous = load(f.db()).data;
  const next = structuredClone(previous);
  const product = products(next).find(item => String(item.id) === '14407');
  product.stockQuantities = product.stockStatus.map(status => status === 'available' ? 7 : 0);
  save(f.db(), next, previous);
  await f.restart();
  assert.equal((await f.product('14407')).stocks[0].quantity, 7);
});

test('taxonomy retains devices and separates existing series in other categories', async t => {
  const f = await fixture(t);
  const facets = await f.api('/catalog-facets');
  const smoant = facets.combinations.filter(x => x.category === 'Системы и устройства' && x.brand === 'SMOANT');
  assert.deepEqual(new Set(smoant.map(x => x.line)), new Set(['KNIGHT', 'LEVIN', 'PASITO']));
  const podgonki = facets.combinations.filter(x => x.category === 'Ароматизаторы' && x.brand === 'ПОДГОНКИ');
  assert.deepEqual(new Set(podgonki.map(x => x.line)), new Set(['13ML', 'Tobacco 13ML']));
  assert(facets.combinations.some(x => x.category === 'Жидкости' && x.brand === 'RICK AND MORTY'));
  assert(facets.combinations.some(x => x.category === 'Батарейки' && x.brand === null));
});

test('stop-list includes category-only and double reasons and archives indirectly affected IDs', async t => {
  const f = await fixture(t);
  const id = '14407';
  const item = await f.product(id);
  const individually = await f.visibility(item.version, 'products', [id], true);
  const category = await f.visibility(individually.version, 'categories', [item.category], true);
  const both = await f.api('/products?q=14407&visibility=both');
  assert.equal(both.total, 1);
  assert.equal(both.items[0].individuallyHidden, true);
  assert.equal(both.items[0].categoryHidden, true);
  const last = (await f.api('/history')).items[0].changes[0];
  assert(last.affectedProducts.length > 10);
  assert(!last.affectedProducts.some(p => p.productId === id));
  const restored = await f.visibility(category.version, 'products', [id], false);
  assert.equal((await f.api('/products?q=14407&visibility=category')).total, 1);
  assert.equal((await f.api('/products?q=14407&visibility=individual')).total, 0);
  await f.visibility(restored.version, 'categories', [item.category], false);
  assert.equal((await f.api('/products?q=14407&visibility=hidden')).total, 0);
});

test('photo validates decoded content, compresses, preserves ID bindings and audits replace/delete', async t => {
  const sharp = require('sharp');
  const f = await fixture(t);
  const id = '14407';
  const original = await f.product(id);
  const groupRequest = (method, version, contents, type) => f.photoRequest(original.photoGroupId, method, version, contents, type, 'photo-groups');
  assert.equal((await f.photoRequest(id, 'PUT', original.version, Buffer.from('old-route'), 'image/jpeg')).status, 405);
  const makePhoto = color => sharp({ create: { width: 1400, height: 900, channels: 3, background: color } }).jpeg().toBuffer();
  const red = await makePhoto('red');
  const blue = await makePhoto('blue');
  const malformed = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('fake')]);
  assert.equal((await groupRequest('PUT', original.version, Buffer.from('<svg></svg>'), 'image/svg+xml')).status, 415);
  assert.equal((await groupRequest('PUT', original.version, red, 'image/png')).status, 400);
  assert.equal((await groupRequest('PUT', original.version, malformed, 'image/jpeg')).status, 400);
  assert.equal((await groupRequest('PUT', original.version, Buffer.alloc(8 * 1024 * 1024 + 1), 'image/jpeg')).status, 413);
  assert.equal((await groupRequest('PUT', '0:0', red, 'image/jpeg')).status, 409);
  assert.equal((await groupRequest('PUT', null, red, 'image/jpeg')).status, 403);
  const upload = await groupRequest('PUT', original.version, red, 'image/jpeg');
  assert.equal(upload.status, 200);
  const first = await upload.json();
  assert.match(first.photoUrl, /\?v=[a-f0-9]{64}$/);
  const response = await f.photoRequest(id);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  const image = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.equal(image.format, 'webp');
  assert.equal(image.width, 900);
  assert(image.height <= 900);
  assert.equal((await f.photoRequest(id, 'HEAD')).headers.get('content-type'), 'image/webp');
  assert.equal((await (await groupRequest('PUT', first.version, red, 'image/jpeg')).json()).changed, 0);
  assert.equal(products(await f.catalog()).find(item => String(item.id) === id).photoUrl, first.photoUrl.replace('/api/admin/v1/photo-groups/', '/catalog/group-photos/').replace('/photo?', '?'));
  const replacement = await (await groupRequest('PUT', first.version, blue, 'image/jpeg')).json();
  assert.notEqual(replacement.photoUrl, first.photoUrl);
  await f.restart();
  assert.equal((await f.product(id)).photoUrl, replacement.photoUrl);
  const old = load(f.db()).data;
  const after = structuredClone(old);
  after.stockUpdated = '2026-12-01T10:00:00Z';
  saveFull(f.db(), after, old);
  save(f.db(), snapshot);
  const version = (await f.product(id)).version;
  const history = await f.api('/history');
  assert.deepEqual(history.items.map(op => op.kind), ['photo', 'photo']);
  assert.equal(history.items[0].changes[0].before, history.items[1].changes[0].after);
  f.db().exec("CREATE TRIGGER reject_photo_audit BEFORE INSERT ON admin_operation BEGIN SELECT RAISE(ABORT,'test only'); END");
  assert.equal((await groupRequest('DELETE', version)).status, 503);
  assert.equal((await f.product(id)).photoUrl, replacement.photoUrl);
  f.db().exec('DROP TRIGGER reject_photo_audit');
  assert.equal((await groupRequest('DELETE', version)).status, 200);
  assert.equal((await f.photoRequest(id)).status, 404);
  assert.equal((await f.api('/history')).items[0].changes[0].after, null);
  assert.equal(f.db().prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('photo migration keeps explicit existing 0.1 model bindings and skips existing overrides', async t => {
  const f = await fixture(t);
  const { promisify } = require('node:util');
  const run = promisify(require('node:child_process').execFile);
  const manifest = path.join(path.dirname(f.file), 'links.json');
  const bindings = { '8323': 'smoant--pasito-2.webp', '9180': 'smoant--pasito-2.webp' };
  const upload = async () => run(process.execPath, [path.resolve(source, '../src/import-admin-photos.cjs'), manifest],
    { env: { ...process.env, SQLITE_PATH: f.file, SOURCE_DIR: source } });
  await fs.writeFile(manifest, JSON.stringify(bindings));
  assert.equal(JSON.parse((await upload()).stdout).changed, 1);
  assert.equal(JSON.parse((await upload()).stdout).changed, 0);
  const a = await f.product('8323');
  const b = await f.product('9180');
  assert.equal(a.photoUrl.split('=').at(-1), b.photoUrl.split('=').at(-1));
  assert.equal((await f.api('/history')).items[0].changes.length, 1);
  assert.equal(a.photoUrl, b.photoUrl);
  await fs.writeFile(manifest, JSON.stringify({ '8323': '../else.webp' }));
  await assert.rejects(upload(), /Недопустимое имя/);
  assert.equal((await f.product('8323')).photoUrl, a.photoUrl);
});

test('one group photo is inherited by new SKUs and survives group rename without storing extra copies', async t => {
  const f = await fixture(t);
  const image = require('node:fs').readFileSync(path.join(source, 'assets/device-photos/smoant--pasito-2.webp'));
  const api = '/photo-groups';
  const group = (await f.api(api + '?q=DZEN&state=without')).items.find(entry => entry.name === 'Табак жевательный DZEN');
  assert.equal(group.count, 12);
  const initial = await f.api(api + '/' + group.id);
  const upload = await f.photoRequest(group.id, 'PUT', initial.version, image, 'image/webp', 'photo-groups');
  assert.equal(upload.status, 200);
  const { photoUrl } = await upload.json();
  assert.equal((await f.product('14407')).photoUrl, photoUrl);
  assert.equal((await f.product('14408')).photoUrl, photoUrl);
  assert.equal((await f.api(api + '?state=with')).total, 1);
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_photo_blob').get().n, 1);

  const data = load(f.db()).data;
  const raw = data.categories.flatMap(c => c.items).find(g => g.flavors.some(p => String(p.id) === '14407'));
  raw.name = 'Тестовое название коллекции';
  raw.flavors.push({ ...raw.flavors[0], id: 987654 });
  save(f.db(), data);
  await f.restart();
  const after = await f.api(api + '/' + group.id);
  assert.equal(after.name, raw.name);
  assert.equal(after.count, 13);
  assert.equal((await f.product('987654')).photoUrl, photoUrl);
  assert.equal(products(await f.catalog()).find(item => String(item.id) === '987654').photoUrl, photoUrl.replace('/api/admin/v1/photo-groups/', '/catalog/group-photos/').replace('/photo?', '?'));
  const remove = await f.photoRequest(group.id, 'DELETE', after.version, undefined, undefined, 'photo-groups');
  assert.equal(remove.status, 200);
  assert.equal((await f.product('14407')).photoUrl, null);
  assert.equal((await f.product('987654')).photoUrl, null);
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_photo_blob').get().n, 0);
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_photo_group').get().n, 1);
  assert.deepEqual((await f.api('/history')).items.map(op => op.changes[0].groupName), [raw.name, group.name]);
  assert.equal(f.db().prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db().prepare('PRAGMA foreign_key_check').all(), []);
});

test('legacy migration consolidates identical photos and keeps ambiguous or orphaned images', async t => {
  const f = await fixture(t);
  const db = f.db();
  const { preparePhoto } = require('../src/admin-photos.cjs');
  const get = name => preparePhoto(require('node:fs').readFileSync(path.join(source, 'assets/device-photos', name)), 'image/webp');
  const red = await get('smoant--pasito-2.webp');
  const blue = await get('smoant--pasito-3.webp');
  db.exec('DELETE FROM admin_photo_migration');
  const legacy = db.prepare('INSERT INTO admin_product_photo(product_id,digest,contents) VALUES (?,?,?)');
  for (const [id, photo] of [['8323', red], ['9180', red], ['14407', red], ['14408', blue], ['removed', red]]) {
    legacy.run(id, photo.digest, photo.contents);
  }
  await f.restart();
  const report = JSON.parse(f.db().prepare('SELECT report FROM admin_photo_migration').get().report);
  assert.equal(report.movedGroups, 1);
  assert.equal(report.movedProducts, 2);
  assert.equal(report.conflicts.length, 2);
  assert.equal((await f.photoRequest('8323')).status, 200);
  assert.equal((await f.product('8323')).photoUrl, (await f.product('9180')).photoUrl);
  assert.equal((await f.product('14407')).photoUrl, null);
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_product_photo').get().n, 3);
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_photo_blob').get().n, 1);
  await f.restart();
  assert.deepEqual(JSON.parse(f.db().prepare('SELECT report FROM admin_photo_migration').get().report), report);
});

test('group split uses no arbitrary attachment and preserves the image until the original group returns', async t => {
  const f = await fixture(t);
  const image = require('node:fs').readFileSync(path.join(source, 'assets/device-photos/smoant--pasito-2.webp'));
  const item = await f.product('14407');
  assert.equal((await f.photoRequest(item.photoGroupId, 'PUT', item.version, image, 'image/webp', 'photo-groups')).status, 200);
  const original = (await f.product(item.id)).photoUrl;
  const data = structuredClone(snapshot);
  const category = data.categories.find(c => c.items.some(g => g.flavors.some(p => String(p.id) === item.id)));
  const raw = category.items.find(g => g.flavors.some(p => String(p.id) === item.id));
  category.items.push({ ...raw, name: 'Тестовое разделение', flavors: raw.flavors.splice(0, 1) });
  save(f.db(), data);
  const [split] = (await f.api('/photo-groups?q=' + encodeURIComponent('Тестовое разделение'))).items;
  assert.equal(split.identityConflict, true);
  assert.equal(split.photoUrl, null);
  const version = (await f.product(item.id)).version;
  assert.equal((await f.photoRequest(split.id, 'PUT', version, image, 'image/webp', 'photo-groups')).status, 409);
  assert.equal(f.db().prepare('SELECT count(*) n FROM admin_photo_blob').get().n, 1);
  save(f.db(), snapshot);
  assert.equal((await f.product(item.id)).photoUrl, original);
});

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { open, migrate, save, load } = require('../src/db.cjs');
const { flatten } = require('../src/model.cjs');
const { client } = require('../src/saby-client.cjs');
const { synchronize } = require('../src/sync.cjs');
const { adminRevision, migrateAdmin, readOverrides, saveOperation } = require('../src/admin-overrides.cjs');
const { photoGroups, photoState } = require('../src/admin-photo-groups.cjs');
const { migrateAccess } = require('../src/admin-access.cjs');
const { createAuth, manageLocalAdministrator } = require('../src/admin-auth.cjs');
const { applyPhotos, preparePhoto, readPhoto } = require('../src/admin-photos.cjs');
const { WAREHOUSES, STORE_ORDER, withoutRetiredWarehouse } = require('../src/warehouses.cjs');

const engine = path.resolve(__dirname, '../engine');
const snapshot = require('./private-fixture.cjs').data;
const allowedWarehouseIds = [14403, 303, 14408, 14000, 16976, 14414, 293, 305, 11103, 309, 18095];
const fixtureCredentials = {
  SABY_APP_ID: 'offline-test',
  SABY_APP_SECRET: 'offline-test',
  SABY_SECRET_KEY: 'offline-test',
  SABY_BALANCE_DELAY_MS: '0',
  SABY_OTHER_DELAY_MS: '0',
};

const products = data => data.categories.flatMap(c => c.items.flatMap(g => g.flavors));
const response = (status, data) => new Response(JSON.stringify(data), { status });

function legacySnapshot() {
  const legacy = structuredClone(snapshot);
  legacy.stores.push('SI Орликовой');
  for (const product of products(legacy)) product.stockStatus.push('zero');
  return legacy;
}

async function testDatabase(t, data) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'alpha8-warehouse-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'catalog.sqlite');
  const db = open(file);
  try {
    migrate(db);
    save(db, data);
  } finally {
    db.close();
  }
  return file;
}

function readDatabase(file) {
  const db = open(file);
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    const { data, revision } = load(db);
    const stocks = db.prepare('SELECT COUNT(*) AS count FROM catalog_stock').get().count;
    const journal = db.prepare('SELECT mode,outcome FROM catalog_sync_log ORDER BY id').all();
    return { data, revision, stocks, journal };
  } finally {
    db.close();
  }
}

function queryValues(url, key) {
  return url.searchParams.getAll(key).flatMap(value =>
    value.startsWith('[') ? JSON.parse(value).map(String) : [value]);
}

function mockSaby(t, { failWarehouse = false } = {}) {
  const savedEnv = Object.fromEntries(Object.keys(fixtureCredentials).map(key => [key, process.env[key]]));
  Object.assign(process.env, fixtureCredentials);
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const catalog = products(snapshot);
  const byId = new Map(catalog.map(product => [String(product.id), product]));
  const warehouseScopes = new Map([...WAREHOUSES.values()].map((store, index) => [store.warehouseId, { ...store, index }]));
  const root = { id: 1, hierarchicalId: 1, name: 'Тестовый раздел', isParent: true };
  const cursorRows = [root, ...catalog.map((product, index) => ({
    id: product.id,
    hierarchicalId: index + 2,
    name: product.sourceName,
    cost: product.priceStatus === 'manual_fallback' ? null : product.price,
  }))];
  const trace = [];
  const failures = new Set();
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.href === 'https://online.sbis.ru/oauth/service/') return response(200, { token: 'offline-test-token' });
    assert.equal(url.origin, 'https://api.sbis.ru');
    const endpoint = url.pathname.replace(/^\/retail\//, '');
    if (endpoint === 'v2/nomenclature/list') {
      trace.push({ endpoint, status: 200 });
      if (url.searchParams.has('searchString') || url.searchParams.has('folder')) {
        return response(200, { nomenclatures: [], outcome: { hasMore: false } });
      }
      if (url.searchParams.get('order') !== 'after') {
        return response(200, { nomenclatures: [root], outcome: { hasMore: false } });
      }
      const start = Number(url.searchParams.get('position') ?? 0);
      const end = start + Number(url.searchParams.get('pageSize'));
      return response(200, {
        nomenclatures: cursorRows.slice(start, end),
        outcome: { hasMore: end < cursorRows.length },
      });
    }
    assert.equal(endpoint, 'nomenclature/balances', 'unexpected offline request');
    const ids = queryValues(url, 'nomenclatures');
    const [warehouseId] = queryValues(url, 'warehouses').map(Number);
    const scope = warehouseScopes.get(warehouseId);
    assert.ok(scope, 'request left the approved warehouse scope');
    assert.deepEqual(queryValues(url, 'companies'), [String(scope.companyId)]);
    const jsonParameters = url.searchParams.get('warehouses').startsWith('[');
    const request = { endpoint, warehouseId, size: ids.length, jsonParameters, status: 200 };
    trace.push(request);

    if (failWarehouse) return response(200, { balances: [], outcome: { hasMore: true } });
    // Trigger real retry, JSON parameter fallback, and batch splitting along the business path.
    const failure = warehouseId === allowedWarehouseIds[0] ? 429
      : warehouseId === allowedWarehouseIds[1] && !jsonParameters ? 422
      : warehouseId === allowedWarehouseIds[2] && ids.length === 500 ? 414 : null;
    if (failure && !failures.has(failure)) {
      failures.add(failure);
      request.status = failure;
      return response(failure, {});
    }

    const balances = ids.flatMap(id => {
      const item = byId.get(id);
      assert.ok(item, 'unexpected product ID in warehouse request');
      const status = item.stockStatus[scope.index];
      if (status === 'zero') return [];
      const balance = status === 'negative' ? item.negativeBalances[scope.index] : 2;
      return [{ nomenclature: id, balance }];
    });
    return response(200, balances);
  });
  return trace;
}

test('one shared catalogue of 11 approved warehouses and point IDs', () => {
  assert.deepEqual(STORE_ORDER, snapshot.stores);
  assert.deepEqual([...WAREHOUSES.values()].map(store => store.warehouseId), allowedWarehouseIds);
  assert.equal(new Set([...WAREHOUSES.values()].map(store => store.pointId)).size, 11);
  assert.ok(!WAREHOUSES.has('SI Орликовой'));
});

test('request transport rejects retired, missing, mixed and mismatched scope before login', async () => {
  const requests = [];
  const api = client(fixtureCredentials, async input => {
    requests.push(String(input));
    return typeof input === 'string' ? response(200, { token: 'offline-test-token' }) : response(200, []);
  });
  for (const scope of [
    {},
    { warehouses: [299], companies: [260] },
    { warehouses: '[299]', companies: '[260]' },
    { warehouses: ['[14403]', 299], companies: [249, 260] },
    { warehouses: [14403], companies: [260] },
    { warehouses: '[14403', companies: '[249]' },
    { warehouses: [14403], companies: [] },
  ]) {
    await assert.rejects(api.get('nomenclature/balances', scope), /Saby (balance request|scope parameter)/);
  }
  await assert.rejects(api.get('v2/nomenclature/list', { pointId: 403, withBalance: true }), /outside the allowed stores/);
  assert.equal(requests.length, 0);
  await api.get('nomenclature/balances', { warehouses: '[14403]', companies: '[249]', nomenclatures: '[1]' });
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[1]).searchParams.get('warehouses'), '[14403]');
});

test('legacy projection drops only the trailing warehouse and its indexed values', () => {
  const legacy = legacySnapshot();
  const active = products(legacy)[0];
  const negative = products(legacy)[1];
  active.stockStatus[11] = 'available';
  active.stores.push(11);
  active.stockQuantities = active.stockStatus.map(status => status === 'available' ? 2 : 0);
  active.storePrices = { 0: { price: 123 }, 11: { price: 999 } };
  negative.stockStatus[11] = 'negative';
  negative.negativeBalances = { ...negative.negativeBalances, 11: -8 };

  const result = withoutRetiredWarehouse(legacy);
  flatten(result);
  assert.deepEqual(result.stores, snapshot.stores);
  assert.equal(legacy.stores.length, 12);
  const [kept, keptNegative] = products(result);
  assert.deepEqual(kept.stores, products(snapshot)[0].stores);
  assert.equal(kept.stockQuantities.length, 11);
  assert.deepEqual(kept.storePrices, { 0: { price: 123 } });
  assert.equal(keptNegative.negativeBalances?.[11], undefined);
  assert.equal(negative.negativeBalances[11], -8);
});

for (const [mode, initial] of [['stock', legacySnapshot], ['full', () => snapshot]]) {
  test('offline ' + mode + ' preserves all 6114 products and excludes warehouse 299', async t => {
    const file = await testDatabase(t, initial());
    const trace = mockSaby(t);
    const result = await synchronize(file, mode, engine);
    const balances = trace.filter(request => request.endpoint === 'nomenclature/balances');
    const read = readDatabase(file);

    assert.deepEqual([...new Set(balances.map(request => request.warehouseId))], allowedWarehouseIds);
    assert.ok(balances.every(request => request.warehouseId !== 299));
    for (const status of [429, 422, 414]) assert.equal(balances.filter(request => request.status === status).length, 1);
    assert.ok(balances.some(request => request.jsonParameters && request.status === 200));
    assert.equal(balances.filter(request => request.warehouseId === allowedWarehouseIds[2] && request.size === 250).length, 2);
    assert.ok((mode === 'stock' ? result.stats : result.stock.stats).every(store =>
      store.sampled === 50 && store.sampleDifferences === 0 && store.unknown === 0));

    assert.deepEqual(read.data.stores, snapshot.stores);
    assert.equal(read.stocks, 67254);
    const selectedFields = data => products(data).map(({ id, name, price, priceStatus, stockStatus, negativeBalances }) =>
      ({ id: String(id), name, price, priceStatus, stockStatus, negativeBalances }));
    assert.equal(products(read.data).length, 6114);
    assert.deepEqual(selectedFields(read.data), selectedFields(snapshot));
    assert.equal(read.revision, 2);
    assert.equal(read.journal.length, 1);
    assert.equal(read.journal[0].mode, mode);
    assert.equal(read.journal[0].outcome, 'success');
    t.diagnostic(JSON.stringify({
      mode, stores: allowedWarehouseIds.length, balanceRequests: balances.length, requestsTo299: 0,
      retry429: 1, jsonFallback422: 1, split414: 1, products: 6114, rows: read.stocks, integrity: 'ok',
    }));
  });
}

test('failed first sync on legacy database preserves original topology and revision', async t => {
  const legacy = legacySnapshot();
  const file = await testDatabase(t, legacy);
  const trace = mockSaby(t, { failWarehouse: true });
  await assert.rejects(synchronize(file, 'stock', engine), /Incomplete warehouse balance response/);
  const read = readDatabase(file);
  assert.deepEqual(read.data, legacy);
  assert.equal(read.revision, 1);
  assert.equal(read.journal.length, 1);
  assert.equal(read.journal[0].outcome, 'failed');
  assert.deepEqual(trace.map(request => request.warehouseId), [allowedWarehouseIds[0]]);
});

test('accounts, sessions, manual fields, stop-list, photos and history survive stock and full with Saby mocked', async t => {
  const file = await testDatabase(t, snapshot);
  const original = products(snapshot)[0];
  const id = String(original.id);
  const category = snapshot.categories[0].name;
  const image = await fs.readFile(path.join(__dirname, '../source/assets/device-photos/smoant--pasito-2.webp'));
  const photo = await preparePhoto(image, 'image/webp');
  const fixture = open(file);
  let cookie;
  let ownerId;
  try {
    migrateAdmin(fixture);
    migrateAccess(fixture);
    const password = 'example warehouse fixture password';
    ownerId = await manageLocalAdministrator(fixture, 'init', { login: 'sample-owner', displayName: 'Админ теста', password });
    cookie = (await createAuth(fixture).login({ login: 'sample-owner', password }, { headers: {}, socket: {} })).split(';')[0];
    const item = { id, name: original.name, category, individuallyHidden: false, overrides: {} };
    const view = { version: '1:0', byId: new Map([[id, item]]), facets: { categories: [category] }, hiddenCategories: [] };
    const edit = saveOperation(fixture, view, 'product', { version: view.version, changes: { name: 'Ручное имя' } }, id);
    view.version = edit.version;
    item.overrides.name = 'Ручное имя';
    const hide = saveOperation(fixture, view, 'visibility', { version: view.version, target: 'products', ids: [id], hidden: true });
    view.version = hide.version;
    const hideCategory = saveOperation(fixture, view, 'visibility', { version: view.version, target: 'categories', ids: [category], hidden: true });
    const group = photoGroups(snapshot).byProduct.get(id);
    applyPhotos(fixture, hideCategory.version, [{ group, photo }]);
  } finally {
    fixture.close();
  }
  const trace = mockSaby(t);
  for (const mode of ['stock', 'full']) {
    const start = trace.length;
    await synchronize(file, mode, engine);
    const requests = trace.slice(start).filter(request => request.endpoint === 'nomenclature/balances');
    assert.deepEqual(new Set(requests.map(request => request.warehouseId)), new Set(allowedWarehouseIds));
    assert(!requests.some(request => request.warehouseId === 299));
    const { data, stocks } = readDatabase(file);
    assert.equal(products(data).length, 6114);
    assert.equal(stocks, 67254);
    const raw = products(data).find(product => String(product.id) === id);
    assert.equal(raw.sourceName, original.sourceName);
    assert.equal(raw.name, original.name);
    assert.equal(raw.price, original.price);
    const db = open(file);
    try {
      assert.deepEqual(readOverrides(db).products.get(id), { name: 'Ручное имя', hidden: true });
      assert.deepEqual([...readOverrides(db).categories], [category]);
      const group = photoGroups(data, photoState(db)).byProduct.get(id);
      assert.equal(group.digest, photo.digest);
      assert.deepEqual(Buffer.from(readPhoto(db, group.id)), photo.contents);
      assert.equal(adminRevision(db), 4);
      assert.equal(db.prepare('SELECT count(*) n FROM admin_operation').get().n, 5);
      assert.equal(createAuth(db).session({ cookie }).id, ownerId);
    } finally {
      db.close();
    }
    t.diagnostic(JSON.stringify({ mode, requests: requests.length, warehouses: allowedWarehouseIds.length, requestsTo299: 0,
      products: 6114, stockRows: stocks, adminOperations: 5, integrity: 'ok' }));
  }
});

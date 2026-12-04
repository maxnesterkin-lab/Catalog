'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { open, migrate, save } = require('../src/db.cjs');
const { createServer, cache } = require('../src/server.cjs');
const { createAdminHandler } = require('../src/admin-api.cjs');
const source = path.resolve(__dirname, '../source');
const directory = path.resolve(__dirname, '../admin');
const snapshot = require('./private-fixture.cjs').data;
const { testSession } = require('./admin-session-fixture.cjs');
let cookie;
function fetch(url, options = {}) {
  return globalThis.fetch(url, { ...options, headers: { Cookie: cookie, ...(options.method ? { Origin: new URL(url).origin } : {}), ...options.headers } });
}
let root, db, writable, file, server, base;

test.before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'sever-admin-api-'));
  file = path.join(root, 'catalog.sqlite');
  writable = open(file);
  migrate(writable);
  save(writable, snapshot);
  const insert = writable.prepare('INSERT INTO catalog_sync_log(mode,started_at,ended_at,outcome,detail) VALUES (?,?,?,?,?)');
  insert.run('stock', '2026-11-29 20:59:59', '2026-11-29 21:00:11', 'success', JSON.stringify({
    elapsedMs: 11460, metrics: { requests: 154, retries: 0 }, stats: [
      { store: 'Баумана', requests: 14, positive: 870, negative: 1, unknown: 0, sampled: 50, sampleDifferences: 0 },
    ],
  }));
  insert.run('full', '2026-11-29 21:00:00', '2026-11-29 21:00:23', 'success', JSON.stringify({
    elapsedMs: 22970, requests: 164, positions: 6114, price: { confirmed: 5991, retained: [{}], manual: [{}], errors: [{}], blocking: [], seconds: 8 },
    stock: { seconds: 12, stats: [] }, assortment: { unknown: 6, added: [], deferred: [{}] },
    private: 'not-for-api',
  }));
  insert.run('full', '2026-11-30 08:00:00', '2026-11-30 08:00:01', 'failed', JSON.stringify({ error: 'raw credentials not exposed' }));
  db = open(file);
  const session = testSession(db);
  cookie = session.cookie;
  server = await createServer({ source, getCatalog: cache(db), admin: await createAdminHandler({ db, directory, auth: session.auth }) });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port;
});

test.after(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  db?.close();
  writable?.close();
  if (root) await fs.rm(root, { recursive: true, force: true });
});

async function get(resource, query) {
  const response = await fetch(base + '/api/admin/v1' + resource + (query ? '?' + new URLSearchParams(query) : ''));
  assert.equal(response.status, 200, resource);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

test('admin routes require local direct access, deny writes and serve the approved UI', async () => {
  const page = await fetch(base + '/admin/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /Тестовая SQLite/);
  assert.equal((await fetch(base + '/admin/app.js')).status, 200);
  const head = await fetch(base + '/api/admin/v1/stores', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const before = writable.prepare('SELECT revision FROM catalog_meta').get().revision;
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    const response = await fetch(base + '/api/admin/v1/products', { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  }
  for (const headers of [
    { host: 'example.com' }, { 'x-forwarded-host': '127.0.0.1' },
    { origin: 'https://example.com' }, { 'sec-fetch-site': 'cross-site' },
  ]) {
    const status = await new Promise((resolve, reject) => {
      const request = http.get(base + '/api/admin/v1/stores', { headers }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
    });
    assert.equal(status, 403, Object.keys(headers)[0]);
  }
  assert.equal((await fetch(base + '/admin/.env')).status, 404);
  assert.equal(writable.prepare('SELECT revision FROM catalog_meta').get().revision, before);
});

test('product API searches, filters by facets/store/stock/price, and paginates deterministically', async () => {
  const { items: stores } = await get('/stores');
  const facets = await get('/catalog-facets');
  assert.equal(stores.length, 11);
  assert(!stores.some(store => /орликов/i.test(store.name)));
  assert.equal(facets.categories.length, 10);
  assert.ok(!facets.categories.includes('Бустеры'));
  assert(facets.brands.includes('ASPIRE / BRUSKO'));
  assert(facets.lines.includes('MINICAN'));
  const first = await get('/products', { limit: 10 });
  const second = await get('/products', { limit: 10, page: 2 });
  assert.equal(first.total, 6108);
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 10);
  assert(!second.items.some(item => first.items.some(other => other.id === item.id)));
  assert.equal((await get('/products', { q: 'несуществующий запрос' })).total, 0);
  const search = await get('/products', { q: 'aSpIrE', category: 'Системы и устройства', brand: 'ASPIRE / BRUSKO', line: 'MINICAN' });
  assert(search.total > 0 && search.items.every(item => item.line === 'MINICAN'));
  const stock = await get('/products', { store: stores[0].id, availability: 'available' });
  assert(stock.total > 0 && stock.items.every(item => item.storeStock.status === 'available'));
  const price = await get('/products', { priceStatus: 'attention' });
  assert.equal(price.total, 1);
  assert.equal(price.items[0].priceStatus, 'manual_fallback');
  for (const url of ['?page=0', '?limit=101', '?availability=wrong', '?store=299']) {
    assert.equal((await fetch(base + '/api/admin/v1/products' + url)).status, 400);
  }
  assert.equal((await fetch(base + '/api/admin/v1/products/%E0%A4%A')).status, 400);
  assert.equal((await fetch(base + '/api/admin/v1/products/not-found')).status, 404);
});

test('product details and dashboard reflect read-only SQLite without inventing quantities', async () => {
  const item = await get('/products/10292');
  assert.equal(item.id, '10292');
  assert.equal(item.price, 60);
  assert.equal(item.priceStatus, 'confirmed');
  assert.equal(item.priceConfirmedAt, null);
  assert.equal(item.stocks.length, 11);
  assert(item.stocks.some(stock => stock.status === 'negative' && stock.quantity === -2));
  assert(item.stocks.some(stock => stock.status === 'available' && stock.quantity === null));
  assert(item.stocks.some(stock => stock.status === 'zero' && stock.quantity === 0));
  const view = await get('/dashboard');
  assert.equal(view.totals.products, 6114);
  assert.equal(view.totals.stockRows, 67254);
  assert.equal(view.totals.negativeStocks, 111);
  assert.equal(view.totals.priceStatuses.confirmed, 6113);
  assert.equal(view.runs.length, 3);
  assert(view.stores.every(store => store.available + store.zero + store.negative + store.unknown === 6114));
});

test('journal reads actual outcomes, stores, measures and Moscow date boundaries without exposing raw errors', async () => {
  const beforeMidnight = await get('/sync/runs', { from: '2026-11-29', to: '2026-11-29' });
  assert.equal(beforeMidnight.total, 1);
  assert.equal(beforeMidnight.items[0].mode, 'stock');
  assert.equal(beforeMidnight.items[0].durationMs, 11460);
  assert.equal(beforeMidnight.items[0].stores[0].requests, 14);
  const full = await get('/sync/runs', { from: '2026-11-30', outcome: 'success', mode: 'full', limit: 1 });
  assert.equal(full.total, 1);
  const run = await get('/sync/runs/' + full.items[0].id);
  assert.equal(run.durationMs, 22970);
  assert.equal(run.prices.confirmed, 5991);
  assert.equal(run.warnings, 3);
  assert(!JSON.stringify(run).includes('not-for-api'));
  const failed = (await get('/sync/runs', { outcome: 'failed' })).items[0];
  assert.equal(failed.outcome, 'failed');
  assert(!failed.error.includes('credentials'));
  assert.equal((await fetch(base + '/api/admin/v1/sync/runs?from=2026-02-31')).status, 400);
  assert.equal((await fetch(base + '/api/admin/v1/sync/runs/111111')).status, 404);
});

test('admin remains disabled on the default storefront server and handles unavailable SQLite', async () => {
  const unavailable = open(':memory:');
  migrate(unavailable);
  save(unavailable, snapshot);
  const brokenSession = testSession(unavailable);
  unavailable.exec('DELETE FROM catalog_meta');
  const normal = await createServer({ source, getCatalog: cache(db) });
  const optedIn = await createServer({ source, getCatalog: cache(db), admin: await createAdminHandler({ db: unavailable, directory, auth: brokenSession.auth }) });
  try {
    for (const instance of [normal, optedIn]) {
      await new Promise((resolve, reject) => { instance.once('error', reject); instance.listen(0, '127.0.0.1', resolve); });
    }
    assert.equal((await fetch('http://127.0.0.1:' + normal.address().port + '/admin/')).status, 404);
    const response = await fetch('http://127.0.0.1:' + optedIn.address().port + '/api/admin/v1/products', { headers: { Cookie: brokenSession.cookie } });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /SQLite/);
  } finally {
    for (const instance of [normal, optedIn]) {
      if (instance.listening) await new Promise(resolve => instance.close(resolve));
    }
    unavailable.close();
  }
});

test('catalog projection refreshes when the existing core revision changes', async () => {
  const before = await get('/products/10292');
  const following = structuredClone(snapshot);
  following.categories.flatMap(category => category.items).flatMap(group => group.flavors)
    .find(item => item.id === '10292').price = before.price + 1;
  save(writable, following);
  assert.equal((await get('/products/10292')).price, before.price + 1);
  assert.equal((await get('/dashboard')).revision, 2);
});

'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { load, revision } = require('./db.cjs');
const { WAREHOUSES } = require('./warehouses.cjs');

const apiPrefix = '/api/admin/v1';
const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const statuses = new Set(['confirmed', 'retained_confirmed', 'manual_fallback']);
const normalized = value => String(value ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е');
const asText = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const number = value => Number.isFinite(value) ? value : null;
const listLength = value => Array.isArray(value) ? value.length : null;
const sortNames = values => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
const groupAvailability = stocks => stocks.some(stock => stock.status === 'available') ? 'available'
  : stocks.some(stock => stock.status === 'unknown') ? 'unknown' : 'unavailable';

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function integer(query, key, defaultValue, max) {
  const value = query.get(key);
  if (value === null) return defaultValue;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
    throw new RequestError(400, 'Недопустимый параметр ' + key);
  }
  return Number(value);
}

function option(query, key, choices) {
  const value = query.get(key) || '';
  if (value && !choices.includes(value)) throw new RequestError(400, 'Недопустимый параметр ' + key);
  return value;
}

function pagination(query) {
  const page = integer(query, 'page', 1, 100_000);
  const limit = integer(query, 'limit', 25, 100);
  return { page, limit, offset: (page - 1) * limit };
}

function catalogView({ data, revision: version }) {
  const stores = data.stores.map(store => {
    const name = typeof store === 'string' ? store : store.name;
    const id = WAREHOUSES.get(name)?.warehouseId;
    return { id: id === undefined ? 'legacy:' + name : String(id), name };
  });
  const products = [];
  const byId = new Map();
  for (const category of data.categories) {
    for (const group of category.items) {
      // Alpha 8 stores device brands in its documented “brand — model” group format.
      const deviceGroup = category.name === 'Системы и устройства' ? group.name.split(' — ', 2) : [];
      for (const product of group.flavors) {
        const stocks = stores.map((store, index) => {
          const status = product.stockStatus[index] ?? 'unknown';
          const quantity = status === 'negative' ? number(product.negativeBalances?.[index])
            : status === 'zero' ? 0 : number(product.stockQuantities?.[index]);
          return { storeId: store.id, status, quantity };
        });
        const item = {
          id: String(product.id), name: product.name, sourceName: asText(product.sourceName),
          category: category.name, brand: asText(product.brand) ?? asText(group.brand)
            ?? (deviceGroup.length === 2 ? asText(deviceGroup[0]) : null),
          line: asText(product.line) ?? asText(group.line) ?? asText(deviceGroup[1]) ?? group.name,
          price: number(product.price), currency: 'RUB',
          priceStatus: statuses.has(product.priceStatus) ? product.priceStatus : 'unknown',
          priceConfirmedAt: asText(product.priceConfirmedAt),
          availability: groupAvailability(stocks), stocks,
        };
        products.push(item);
        byId.set(item.id, item);
      }
    }
  }
  const facets = {
    categories: sortNames(data.categories.map(category => category.name)),
    brands: sortNames(products.map(item => item.brand)),
    lines: sortNames(products.map(item => item.line)),
  };
  const totals = {
    products: products.length, stores: stores.length, stockRows: products.length * stores.length,
    available: 0, unavailable: 0, unknown: 0, unknownStocks: 0, negativeStocks: 0, negativeProducts: 0, priceAttention: 0,
    priceStatuses: { confirmed: 0, retained_confirmed: 0, manual_fallback: 0, unknown: 0 },
  };
  const storeStats = stores.map(store => ({ ...store, available: 0, zero: 0, negative: 0, unknown: 0 }));
  for (const item of products) {
    totals[item.availability]++;
    totals.priceStatuses[item.priceStatus]++;
    if (item.priceStatus !== 'confirmed') totals.priceAttention++;
    if (item.stocks.some(stock => stock.status === 'negative')) totals.negativeProducts++;
    item.stocks.forEach((stock, index) => {
      storeStats[index][stock.status]++;
      if (stock.status === 'unknown') totals.unknownStocks++;
      if (stock.status === 'negative') totals.negativeStocks++;
    });
  }
  return { revision: version, products, byId, stores, facets, totals, storeStats,
    updated: { full: data.updated ?? null, stock: data.stockUpdated ?? null } };
}

function productList(view, query) {
  const { page, limit, offset } = pagination(query);
  const search = query.get('q')?.trim() ?? '';
  if (search.length > 200) throw new RequestError(400, 'Слишком длинный поисковый запрос');
  const q = normalized(search);
  const category = query.get('category');
  const brand = query.get('brand');
  const line = query.get('line');
  const store = option(query, 'store', view.stores.map(item => item.id));
  const availability = option(query, 'availability', ['available', 'unavailable', 'unknown', 'negative']);
  const priceStatus = option(query, 'priceStatus', [...statuses, 'unknown', 'attention']);
  const storeIndex = view.stores.findIndex(item => item.id === store);
  const result = [];
  for (const item of view.products) {
    if ((category && item.category !== category) || (brand && item.brand !== brand) || (line && item.line !== line)) continue;
    if (q && ![item.id, item.name, item.sourceName, item.brand, item.line].some(value => normalized(value).includes(q))) continue;
    if (priceStatus === 'attention' ? item.priceStatus === 'confirmed' : priceStatus && item.priceStatus !== priceStatus) continue;
    const stocks = storeIndex === -1 ? item.stocks : [item.stocks[storeIndex]];
    const status = storeIndex === -1 ? item.availability : groupAvailability(stocks);
    if (availability === 'negative' ? !stocks.some(stock => stock.status === 'negative') : availability && status !== availability) continue;
    result.push(item);
  }
  const items = result.slice(offset, offset + limit).map(({ stocks, ...item }) => ({
    ...item, storeStock: storeIndex === -1 ? null : stocks[storeIndex],
  }));
  return { revision: view.revision, page, limit, total: result.length, items };
}

function timestamp(value) {
  if (!value) return null;
  const utc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(' ', 'T') + 'Z' : value;
  const ms = Date.parse(utc);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function syncRun(row, stores) {
  let detail;
  if (row.detail) {
    try { detail = JSON.parse(row.detail); } catch { detail = null; }
  }
  const startedAt = timestamp(row.started_at);
  const endedAt = timestamp(row.ended_at);
  const warnings = [listLength(detail?.price?.errors), listLength(detail?.price?.retained), listLength(detail?.assortment?.deferred)];
  const stockStats = detail?.stats ?? detail?.stock?.stats;
  return {
    id: row.id, mode: row.mode, outcome: row.outcome, startedAt, endedAt,
    durationMs: number(detail?.elapsedMs) ?? (startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null),
    requests: number(detail?.metrics?.requests ?? detail?.requests), positions: number(detail?.positions),
    retries: number(detail?.metrics?.retries), writeMs: number(detail?.writeMs),
    priceSeconds: number(detail?.price?.seconds), stockSeconds: number(detail?.stock?.seconds),
    prices: { confirmed: number(detail?.price?.confirmed), retained: listLength(detail?.price?.retained),
      manual: listLength(detail?.price?.manual), blocking: listLength(detail?.price?.blocking), requestErrors: warnings[0] },
    assortment: { discovered: number(detail?.assortment?.unknown), added: listLength(detail?.assortment?.added), deferred: warnings[2] },
    warnings: warnings.some(value => value !== null) ? warnings.reduce((sum, value) => sum + (value ?? 0), 0) : null,
    error: row.outcome === 'failed' ? 'Запуск завершился ошибкой. Подробности доступны в локальном журнале ядра.' : null,
    stores: Array.isArray(stockStats) ? stockStats.filter(store => store && stores.some(({ name }) => name === store.store))
      .map(store => ({ name: store.store, requests: number(store.requests), positive: number(store.positive),
        negative: number(store.negative), unknown: number(store.unknown), sampled: number(store.sampled),
        sampleDifferences: number(store.sampleDifferences) })) : [],
  };
}

function moscowBoundary(query, key, followingDay = false) {
  const value = query.get(key);
  if (!value) return null;
  const ms = Date.parse(value + 'T00:00:00+03:00');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(ms) ||
    new Date(ms + 10_800_000).toISOString().slice(0, 10) !== value) {
    throw new RequestError(400, 'Недопустимая дата ' + key);
  }
  return new Date(ms + (followingDay ? 86_400_000 : 0)).toISOString();
}

function syncList(db, stores, query) {
  const { page, limit, offset } = pagination(query);
  const mode = option(query, 'mode', ['stock', 'full']);
  const outcome = option(query, 'outcome', ['running', 'success', 'failed']);
  const since = moscowBoundary(query, 'from');
  const until = moscowBoundary(query, 'to', true);
  if (since && until && since >= until) throw new RequestError(400, 'Начало периода позже окончания');
  const clauses = [];
  const params = [];
  if (mode) { clauses.push('mode = ?'); params.push(mode); }
  if (outcome) { clauses.push('outcome = ?'); params.push(outcome); }
  if (since) { clauses.push('datetime(started_at) >= datetime(?)'); params.push(since); }
  if (until) { clauses.push('datetime(started_at) < datetime(?)'); params.push(until); }
  const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  const total = db.prepare('SELECT count(*) n FROM catalog_sync_log' + where).get(...params).n;
  const rows = db.prepare('SELECT * FROM catalog_sync_log' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...params, limit, offset);
  return { page, limit, total, items: rows.map(row => syncRun(row, stores)) };
}

async function createAdminHandler({ db, directory }) {
  const index = await fs.readFile(path.join(directory, 'index.html'));
  const script = await fs.readFile(path.join(directory, 'app.js'));
  let view;
  const getView = () => {
    if (!view || view.revision !== revision(db)) view = catalogView(load(db));
    return view;
  };

  return (req, res) => {
    let url;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch { return false; }
    const pathname = url.pathname;
    const api = pathname === '/api/admin' || pathname.startsWith('/api/admin/');
    if (!api && pathname !== '/admin' && !pathname.startsWith('/admin/')) return false;

    const send = (status, body, type = 'application/json; charset=utf-8', extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    };
    const json = (status, data, headers) => send(status, JSON.stringify(data), undefined, headers);
    const host = req.headers.host;
    const forwarded = Object.keys(req.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'));
    if (!loopback.has(req.socket.remoteAddress) || !localHost.test(host ?? '') || forwarded ||
      (api && (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== 'http://' + host)))) {
      return json(403, { error: 'Админ-панель доступна только с localhost' });
    }
    if (!['GET', 'HEAD'].includes(req.method)) return json(405, { error: 'Доступно только чтение' }, { Allow: 'GET, HEAD' });
    if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin/index.html') return send(200, index, 'text/html; charset=utf-8');
    if (pathname === '/admin/app.js') return send(200, script, 'text/javascript; charset=utf-8');
    try {
      if (!pathname.startsWith(apiPrefix + '/')) throw new RequestError(404, 'Ресурс не найден');
      const route = pathname.slice(apiPrefix.length);
      if (!['/stores', '/catalog-facets', '/products', '/dashboard', '/sync/runs'].includes(route) &&
        !/^\/(?:products|sync\/runs)\/[^/]+$/.test(route)) throw new RequestError(404, 'Ресурс не найден');
      const catalog = getView();
      if (route === '/stores') return json(200, { items: catalog.stores });
      if (route === '/catalog-facets') return json(200, catalog.facets);
      if (route === '/products') return json(200, productList(catalog, url.searchParams));
      if (route === '/dashboard') {
        const rows = db.prepare('SELECT * FROM catalog_sync_log ORDER BY id DESC LIMIT 4').all();
        return json(200, { revision: catalog.revision, updated: catalog.updated, totals: catalog.totals,
          stores: catalog.storeStats, runs: rows.map(row => syncRun(row, catalog.stores)) });
      }
      if (route === '/sync/runs') return json(200, syncList(db, catalog.stores, url.searchParams));
      if (route.startsWith('/sync/runs/')) {
        const id = route.slice('/sync/runs/'.length);
        if (!/^\d+$/.test(id)) throw new RequestError(404, 'Запуск не найден');
        const row = db.prepare('SELECT * FROM catalog_sync_log WHERE id=?').get(id);
        if (!row) throw new RequestError(404, 'Запуск не найден');
        return json(200, syncRun(row, catalog.stores));
      }
      const item = catalog.byId.get(decodeURIComponent(route.slice('/products/'.length)));
      if (!item) throw new RequestError(404, 'Товар не найден');
      return json(200, item);
    } catch (error) {
      if (error instanceof RequestError) return json(error.status, { error: error.message });
      if (error instanceof URIError) return json(400, { error: 'Недопустимый идентификатор' });
      return json(503, { error: 'Не удалось прочитать тестовую SQLite. Повторите запрос.' });
    }
  };
}

module.exports = { createAdminHandler };

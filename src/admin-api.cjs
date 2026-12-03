'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { load, revision } = require('./db.cjs');
const { WAREHOUSES } = require('./warehouses.cjs');
const { visibleCategory } = require('../source/preview/catalog-names.js');
const { stripServiceMark } = require('../source/preview/catalog-labels.js');
const { automaticNames, effectiveCatalog } = require('./admin-catalog.cjs');
const { AdminWriteError, editable, adminRevision, readOverrides, saveOperation, history } = require('./admin-overrides.cjs');

const { inputLimit, preparePhoto, photoUrl, applyPhotos, readPhoto } = require('./admin-photos.cjs');
const { photoGroups } = require('./admin-photo-groups.cjs');
const { permission } = require('./admin-access.cjs');
const { AttemptLimitError, validAuth } = require('./admin-auth.cjs');
const { createAuthRoutes } = require('./admin-auth-routes.cjs');
const { groupTaxonomy, productTaxonomy } = require('./admin-taxonomy.cjs');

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

function catalogView({ data, revision: version }, overlay, labelOverrides) {
  const labels = automaticNames(data.categories, labelOverrides);
  const categories = sortNames(data.categories.map(category => category.name));
  const stores = data.stores.map(store => {
    const name = typeof store === 'string' ? store : store.name;
    const id = WAREHOUSES.get(name)?.warehouseId;
    return { id: id === undefined ? 'legacy:' + name : String(id), name };
  });
  const products = [];
  const managed = [];
  const byId = new Map();
  for (const category of data.categories) {
    for (const group of category.items) {
      const inferred = groupTaxonomy(category.name, group.name);
      for (const product of group.flavors) {
        const stocks = stores.map((store, index) => {
          const status = product.stockStatus[index] ?? 'unknown';
          const quantity = status === 'negative' ? number(product.negativeBalances?.[index])
            : status === 'zero' ? 0 : number(product.stockQuantities?.[index]);
          return { storeId: store.id, status, quantity };
        });
        const id = String(product.id);
        const stored = overlay?.products.get(id) ?? {};
        const overrides = Object.fromEntries([...editable, 'hidden'].filter(key => Object.hasOwn(stored, key))
          .map(key => [key, stored[key]]));
        const base = {
          name: asText(labels.get(id)) ?? asText(product.name) ?? asText(product.sourceName) ?? id,
          category: category.name, ...productTaxonomy(category.name, group, product, inferred),
          originalGroup: group.name,
          taste: asText(product.taste) ?? asText(product.flavor), price: number(product.price),
        };
        const categoryName = categories.includes(overrides.category) ? overrides.category : base.category;
        const individuallyHidden = overrides.hidden === true;
        const categoryHidden = overlay?.categories.has(categoryName) ?? false;
        const item = {
          id, sourceName: asText(product.sourceName), ...base, ...overrides, category: categoryName,
          base, overrides, individuallyHidden, categoryHidden, hidden: individuallyHidden || categoryHidden,
          currency: 'RUB',
          priceStatus: statuses.has(product.priceStatus) ? product.priceStatus : 'unknown',
          priceConfirmedAt: asText(product.priceConfirmedAt),
          availability: groupAvailability(stocks), stocks,
        };
        products.push(item);
        if (labels.has(id) && visibleCategory({name:categoryName})) {
          managed.push(item);
          byId.set(item.id,item);
        }
      }
    }
  }
  const facets = {
    categories:categories.filter(name=>visibleCategory({name})),
    combinations: [...new Map(managed.map(({ category, brand, line }) => [JSON.stringify([category, brand, line]), { category, brand, line }])).values()],
    brands: sortNames(managed.map(item => item.brand)),
    lines: sortNames(managed.map(item => item.line)),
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
  return { revision: version, version: version + ':' + (overlay?.revision ?? 0),
    hasOverrides: Boolean(overlay?.products.size || overlay?.categories.size || overlay?.photoState.groups.size),
    photoCatalog: photoGroups(data, overlay?.photoState, byId), overlayRevision: overlay?.revision ?? 0,
    hiddenCategories: [...(overlay?.categories ?? [])].filter(name=>visibleCategory({name})), data, products:managed, byId, stores, facets, totals, storeStats,
    updated: { full: data.updated ?? null, stock: data.stockUpdated ?? null } };
}

function photoGroupResult(group) {
  return {
    id: group.id, name: stripServiceMark(group.name), category: group.category, brand: group.brand, line: group.line,
    count: group.ids.length, identityConflict: group.identityConflict,
    photoUrl: group.digest ? photoUrl(group.id, group.digest) : null,
  };
}

function photoGroupList(view, query, writable) {
  const { page, limit, offset } = pagination(query);
  const search = query.get('q')?.trim() ?? '';
  if (search.length > 200) throw new RequestError(400, 'Слишком длинный поисковый запрос');
  const category = query.get('category');
  const brand = query.get('brand');
  const line = query.get('line');
  const state = option(query, 'state', ['with', 'without']);
  const q = normalized(search);
  const items = view.photoCatalog.groups.filter(group => {
    if (category && category !== group.category || brand && brand !== group.brand || line && line !== group.line) return false;
    if (state === 'with' && !group.digest || state === 'without' && group.digest) return false;
    return !q || [group.name, stripServiceMark(group.name), group.brand, group.line].some(value => normalized(value).includes(q));
  });
  return { page, limit, total: items.length, writable, version: view.version,
    items: items.slice(offset, offset + limit).map(photoGroupResult) };
}

function groupFacets(view) {
  const groups = view.photoCatalog.groups;
  return {
    categories: sortNames(groups.map(group => group.category)),
    brands: sortNames(groups.map(group => group.brand)),
    lines: sortNames(groups.map(group => group.line)),
    combinations: [...new Map(groups.map(({ category, brand, line }) => [
      JSON.stringify([category, brand, line]), { category, brand, line },
    ])).values()],
  };
}

function priceErrors(db) {
  const row = db.prepare("SELECT detail FROM catalog_sync_log WHERE mode = 'full' AND outcome != 'running' ORDER BY id DESC LIMIT 1").get();
  let detail;
  try { detail = JSON.parse(row?.detail ?? 'null'); } catch { return new Set(); }
  if (Array.isArray(detail?.price?.blocking)) return new Set(detail.price.blocking.map(String));
  const blocking = /^No confirmed price available for ID\(s\): ([\d, ]+)$/.exec(detail?.error ?? '');
  return new Set(blocking ? blocking[1].split(',').map(id => id.trim()) : []);
}

function productList(view, query, errors) {
  const { page, limit, offset } = pagination(query);
  const search = query.get('q')?.trim() ?? '';
  if (search.length > 200) throw new RequestError(400, 'Слишком длинный поисковый запрос');
  const q = normalized(search);
  const category = query.get('category');
  const brand = query.get('brand');
  const line = query.get('line');
  const store = option(query, 'store', view.stores.map(item => item.id));
  const availability = option(query, 'availability', ['available', 'unavailable', 'unknown', 'negative']);
  const priceStatus = option(query, 'priceStatus', [...statuses, 'unknown', 'error', 'attention']);
  const visibility = option(query, 'visibility', ['visible', 'hidden', 'individual', 'category', 'both']);
  const storeIndex = view.stores.findIndex(item => item.id === store);
  const result = [];
  for (const item of view.products) {
    if (visibility === 'individual' && !item.individuallyHidden || visibility === 'hidden' && !item.hidden ||
      visibility === 'category' && !item.categoryHidden || visibility === 'both' && !(item.categoryHidden && item.individuallyHidden) ||
      visibility === 'visible' && item.hidden) continue;
    if ((category && item.category !== category) || (brand && item.brand !== brand) || (line && item.line !== line)) continue;
    if (q && ![item.id, item.name, item.sourceName, item.brand, item.line, item.taste, item.originalGroup].some(value => normalized(value).includes(q))) continue;
    const displayPriceStatus = errors.has(item.id) ? 'error' : item.priceStatus;
    if (priceStatus === 'attention' ? displayPriceStatus === 'confirmed' : priceStatus && displayPriceStatus !== priceStatus) continue;
    const stocks = storeIndex === -1 ? item.stocks : [item.stocks[storeIndex]];
    const status = storeIndex === -1 ? item.availability : groupAvailability(stocks);
    if (availability === 'negative' ? !stocks.some(stock => stock.status === 'negative') : availability && status !== availability) continue;
    result.push(item);
  }
  const items = result.slice(offset, offset + limit).map(({ stocks, ...item }) => ({
    ...item, priceError: errors.has(item.id),
    hasNegativeStock: storeIndex === -1 ? stocks.some(stock => stock.status === 'negative') : stocks[storeIndex].status === 'negative',
    storeStock: storeIndex === -1 ? null : stocks[storeIndex],
    negativeStocks: storeIndex === -1 ? stocks.filter(stock => stock.status === 'negative') : [],
  }));
  return { revision: view.revision, version: view.version, page, limit, total: result.length, items };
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
  const recovery = detail?.price?.recovery;
  const stockStats = detail?.stats ?? detail?.stock?.stats;
  return {
    id: row.id, mode: row.mode, outcome: row.outcome, startedAt, endedAt,
    durationMs: number(detail?.elapsedMs) ?? (startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null),
    requests: number(detail?.metrics?.requests ?? detail?.requests), positions: number(detail?.positions),
    mainRequests: number(detail?.mainRequests), mainRequestErrors: number(detail?.mainRequestErrors),
    recovery: Number.isFinite(recovery?.limit) ? {
      requests: number(recovery.requests), requestErrors: number(recovery.errors), elapsedMs: number(recovery.elapsedMs),
      recovered: listLength(recovery.recoveredIds), unconfirmed: listLength(recovery.unconfirmedIds),
    } : null,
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

async function readJson(req, limit = 65_536) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'Требуется application/json');
  }
  try { return JSON.parse((await readBody(req, limit)).toString('utf8')); }
  catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'Некорректный JSON');
  }
}

async function readBody(req, maximum) {
  if (Number(req.headers['content-length']) > maximum) {
    req.resume();
    throw new RequestError(413, 'Слишком большой запрос');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maximum) {
      req.resume();
      throw new RequestError(413, 'Слишком большой запрос');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function createAdminHandler({ db, directory, source, writable = false, auth, runSync }) {
  if (!validAuth(auth, db)) throw Error('Admin authorization provider is required for this database');
  const index = await fs.readFile(path.join(directory, 'index.html'));
  const script = await fs.readFile(path.join(directory, 'app.js'));
  const labelOverrides = source ? JSON.parse(await fs.readFile(path.join(source, 'preview/overrides.json'), 'utf8')) : {};
  let view;
  let projection;
  const authRoute = createAuthRoutes(db, auth, runSync);
  const getView = () => {
    if (!view || view.revision !== revision(db) || (writable && view.overlayRevision !== adminRevision(db))) {
      view = catalogView(load(db), writable ? readOverrides(db) : null, labelOverrides);
      projection = undefined;
    }
    return view;
  };

  function publicProjection() {
    const view = getView();
    if (!projection) {
      const data = effectiveCatalog(view.data, view, true);
      const photos = new Set(data.categories.flatMap(category => category.items).flatMap(group => group.flavors)
        .map(product => product.photoUrl?.split('/')[3]?.split('?')[0]).filter(Boolean));
      projection = { data, photos, revision: view.version };
    }
    return projection;
  }

  const handler = async (req, res) => {
    let url;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch { return false; }
    const pathname = url.pathname;
    const api = pathname === '/api/admin' || pathname.startsWith('/api/admin/');
    const publicPhoto = /^\/catalog\/group-photos\/(g[a-f0-9]{64})$/.exec(pathname);
    if (!api && !publicPhoto && pathname !== '/admin' && !pathname.startsWith('/admin/')) return false;

    const send = (status, body, type = 'application/json; charset=utf-8', extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    };
    const json = (status, data, headers) => send(status, JSON.stringify(data), undefined, headers);
    const host = req.headers.host;
    const origin = (req.socket.encrypted ? 'https://' : 'http://') + host;
    const forwarded = Object.keys(req.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'));
    if (!loopback.has(req.socket.remoteAddress) || !localHost.test(host ?? '') || forwarded ||
      (api && (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== origin)))) {
      return json(403, { error: 'Админ-панель доступна только с localhost' });
    }
    const write = !['GET', 'HEAD'].includes(req.method);
    const route = pathname.startsWith(apiPrefix + '/') ? pathname.slice(apiPrefix.length) : '';
    if (publicPhoto) {
      if (write) return json(405, { error: 'Действие недоступно.' });
      try {
        const id = publicPhoto[1];
        const contents = publicProjection().photos.has(id) && readPhoto(db, id);
        return contents ? send(200, contents, 'image/webp', { 'Content-Length': contents.length }) : json(404, { error: 'Фотография не найдена' });
      } catch {
        return json(503, { error: 'Не удалось прочитать изображение.' });
      }
    }
    let actor;
    try {
      if (api) {
        if (route !== '/auth/login') actor = auth.required(req.headers);
        if (write && req.headers.origin !== origin) return json(403, { error: 'Требуется запрос из открытой локальной панели' });
        if (/^\/(?:auth|accounts|settings)(?:\/|$)|^\/sync\/start$/.test(route)) {
          return await authRoute({ route, method: req.method, req, json, readJson });
        }
      } else if (pathname === '/admin/login') {
        if (write) return json(405, { error: 'Действие недоступно.' });
        if (auth.session(req.headers)) return send(303, '', undefined, { Location: '/admin/' });
        return send(200, index.toString().replace('<body>', '<body class="login-page">'), 'text/html; charset=utf-8');
      } else if (pathname !== '/admin/app.js' && !auth.session(req.headers)) {
        return send(303, '', undefined, { Location: '/admin/login' });
      }
    } catch (error) {
      if (error instanceof AttemptLimitError) {
        const { serverTime, retryAt } = error;
        return json(429, { error: error.message, serverTime, retryAt },
          { 'Retry-After': String(Math.max(1, Math.ceil((retryAt - serverTime) / 1000))) });
      }
      if (error instanceof RequestError || error instanceof AdminWriteError) return json(error.status, { error: error.message });
      return json(503, { error: 'Не удалось проверить доступ. Повторите запрос.' });
    }

    const productPath = pathname.match(/^\/api\/admin\/v1\/products\/([^/]+)$/);
    const photoPath = pathname.match(/^\/api\/admin\/v1\/(products|photo-groups)\/([^/]+)\/photo$/);
    function findPhotoGroup() {
      const id = decodeURIComponent(photoPath[2]);
      const { byId, byProduct } = getView().photoCatalog;
      return (photoPath[1] === 'products' ? byProduct : byId).get(id);
    }
    if (write) {
      const photoWrite = photoPath?.[1] === 'photo-groups' && ['PUT', 'DELETE'].includes(req.method);
      if (!writable || !(photoWrite || req.method === 'PATCH' && productPath || req.method === 'POST' && pathname === apiPrefix + '/visibility')) {
        return json(405, { error: 'Действие недоступно' }, { Allow: 'GET, HEAD' });
      }
      if (req.headers.origin !== origin) return json(403, { error: 'Требуется запрос из открытой локальной панели' });
      try {
        const needed = photoWrite ? permission.photosManage : productPath ? permission.productsEdit : permission.stopListManage;
        auth.required(req.headers, needed);
        if (photoWrite) {
          const group = findPhotoGroup();
          if (!group) throw new RequestError(404, 'Группа не найдена');
          const photo = req.method === 'DELETE' ? null :
            await preparePhoto(await readBody(req, inputLimit), req.headers['content-type']?.split(';')[0]);
          const editor = auth.required(req.headers, needed);
          const result = applyPhotos(db, req.headers['x-catalog-version'], [{ group, photo }], false, editor);
          return json(200, { ...result, photoUrl: photo ? photoUrl(group.id, photo.digest) : null });
        }
        const input = await readJson(req);
        const editor = auth.required(req.headers, needed);
        const catalog = getView();
        return json(200, productPath
          ? saveOperation(db, catalog, 'product', input, decodeURIComponent(productPath[1]), editor)
          : saveOperation(db, catalog, 'visibility', input, undefined, editor));
      } catch (error) {
        if (error instanceof RequestError || error instanceof AdminWriteError) return json(error.status, { error: error.message });
        if (error instanceof URIError) return json(400, { error: 'Недопустимый идентификатор' });
        return json(503, { error: 'Не удалось сохранить изменения в SQLite.' });
      }
    }
    if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin/index.html') return send(200, index, 'text/html; charset=utf-8');
    if (pathname === '/admin/app.js') return send(200, script, 'text/javascript; charset=utf-8');
    try {
      if (!pathname.startsWith(apiPrefix + '/')) throw new RequestError(404, 'Ресурс не найден');
      const needed = route.startsWith('/photo-') || photoPath ? permission.photosManage
        : route === '/history' ? permission.historyRead : route.startsWith('/sync/') ? permission.syncRead : permission.productsRead;
      actor = auth.required(req.headers, needed);
      const canWrite = allowed => writable && actor.permissions.includes(allowed);
      if (photoPath && writable) {
        const group = findPhotoGroup();
        const contents = group?.digest ? readPhoto(db, group.id) : null;
        if (!contents) throw new RequestError(404, 'Фотография не найдена');
        return send(200, contents, 'image/webp', { 'Content-Length': contents.length });
      }
      if (!['/stores', '/catalog-facets', '/products', '/dashboard', '/sync/runs', '/history', '/photo-groups', '/photo-group-facets'].includes(route) &&
        !/^\/(?:products|sync\/runs|photo-groups)\/[^/]+$/.test(route)) throw new RequestError(404, 'Ресурс не найден');
      const catalog = getView();
      if (route === '/photo-groups') return json(200, photoGroupList(catalog, url.searchParams, canWrite(permission.photosManage)));
      if (route.startsWith('/photo-groups/')) {
        const group = catalog.photoCatalog.byId.get(decodeURIComponent(route.slice('/photo-groups/'.length)));
        if (!group) throw new RequestError(404, 'Группа не найдена');
        return json(200, { ...photoGroupResult(group), writable: canWrite(permission.photosManage), version: catalog.version });
      }
      if (route === '/photo-group-facets') return json(200, { ...groupFacets(catalog), writable: canWrite(permission.photosManage) });
      if (route === '/stores') return json(200, { items: catalog.stores });
      if (route === '/catalog-facets') return json(200, { ...catalog.facets, writable: canWrite(permission.stopListManage), version: catalog.version, hiddenCategories: catalog.hiddenCategories });
      if (route === '/history') {
        const since = moscowBoundary(url.searchParams, 'from') ?? '0000';
        const until = moscowBoundary(url.searchParams, 'to', true) ?? '9999';
        if (since >= until) throw new RequestError(400, 'Начало периода позже окончания');
        return json(200, history(db, pagination(url.searchParams), { since, until }, true));
      }
      if (route === '/products') return json(200, productList(catalog, url.searchParams, priceErrors(db)));
      if (route === '/dashboard') {
        const rows = actor.permissions.includes(permission.syncRead)
          ? db.prepare('SELECT * FROM catalog_sync_log ORDER BY id DESC LIMIT 4').all() : [];
        return json(200, { revision: catalog.revision, updated: catalog.updated, totals: catalog.totals,
          stores: catalog.storeStats, writable, runs: rows.map(row => syncRun(row, catalog.stores)) });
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
      const group = catalog.photoCatalog.byProduct.get(item.id);
      return json(200, { ...item, photoGroupId: group?.id ?? null, photoUrl: group?.digest ? photoUrl(group.id, group.digest) : null, priceError: priceErrors(db).has(item.id), version: catalog.version, writable: canWrite(permission.productsEdit), canHide: canWrite(permission.stopListManage) });
    } catch (error) {
      if (error instanceof RequestError || error instanceof AdminWriteError) return json(error.status, { error: error.message });
      if (error instanceof URIError) return json(400, { error: 'Недопустимый идентификатор' });
      return json(503, { error: 'Не удалось прочитать тестовую SQLite. Повторите запрос.' });
    }
  };
  if (writable) handler.clientView = getView;
  handler.readCatalog = () => publicProjection();
  handler.catalogRevision = () => revision(db) + ':' + adminRevision(db);
  return handler;
}

module.exports = { createAdminHandler, catalogView, readJson };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { migrateAdmin } = require('../src/admin-overrides.cjs');
const { migrateAccess } = require('../src/admin-access.cjs');
const { open, save, migrate, load } = require('../src/db.cjs');
const { client } = require('../src/saby-client.cjs');
const { synchronize } = require('../src/sync.cjs');
const { STORE_ORDER, WAREHOUSES } = require('../src/warehouses.cjs');
const { startRecovery } = require('../engine/full-recovery');
const { recoverPrices } = require('../engine/price-recovery');

const engine = path.resolve(__dirname, '../engine');
const authEnv = Object.fromEntries(['SABY_APP_ID', 'SABY_APP_SECRET', 'SABY_SECRET_KEY'].map(key => [key, 'offline-fixture']));
const cardId = 'aaaaaaaa-bbbb-cccc-dddd-000000000001';
const response = (status, data) => new Response(JSON.stringify(data), {status});
const page = (rows, hasMore = false) => response(200, {nomenclatures: rows, outcome: {hasMore}});
const folders = [
  {id: 1, hierarchicalId: 1, name: 'Раздел', isParent: true},
  {id: 2, hierarchicalId: 2, hierarchicalParent: 1, name: 'Группа', isParent: true},
];
const item = (id, cost, extra) => ({id, cost, name: 'Товар ' + id, hierarchicalParent: 2, ...extra});
const cursorRows = [...folders, item(10, 100), item(11, null), item(12, 150), item(13, 30, {externalId: cardId}), item(14, null), item(15, 50)];
const data = {stores: STORE_ORDER, updated: '2022-01-01T00:00:00Z', categories: [{
  name: 'Раздел', items: [{name: 'Группа', folderId: '2', flavors: [10,11,14,14396].map(id => ({
    id, name: 'Товар ' + id, price: id === 14396 ? 480 : 80, priceStatus: id === 14396 ? 'manual_fallback' : 'confirmed',
    stockStatus: STORE_ORDER.map(() => 'zero'), stores: [],
  }))}],
}]};

async function runFull(t, folderReply, {blocked = false, healthy = false, lookupReply = () => page([])} = {}) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'saby-recovery-'));
  const file = path.join(temp,'catalog.sqlite'), db = open(file);
  t.after(async () => { db.close(); await fs.rm(temp,{recursive:true,force:true}); });
  const initial = structuredClone(data);
  if (blocked) delete initial.categories[0].items[0].flavors[1].priceStatus;
  migrate(db);
  save(db,initial);
  migrateAdmin(db);
  migrateAccess(db);
  const permissions = () => db.prepare('SELECT * FROM admin_role_permission ORDER BY role_id, permission_id').all();
  const before = permissions();
  assert.ok(before.length > 0);
  for (const [k,v] of Object.entries(authEnv)) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => old === undefined ? delete process.env[k] : process.env[k] = old);
  }
  const trace = [];
  t.mock.method(globalThis,'fetch',async input => {
    const u = new URL(input);
    if (u.pathname === '/oauth/service/') return response(200, {token:'offline-auth-marker'});
    const q = u.searchParams;
    trace.push(q);
    if (u.pathname.endsWith('/balances')) {
      assert.ok([...WAREHOUSES.values()].some(s => s.warehouseId === Number(q.get('warehouses'))));
      return response(200, []);
    }
    assert.ok(u.pathname.endsWith('/v2/nomenclature/list'));
    assert.equal(q.get('withBalance'),'false');
    if (q.has('searchString')) return lookupReply(q);
    if (q.has('folder')) {
      assert.equal(q.get('folder'),'2');
      return q.get('pageSize') === '100' ? response(500,{detail:'private-response-marker'}) : folderReply(q);
    }
    if (healthy && q.has('order')) return page(initial.categories[0].items[0].flavors.map(x => item(x.id,x.price)));
    return page(q.has('order') ? cursorRows : [folders[0]]);
  });
  const result = synchronize(file,'full',engine);
  if (blocked) await assert.rejects(result,/No confirmed price/);
  else await result;
  assert.deepEqual(permissions(),before);
  const row = db.prepare('SELECT * FROM catalog_sync_log').get();
  assert.equal(row.outcome, blocked ? 'failed' : 'success');
  assert.doesNotMatch(row.detail,/offline-auth-marker|private-response-marker|offline-fixture/);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const report = JSON.parse(row.detail);
  assert.equal(report.requests, trace.length);
  assert.equal(report.mainRequests + report.price.recovery.requests, trace.length);
  return {report, trace, ...load(db)};
}

test('one targeted folder recovers a known price and verified new ID; wrong price, UUID, parent and folder-only items stay out', async t => {
  const result = await runFull(t, () => page([
    item(11, 99), item(12, 150), item(13, 30, {externalId:cardId.replace(/1$/, '2')}),
    item(14, 88, {hierarchicalParent:7}), item(15, 51), item(16, 200),
  ]));
  const {price, assortment, stock} = result.report;
  assert.deepEqual(new Set(price.recovery.recoveredIds), new Set(['11','12']));
  assert.deepEqual(assortment.added.map(x => x.id), ['12']);
  assert.deepEqual(assortment.folderOnly,['16']);
  assert.deepEqual(new Set(price.recovery.unconfirmedIds),new Set(['13','14','15','16','14396']));
  assert.deepEqual(price.retained.map(x => x.id), ['14']);
  assert.deepEqual(price.manual, ['14396']);
  const rows = result.data.categories[0].items[0].flavors;
  assert.equal(rows.find(x => x.id === 11).price,99);
  assert.equal(rows.find(x => x.id === 14).price,80);
  assert.equal(rows.find(x => x.id === 14).priceConfirmedAt,data.updated);
  assert.equal(rows.length,5);
  assert.equal(stock.requests, 22); // Eleven controls and eleven small batches, including the verified newcomer.
  assert.equal(result.trace.filter(q => q.has('folder')).length,2);
  assert.equal(result.report.mainRequestErrors,1);
  assert.equal(price.recovery.errors,0);
  assert.equal(result.trace.filter(q => q.get('pageSize')==='1000').length,1);
});

test('healthy full pass leaves the recovery budget untouched', async t => {
  const {report,trace} = await runFull(t, () => assert.fail('unexpected folder retry'), {healthy:true});
  assert.equal(report.price.recovery.requests,0);
  assert.deepEqual(report.price.recovery.recoveredIds,[]);
  assert.deepEqual(report.price.recovery.unconfirmedIds,[]);
  assert.equal(report.mainRequests,trace.length);
  assert.ok(trace.every(q => !q.has('folder') && !q.has('searchString')));
});

test('partial folder pages never verify new products or change old prices; only two recovery pages', async t => {
  const {report, data: next} = await runFull(t, q => page([q.get('page') === '0' ? item(12,150) : item(11,150)], true));
  assert.equal(report.price.recovery.folders[0].status,'incomplete_folder');
  assert.deepEqual(report.assortment.added,[]);
  assert.deepEqual(report.price.recovery.recoveredIds,[]);
  assert.equal(report.price.retained.length,2);
  assert.equal(next.categories[0].items[0].flavors.length,4);
});

test('local HTTP failure in lookup retains prices, infrastructure rate limit stops further recovery', async t => {
  const {report,trace} = await runFull(t, () => response(503,{}), {lookupReply:() => response(429,{})});
  assert.equal(report.price.recovery.stopped,'rate_limited');
  assert.equal(report.price.recovery.requests,2);
  assert.equal(trace.filter(q => q.has('searchString')).length,1);
  assert.equal(report.price.recovery.errors,2);
  assert.equal(report.price.retained.length,2);
});

test('an optional HTTP 401 stops recovery without discarding confirmed data; item HTTP 422 stays local', async t => {
  const {report,trace} = await runFull(t, () => response(422,{}), {lookupReply:() => response(401,{})});
  assert.equal(report.price.recovery.stopped,'token_expired');
  assert.equal(report.price.recovery.folders[0].status,'http_422');
  assert.equal(report.price.recovery.errors,2);
  assert.equal(report.price.retained.length,2);
  assert.equal(trace.filter(q => q.has('searchString')).length,1);
});

test('failed full sync logs recovery counters and blocking IDs without replacing the snapshot', async t => {
  const {report,revision,trace} = await runFull(t, () => response(503,{}), {blocked:true});
  assert.equal(revision,1);
  assert.deepEqual(report.price.blocking,['11']);
  assert.ok(report.price.recovery.unconfirmedIds.includes('11'));
  assert.equal(report.price.recovery.errors,1);
  assert.ok(trace.every(q => !q.has('warehouses')));
});

test('the wire cap includes every page, lookup and card; successful run reaches exactly 24 retail requests', async () => {
  let oauth = 0;
  const api = client(authEnv, async input => {
    const url = new URL(input), q = url.searchParams;
    if (url.pathname === '/oauth/service/') { oauth++; return response(200,{token:'offline'}); }
    if (q.has('folder')) return page([item(q.get('page') === '0' ? 100 : 101,10)], q.get('page') === '0');
    if (q.has('searchString')) {
      const id = q.get('searchString');
      return page([{id, externalId:cardId.slice(0,-2) + id}]);
    }
    return response(200,{id:url.pathname.slice(-2),cost:25});
  });
  await api.login();
  const stats = {}, phase = startRecovery(api,stats);
  await phase.folders(new Map(Array.from({length:10},(_,i) => [String(i),new Set(['10'])])), () => {});
  const snapshot = {categories:[{items:[{flavors:Array.from({length:12},(_,i) => ({id:i+10,name:String(i+10)}))}]}]};
  const confirmed = new Map();
  const r = await recoverPrices(phase.api,snapshot,confirmed,Date.now(),phase.available);
  phase.finish();
  assert.equal(oauth,1);
  assert.equal(stats.folders.length,4);
  assert.equal(stats.requests,24);
  assert.equal(stats.requests,stats.limit);
  assert.equal(r.remaining,4);
  assert.equal(confirmed.size,8);
  assert.equal(phase.available(),false);
  await assert.rejects(phase.api.get('v2/nomenclature/list',{}),/budget/);
  assert.equal(api.count(),24);
});

test('optional requests never multiply into hidden transport retries or token refreshes', async () => {
  for (const status of [401, 403, 429, 500, 503, 'timeout']) {
    let calls = 0;
    const api = client(authEnv, async input => {
      calls++;
      if (typeof input === 'string') return response(200,{token:'offline'});
      if (status === 'timeout') throw Error('offline timeout');
      return response(status,{});
    }, () => assert.fail('unexpected backoff'));
    await api.login();
    const phase = startRecovery(api,{});
    await assert.rejects(phase.api.get('v2/nomenclature/list',{folder:'2'}));
    assert.equal(calls,2);
    assert.equal(api.metrics().authAttempts,1);
  }
});

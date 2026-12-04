'use strict';

const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');
const sharp = require('sharp');
const { analyze } = require('../commerceml/analyze.cjs');
const { createReceiver } = require('../commerceml/receiver.cjs');
const { restore, retentionSettings } = require('../commerceml/retention.cjs');
const { createBackup, validateBundle } = require('../src/backup.cjs');
const { open } = require('../src/db.cjs');
const { STORE_ORDER } = require('../src/warehouses.cjs');
const { testSession } = require('./admin-session-fixture.cjs');

const root = path.resolve(__dirname, '..');
const run = promisify(execFile);
const record = '/api/admin/v1/products/offline-sample';

test('CommerceML exchange and rotation coexist with catalog, admin writes, photos and an online SQLite backup',
  { timeout: 30000 }, async t => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sever-integration-'));
    const storage = path.join(temp, 'cml-storage');
    const backups = path.join(temp, 'backups');
    const file = path.join(temp, 'catalog.sqlite');
    const seed = path.join(temp, 'seed.json');
    let app, receiver, stopping;
    async function stopReceiver() {
      if (!receiver?.listening) return;
      await new Promise(resolve => receiver.close(resolve));
    }
    t.after(async () => {
      if (app && app.exitCode === null && !app.signalCode) app.kill();
      if (stopping) await stopping;
      await stopReceiver();
      await fs.rm(temp, { recursive: true, force: true });
    });
    const data = { stores: STORE_ORDER, categories: [{ name: 'Жидкости', items: [{ name: 'Тестовая линейка', flavors: [
      { id: 'offline-sample', name: 'Тестовый товар', price: 99, stores: [0],
        stockStatus: ['available', ...Array(10).fill('zero')], stockQuantities: [3, ...Array(10).fill(0)] },
    ] }] }] };
    await fs.writeFile(seed, JSON.stringify(data), { mode: 0o600 });
    const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', SEVER_PROXY_MODE: 'local', SEVER_MANUAL_SYNC: '0',
      SOURCE_DIR: path.join(root, 'source'), SQLITE_PATH: file, CATALOG_IMPORT_PATH: seed };
    await run(process.execPath, ['src/cli.cjs', 'import'], { cwd: root, env });
    await fs.unlink(seed);
    const db = open(file);
    let cookie;
    try { ({ cookie } = testSession(db)); } finally { db.close(); }
    app = spawn(process.execPath, ['src/cli.cjs', 'serve-admin-write'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
    stopping = once(app, 'close');
    const catalog = await new Promise((resolve, reject) => {
      app.once('error', reject);
      app.once('exit', code => reject(Error('catalog exited: ' + code)));
      let output = '';
      app.stdout.on('data', chunk => {
        output += chunk;
        const url = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (url) resolve(url[0]);
      });
    });
    const password = randomBytes(24).toString('hex');
    const basic = 'Basic ' + Buffer.from('synthetic:' + password).toString('base64');
    let clock = Date.now();
    receiver = createReceiver({ storage, user: 'synthetic', password, now: () => clock,
      retention: { hotMs: 100, archiveMs: 100, intervalMs: 60000, minFreeBytes: 0 } });
    receiver.listen(0, '127.0.0.1');
    await once(receiver, 'listening');
    const exchange = 'http://127.0.0.1:' + receiver.address().port;
    assert.notEqual(catalog, exchange);

    const admin = (route, options = {}) => fetch(catalog + route, {
      ...options, headers: { Cookie: cookie, Origin: catalog, ...options.headers },
    });
    async function json(response, status = 200) {
      assert.equal(response.status, status);
      return response.json();
    }
    let ticket;
    async function cml(mode, filename, body) {
      const query = new URLSearchParams({ type: 'catalog', mode });
      if (filename) query.set('filename', filename);
      return fetch(exchange + '/exchange?' + query, {
        method: body === undefined ? 'GET' : 'POST',
        headers: mode === 'checkauth' ? { Authorization: basic } : { Cookie: ticket },
        body,
      });
    }
    async function nextBatch() {
      const response = await cml('checkauth');
      assert.equal(response.status, 200);
      const [result, name, token] = (await response.text()).trimEnd().split('\n');
      assert.equal(result, 'success');
      ticket = name + '=' + token;
      assert.match(await (await cml('init')).text(), /^zip=no\nfile_limit=/);
    }
    await nextBatch();
    const [active] = (await fs.readdir(storage)).filter(name => /^[a-f0-9]{32}$/.test(name));
    const xml = await fs.readFile(path.join(root, 'commerceml', 'fixtures', 'import.xml'));
    const picture = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#168772' } }).png().toBuffer();
    const item = await json(await admin(record));
    const [upload, edit] = await Promise.all([
      cml('file', 'import.xml', xml),
      admin(record, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: item.version, changes: { name: 'Тестовая ручная правка' } }) }),
    ]);
    assert.equal(await upload.text(), 'success\n');
    const updated = await json(edit);
    const [attachment, photo] = await Promise.all([
      cml('file', 'preview.png', picture),
      admin('/api/admin/v1/photo-groups/' + item.photoGroupId + '/photo', { method: 'PUT',
        headers: { 'Content-Type': 'image/png', 'X-Catalog-Version': updated.version }, body: picture }),
    ]);
    assert.equal(await attachment.text(), 'success\n');
    const savedPhoto = await json(photo);
    const catalogData = await json(await admin('/api/catalog/v1/catalog'));
    const catalogProduct = catalogData.categories[0].items[0].flavors[0];
    assert.equal(catalogProduct.displayName, 'Тестовая ручная правка');
    assert.match(catalogProduct.photoUrl, /^\/api\/catalog\/v1\/photos\//);
    const publicPhoto = await admin(catalogProduct.photoUrl);
    assert.equal(publicPhoto.status, 200);
    const webp = Buffer.from(await publicPhoto.arrayBuffer());
    assert.ok(webp.length > 0);
    const hidden = await json(await admin('/api/admin/v1/visibility', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: savedPhoto.version, target: 'products', ids: ['offline-sample'], hidden: true }) }));
    assert.equal(hidden.changed, 1);
    assert.deepEqual((await json(await admin('/api/catalog/v1/catalog'))).categories, []);

    assert.equal(await (await cml('import', 'import.xml')).text(), 'success\n');
    await nextBatch(); // The first exchange omitted complete.
    clock += 101;
    const [backup] = await Promise.all([
      createBackup({ file, directory: backups }),
      receiver.rotateStorage(),
    ]);
    const archived = path.join(storage, '.archive', active);
    const archiveManifest = JSON.parse(await fs.readFile(path.join(archived, 'manifest.json'), 'utf8'));
    for (const [name, bytes] of [['import.xml', xml], ['preview.png', picture]]) {
      const original = archiveManifest.files.find(entry => entry.name === name);
      assert.deepEqual(await fs.readFile(path.join(archived, 'files', original.key)), bytes);
    }
    const finalItem = await json(await admin(record));
    assert.equal(finalItem.name, 'Тестовая ручная правка');
    assert.equal(finalItem.photoUrl, savedPhoto.photoUrl);
    assert.equal(finalItem.individuallyHidden, true);
    assert.equal((await json(await admin('/api/admin/v1/history'))).total, 3);

    await validateBundle(backup.folder, copy => {
      assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(copy.prepare('SELECT count(*) n FROM catalog_product').get().n, 1);
      assert.equal(copy.prepare('SELECT count(*) n FROM admin_operation').get().n, 3);
      assert.equal(copy.prepare('SELECT count(*) n FROM admin_user').get().n, 1);
      const photoBytes = copy.prepare('SELECT contents FROM admin_photo_blob').get().contents;
      assert.deepEqual(Buffer.from(photoBytes), webp);
      const [{ fields }] = copy.prepare('SELECT fields FROM admin_product_override').all();
      assert.equal(JSON.parse(fields).name, finalItem.name);
    });
    for (const route of ['/exchange?type=catalog&mode=checkauth', '/commerceml/fixtures/import.xml',
      '/.archive/' + active + '/manifest.json', '/catalog.sqlite']) {
      const response = await admin(route);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /Тестовая ручная правка/);
    }
    const receiverAdmin = await fetch(exchange + record, { headers: { Authorization: basic, Cookie: ticket } });
    assert.equal(receiverAdmin.status, 404);
    await stopReceiver();
    const restored = await restore(storage, active, path.join(temp, 'recovered'));
    const analysis = await analyze(restored, path.join(temp, 'report'));
    assert.equal(analysis.files.find(entry => entry.name === 'import.xml').analysis, 'imported');
    assert.equal((await json(await admin(record))).name, finalItem.name);
  });

test('deployment templates isolate directories, ports, service identities and retention configuration', async () => {
  const read = name => fs.readFile(path.join(root, 'deploy', name), 'utf8');
  const [receiverUnit, catalogUnit, backupUnit, defaults, caddy] = await Promise.all([
    read('systemd/sever-commerceml.service'), read('systemd/sever-v02.service'),
    read('systemd/sever-backup.service'), read('systemd/retention.conf.example'), read('caddy/sever-v02.caddy'),
  ]);
  assert.match(receiverUnit, /^User=sever-cml$/m);
  assert.match(receiverUnit, /^ReadWritePaths=\/var\/lib\/sever-commerceml$/m);
  assert.match(receiverUnit, /^EnvironmentFile=-\/etc\/sever-commerceml\/retention.conf$/m);
  assert.match(receiverUnit, /^ExecStart=\/usr\/bin\/node \/opt\/sever-commerceml\/receiver.cjs$/m);
  assert.match(catalogUnit, /^User=sever-vape$/m);
  assert.match(catalogUnit, /^Environment=HOST=127\.0\.0\.1 PORT=8766 SEVER_MANUAL_SYNC=0$/m);
  assert.match(catalogUnit, /^ReadWritePaths=\/var\/lib\/sever-vape$/m);
  assert.match(backupUnit, /^ReadWritePaths=\/var\/lib\/sever-vape \/var\/backups\/sever-vape$/m);
  const routes = caddy.split('\n').filter(line => !line.startsWith('#')).join('\n');
  assert.match(routes, /reverse_proxy 127\.0\.0\.1:8766/);
  assert.doesNotMatch(routes, /file_server|18732|\/var\/lib/);
  const env = Object.fromEntries(defaults.split('\n').filter(line => line.startsWith('CML_')).map(line => line.split('=')));
  assert.deepEqual(retentionSettings(env), retentionSettings({}));
  assert.equal(env.CML_MAX_SESSIONS, '64');
});

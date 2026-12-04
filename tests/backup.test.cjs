'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { open,migrate,save } = require('../src/db.cjs');
const { createBackup,restore,validateBundle } = require('../src/backup.cjs');
const { testSession } = require('./admin-session-fixture.cjs');
const data = require('./private-fixture.cjs').data;

function fixture(t, full = false, large = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'sever-backup-'));
  const file = path.join(root,'catalog.sqlite'), directory = path.join(root,'copies');
  const db = open(file);
  const close = () => { if (db.isOpen) db.close(); };
  t.after(()=>{close(); fs.rmSync(root,{recursive:true,force:true});});
  migrate(db);
  const sample = large ? data : {...data,categories:[{...data.categories[0],items:[{
    ...data.categories[0].items[0],flavors:[data.categories[0].items[0].flavors[0]]
  }]}]};
  save(db,sample);
  const session = full ? testSession(db) : null;
  return {root,file,directory,db,close,session};
}

test('online Backup API captures concurrent WAL changes while catalog process keeps serving',async t=>{
  const f = fixture(t,true,true);
  const child = spawn(process.execPath,['src/cli.cjs','serve'],{
    env:{...process.env,PORT:'0',HOST:'127.0.0.1',SQLITE_PATH:f.file},stdio:['ignore','pipe','inherit']
  });
  const closed = once(child,'close');
  try {
    const origin = await new Promise((resolve,reject)=>{
      child.once('error',reject);child.once('exit',code=>reject(Error('catalog exited '+code)));
      child.stdout.on('data',chunk=>{
        const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (url) resolve(url[0]);
      });
    });
    const http = async (endpoint,status) => {
      const response = await fetch(origin+endpoint,{headers:{cookie:f.session.cookie}});
      assert.equal(response.status,status);
      await response.arrayBuffer();
    };
    await http('/api/catalog/v1/catalog',200);
    let writes = 0;
    const pending = createBackup({...f,progress(){
      if (writes++) return;
      f.db.exec("INSERT INTO catalog_sync_log(mode,outcome) VALUES ('stock','synthetic')");
    }});
    await http('/api/catalog/v1/catalog',200);
    const copy = await pending;
    await http('/api/catalog/v1/catalog',200);
    for(const url of ['/backups/'+path.basename(copy.folder)+'/catalog.sqlite','/catalog.sqlite','/manifest.json']) await http(url,404);
    await validateBundle(copy.folder,db=>{
      for (const [table,count] of [['catalog_product',6114],['catalog_store',11],['catalog_stock',67254]]) {
        assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,count);
      }
      assert.equal(db.prepare('SELECT outcome FROM catalog_sync_log').get().outcome,'synthetic');
    });
    assert.ok(writes>1);
  } finally { child.kill(); await closed; }
});

test('restore round trip preserves data, permissions, history, photo and stop-list, and revokes both sessions',async t=>{
  const f = fixture(t,true);
  const p = f.db.prepare('SELECT id,payload FROM catalog_product').get();
  const digest = 'a'.repeat(64);
  f.db.prepare('INSERT INTO admin_photo_blob VALUES (?,?)').run(digest,Buffer.from('fixture'));
  f.db.prepare("INSERT INTO admin_photo_group VALUES ('fixture',?)").run(digest);
  f.db.prepare("INSERT INTO admin_photo_group_member VALUES ('fixture',?)").run(p.id);
  f.db.prepare('INSERT INTO admin_product_override VALUES (?,?)').run(p.id,JSON.stringify({name:'Ручное',hidden:true}));
  f.db.exec(`INSERT INTO admin_category_hidden VALUES ('Категория');
    INSERT INTO admin_operation(happened_at,kind,changes) VALUES ('2026-01-01','photo','[]');
    INSERT INTO admin_operation_actor SELECT 1,id,display_name FROM admin_user;
    INSERT INTO catalog_sync_log(mode,outcome) VALUES ('stock','success');
    INSERT INTO admin_session SELECT 'catalog:fixture',id,4102444800000 FROM admin_user;`);
  const copy = await createBackup(f);
  f.db.exec("DELETE FROM admin_product_override; UPDATE admin_user SET display_name='Изменено'; DELETE FROM admin_photo_group_member; DELETE FROM admin_photo_group;");
  f.close();
  assert.ok(!fs.existsSync(f.file+'-wal'));
  const result = await restore({...f,bundle:copy.folder,confirm:true});
  assert.equal(result.revoked,true);
  await validateBundle(result.safety,db=>assert.equal(db.prepare('SELECT display_name FROM admin_user').get().display_name,'Изменено'));
  const db = open(f.file);
  try {
    assert.equal(db.prepare('SELECT payload FROM catalog_product').get().payload,p.payload);
    assert.deepEqual(db.prepare('SELECT fields FROM admin_product_override').get().fields,'{"name":"Ручное","hidden":true}');
    assert.equal(db.prepare('SELECT count(*) n FROM admin_category_hidden').get().n,1);
    assert.equal(db.prepare('SELECT display_name FROM admin_user').get().display_name,'Fixture');
    assert.ok(db.prepare("SELECT 1 FROM admin_role_permission WHERE role_id='administrator' AND permission_id='accounts.manage'").get());
    assert.equal(db.prepare('SELECT display_name FROM admin_operation_actor').get().display_name,'Fixture');
    assert.equal(db.prepare('SELECT digest FROM admin_photo_group').get().digest,digest);
    assert.equal(db.prepare('SELECT outcome FROM catalog_sync_log').get().outcome,'success');
    assert.equal(db.prepare('SELECT count(*) n FROM admin_session').get().n,0);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally { db.close(); }
});

test('invalid SHA, incompatible schema with correct SHA and low disk space preserve current database',async t=>{
  const f = fixture(t);
  const a = await createBackup(f);
  const low = ()=>({bavail:0n,bsize:4096n});
  await assert.rejects(createBackup({...f,statfs:low}),/Insufficient/);
  f.close();
  await assert.rejects(restore({...f,bundle:a.folder,confirm:true,statfs:low}),/Insufficient/);
  await assert.rejects(restore({...f,bundle:a.folder,confirm:false}),/explicit/);
  const file = path.join(a.folder,'catalog.sqlite');
  fs.appendFileSync(file,Buffer.from('bad'));
  await assert.rejects(restore({...f,bundle:a.folder,confirm:true}),/SHA-256/);
  const wrong = new DatabaseSync(file);
  wrong.exec('PRAGMA user_version=999');
  wrong.close();
  const manifest = path.join(a.folder,'manifest.json');
  const info = JSON.parse(fs.readFileSync(manifest,'utf8'));
  const bytes = fs.readFileSync(file);
  info.bytes=bytes.length;
  info.sha256=createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(manifest,JSON.stringify(info));
  await assert.rejects(restore({...f,bundle:a.folder,confirm:true}),/Incompatible/);
  assert.equal(fs.readdirSync(f.directory).filter(n=>n.startsWith('daily-')).length,1);
  assert.ok(!fs.readdirSync(f.root).some(n=>n.startsWith('.restore')));
});

test('busy database and parallel maintenance are rejected and failed cutover leaves the original data',async t=>{
  const f = fixture(t);
  let parallel;
  const a = await createBackup({...f,progress(){
    parallel ??= assert.rejects(createBackup(f),/busy/);
  }});
  await parallel;
  await assert.rejects(restore({...f,bundle:a.folder,confirm:true}),/busy/);
  f.db.exec("INSERT INTO catalog_sync_log(mode,outcome) VALUES ('full','old')");
  f.close();
  await assert.rejects(restore({...f,bundle:a.folder,confirm:true,rename(){throw Error('injected rename failure');}}),/injected/);
  const safety = fs.readdirSync(f.directory).find(n=>n.startsWith('safety-'));
  assert.ok(safety);
  await validateBundle(path.join(f.directory,safety),db=>assert.equal(db.prepare('SELECT outcome FROM catalog_sync_log').get().outcome,'old'));
  const db = open(f.file);
  try { assert.equal(db.prepare('SELECT outcome FROM catalog_sync_log').get().outcome,'old'); } finally { db.close(); }
});

test('retention keeps seven distinct UTC days and four ISO weeks and does not prune on a failed backup',async t=>{
  const f = fixture(t);
  const dates = ['01-01','01-08','01-15','01-22','01-29','01-30','01-31','02-01','02-02','02-03','02-04','02-05','02-06'];
  for (const day of dates) await createBackup({...f,now:new Date('2026-'+day+'T02:00:00Z')});
  await createBackup({...f,now:new Date('2026-02-06T03:00:00Z')});
  const bundles = () => fs.readdirSync(f.directory).filter(n=>n.startsWith('daily-')).map(n=>n.split('-')[1]);
  assert.deepEqual(bundles(),['20260115','20260122','20260131','20260201','20260202','20260203','20260204','20260205','20260206']
    .map(day=>day+(day==='20260206'?'T030000000Z':'T020000000Z')));
  const current = bundles();
  await assert.rejects(createBackup({...f,statfs:()=>({bavail:0n,bsize:1n})}),/Insufficient/);
  assert.deepEqual(bundles(),current);
});

test('restore rejects an unmanaged WAL writer and recovers committed WAL after a process exits abruptly',async t=>{
  const f = fixture(t);
  const a = await createBackup(f);
  f.close();
  const running = new DatabaseSync(f.file);
  running.exec('PRAGMA journal_mode=WAL; BEGIN IMMEDIATE; INSERT INTO catalog_sync_log(mode,outcome) VALUES (\'stock\',\'unfinished\')');
  try {
    await assert.rejects(restore({...f,bundle:a.folder,confirm:true}),/locked|busy/i);
    assert.ok(fs.existsSync(f.file+'-wal'));
  } finally { running.close(); }
  const { spawnSync } = require('node:child_process');
  const terminated = spawnSync(process.execPath,['-e',`
    const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; INSERT INTO catalog_sync_log(mode,outcome) VALUES ('stock','committed')");
    process.exit(0);
  `,f.file]);
  assert.equal(terminated.status,0);
  assert.ok(fs.statSync(f.file+'-wal').size>0);
  const restored = await restore({...f,bundle:a.folder,confirm:true});
  assert.ok(!fs.existsSync(f.file+'-wal'));
  assert.ok(!fs.existsSync(f.file+'-shm'));
  await validateBundle(restored.safety,db=>assert.equal(db.prepare('SELECT outcome FROM catalog_sync_log').get().outcome,'committed'));
  const db = open(f.file);
  try { assert.equal(db.prepare('SELECT count(*) n FROM catalog_sync_log').get().n,0); } finally { db.close(); }
});

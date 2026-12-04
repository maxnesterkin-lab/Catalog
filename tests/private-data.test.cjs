'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { open } = require('../src/db.cjs');
const { testSession } = require('./admin-session-fixture.cjs');
const { STORE_ORDER } = require('../src/warehouses.cjs');

const root = path.resolve(__dirname,'..');
const run = promisify(execFile);
const cli = 'src/cli.cjs';

test('private import rejects implicit, exposed and symlinked snapshots and serves SQLite without the seed',async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'sever-private-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const state = path.join(dir,'state');
  const source = path.join(dir,'http-root');
  const file = path.join(state,'inventory.sqlite');
  const seed = path.join(dir,'snapshot.json');
  const env = {...process.env,PORT:'0',HOST:'127.0.0.1',SEVER_PROXY_MODE:'local',SEVER_MANUAL_SYNC:'0',
    SOURCE_DIR:source, SQLITE_PATH:file,CATALOG_IMPORT_PATH:''};
  await fs.cp(path.join(root,'source','preview'),path.join(source,'preview'),{recursive:true});
  const data = {stores:STORE_ORDER,categories:[{name:'Жидкости',items:[{name:'Тестовая группа',flavors:[
    {id:'private-sample',name:'Тестовый товар',price:999,stores:[0],
      stockStatus:['available',...Array(10).fill('zero')],stockQuantities:[2,...Array(10).fill(0)]}
  ]}]}]};
  const exposed = path.join(source,'data.json');
  await fs.writeFile(exposed,JSON.stringify(data),{mode:0o600});
  const importFile = value => run(process.execPath,[cli,'import'],{env:{...env,CATALOG_IMPORT_PATH:value},cwd:root});
  await assert.rejects(importFile(''),/CATALOG_IMPORT_PATH/);
  await assert.rejects(importFile('data.json'),/absolute path/);
  await assert.rejects(importFile(exposed),/outside the application/);
  if(process.platform!=='win32'){
    await fs.symlink(exposed,seed);
    await assert.rejects(importFile(seed),/outside the application/);
    await fs.unlink(seed);
    await fs.writeFile(seed,JSON.stringify(data),{mode:0o644});
    await fs.chmod(seed,0o644);
    await assert.rejects(importFile(seed),/private regular file/);
    await fs.chmod(seed,0o600);
  } else {
    await fs.writeFile(seed,JSON.stringify(data));
  }
  await assert.rejects(fs.access(file),{code:'ENOENT'});
  await importFile(seed);
  await assert.rejects(importFile(seed),/already imported/);
  await fs.unlink(seed);
  const db = open(file);
  let cookie;
  try {
    ({cookie}=testSession(db));
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally { db.close(); }
  const child = spawn(process.execPath,[cli,'serve'],{env,cwd:root,stdio:['ignore','pipe','inherit']});
  const stopped = once(child,'close');
  try {
    const origin = await new Promise((resolve,reject)=>{
      child.once('error',reject);child.once('exit',code=>reject(Error('server exited with '+code)));
      child.stdout.on('data',data=>{
        const url=String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
        if(url) resolve(url[0]);
      });
    });
    const dataResponse=await fetch(origin+'/data.json',{headers:{cookie}});
    assert.equal(dataResponse.status,200);
    const catalog=await dataResponse.json();
    assert.equal(catalog.categories[0].items[0].flavors[0].id,'private-sample');
    assert.doesNotMatch(JSON.stringify(catalog),/stockQuantities/);
    for(const url of ['/source/data.json','/snapshot.json','/inventory.sqlite','/inventory.sqlite-wal','/inventory.sqlite-shm','/backups/archive.zip','/.env','/commerceml/import.xml']) {
      assert.equal((await fetch(origin+url,{headers:{cookie}})).status,404);
    }
    assert.equal((await fetch(origin+'/data.json')).status,401);
  } finally {
    child.kill(); await stopped;
  }
});

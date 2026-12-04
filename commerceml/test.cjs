'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createReceiver, sessionLimitFromEnv } = require('./receiver.cjs');
const { analyze } = require('./analyze.cjs');
const { rotate, restore, retentionSettings } = require('./retention.cjs');

const xml = fs.readFileSync(path.join(__dirname,'fixtures/import.xml'));
const offers = fs.readFileSync(path.join(__dirname,'fixtures/offers.xml'));
async function client(t, limits = {}, options = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-'));
  const storage = path.join(temp,'private');
  const password = crypto.randomBytes(24).toString('hex');
  let clock = Date.now(), server, origin, ticket = '';
  const events = [];
  const config = { storage, user:'synthetic', password, limits, now:() => clock, log:event => events.push(event), ...options };
  const start = async () => {
    server = createReceiver(config);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  };
  const stop = async () => {
    if (server?.listening) {
      const closed = once(server,'close');
      server.close(); server.closeAllConnections();
      await closed;
    }
  };
  await start();
  t.after(async () => { await stop(); fs.rmSync(temp,{recursive:true,force:true}); });
  const call = async (mode, name, data, headers = {}) => {
    const params = new URLSearchParams({type:'catalog',mode});
    if (name) params.set('filename',name);
    const res = await fetch(origin + '/exchange?' + params, {method:mode === 'file' ? 'POST' : 'GET',body:data,
      headers:{Cookie:ticket,...headers}});
    return { status:res.status,text:await res.text() };
  };
  const basic = 'Basic ' + Buffer.from('synthetic:' + password).toString('base64');
  const login = async () => {
    const r = await call('checkauth',null,undefined,{Authorization:basic});
    if (r.status === 200) {
      const [success,k,v] = r.text.trimEnd().split('\n');
      assert.equal(success,'success'); assert.match(v,/^[a-f0-9]{64}$/); ticket = k + '=' + v;
    }
    return r;
  };
  const init = async () => { assert.equal((await login()).status,200); assert.equal((await call('init')).status,200); };
  const sessionDirs = () => fs.readdirSync(storage).filter(x => !x.startsWith('.')).map(x => path.join(storage,x));
  return { temp,storage,config,events,rotate:()=>server.rotateStorage(),start,stop,call,login,init,sessionDirs,advance:ms => { clock += ms; },
    get origin() { return origin; },get ticket() { return ticket; } };
}
test('checkauth, init, XML receipt, import and optional completion',async t => {
  const c = await client(t);
  await c.login();
  assert.equal((await c.call('import','a.xml')).status,409);
  assert.equal((await c.call('init')).text,'zip=no\nfile_limit=1048576\n');
  assert.equal((await c.call('file','a.xml',xml)).text,'success\n');
  assert.equal((await c.call('complete')).status,409);
  for (const mode of ['import','import','complete','complete']) assert.equal((await c.call(mode,'a.xml')).text,'success\n');
  const dir = c.sessionDirs()[0];
  const m = JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
  assert.equal(m.state,'complete'); assert.deepEqual(fs.readFileSync(path.join(dir,'files',m.files[0].key)),xml);
  assert.ok(!JSON.stringify(m).includes(c.ticket.split('=')[1]));
});
test('all catalog phases require authentication; wrong password, unsupported orders',async t => {
  const c = await client(t);
  assert.equal((await c.call('checkauth',null,undefined,{Authorization:'Basic YmFk'})).status,401);
  for (const mode of ['init','file','import','complete']) assert.equal((await c.call(mode,'a.xml',mode === 'file' ? xml : undefined)).status,401);
  assert.equal((await fetch(c.origin + '/exchange?type=sale&mode=query')).status,404);
});
test('authentication failures are bounded independently of forwarded addresses',async t => {
  const c = await client(t);
  for (let i=0;i<10;i++) assert.equal((await c.call('checkauth',null,undefined,{'X-Forwarded-For':String(i)})).status,401);
  assert.equal((await c.login()).status,429);
  c.advance(60001);
  assert.equal((await c.login()).status,200);
});
test('multipart across a UTF-8 character, sealed retransmission, duplicate import',async t => {
  const c = await client(t);
  await c.init();
  const cut = xml.indexOf(Buffer.from('К'))+1;
  for (const b of [xml.subarray(0,cut),xml.subarray(cut)]) assert.equal((await c.call('file','a.xml',b)).status,200);
  assert.equal((await c.call('import','a.xml')).status,200);
  assert.equal((await c.call('file','a.xml',xml)).status,409);
  assert.equal((await c.call('file','b.xml',xml)).status,200);
  assert.equal((await c.call('file','b.xml',xml)).status,200);
  assert.equal((await c.call('import','b.xml')).status,200);
  assert.equal((await c.call('file','b.xml',xml)).status,200);
  assert.equal((await c.call('init')).status,200);
  assert.equal((await c.call('import','a.xml')).status,200);
});
test('ambiguous unnumbered retry preserves evidence and blocks import',async t => {
  const c = await client(t); await c.init();
  for (const data of ['first','second']) assert.equal((await c.call('file','a.xml',data)).status,200);
  assert.equal((await c.call('file','a.xml','first')).status,409);
  assert.equal((await c.call('import','a.xml')).status,400);
  const dir = c.sessionDirs()[0];
  assert.equal(fs.readFileSync(path.join(dir,'files',fs.readdirSync(path.join(dir,'files'))[0]),'utf8'),'firstsecond');
});
test('dropped HTTP body never appears as a committed part',async t => {
  const c = await client(t); await c.init();
  const req = http.request(c.origin + '/exchange?type=catalog&mode=file&filename=a.xml',
    {method:'POST',headers:{Cookie:c.ticket,'Content-Length':'1024'}});
  req.on('error',()=>{});
  req.write('partial');
  for (let i=0;i<100;i++) {
    if ((await c.call('init')).status === 409) break;
    await new Promise(r=>setTimeout(r,5));
    assert.ok(i < 99,'upload acquired session');
  }
  const busy = await c.login();
  assert.deepEqual(busy,{ status:409,text:'failure\nexchange-active\n' });
  const closed = new Promise(resolve => req.once('close',resolve));
  req.destroy();
  await closed;
  let r;
  for (let i=0;i<100;i++) {
    r = await c.call('file','a.xml',xml);
    if (r.status !== 409) break;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.equal(r.status,200); assert.equal((await c.call('import','a.xml')).status,200);
  const abort = c.events.find(e=>e.mode==='file' && e.reason==='connection-closed');
  assert.equal(abort?.status,null);
  assert.equal(abort.bytes,Buffer.byteLength('partial'));
});
test('idle timeout and restart invalidate tokens and isolate retained uploads',async t => {
  const c = await client(t,{idle:100}); await c.init();
  await c.call('file','a.xml','x');
  c.advance(101); assert.equal((await c.call('init')).status,401);
  await c.init(); await c.stop(); await c.start();
  assert.equal((await c.call('init')).status,401); await c.init();
  assert.equal(c.sessionDirs().length,3); assert.equal((await c.call('import','a.xml')).status,400);
});
test('a second checkauth replaces an initialized session without files and revokes its cookie',async t => {
  const c = await client(t);
  await c.init();
  const previous = c.ticket;
  const [dir] = c.sessionDirs();
  const r = await c.login();
  assert.equal(r.status,200);
  assert.notEqual(c.ticket,previous);
  assert.equal((await c.call('file','a.xml',xml)).status,409);
  assert.equal((await c.call('init',null,undefined,{Cookie:previous})).status,401);
  assert.equal((await c.call('init')).text,'zip=no\nfile_limit=1048576\n');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
  assert.equal(manifest.state,'superseded');
  assert.deepEqual(manifest.files,[]);
});
test('conflicting exchanges and shared storage are rejected',async t => {
  const c = await client(t);
  const attempts = await Promise.all([c.login(),c.login()]);
  assert.deepEqual(attempts.map(x=>x.status),[200,200]);
  const tickets = attempts.map(r=>r.text.trimEnd().split('\n').slice(1).join('='));
  assert.notEqual(tickets[0],tickets[1]);
  const results = await Promise.all(tickets.map(Cookie=>c.call('init',null,undefined,{Cookie})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);
  const Cookie = tickets[results.findIndex(r=>r.status===200)];
  assert.equal((await c.call('file','a.xml',xml,{Cookie})).status,200);
  assert.equal((await c.login()).status,409);
  assert.equal((await c.call('import','a.xml',undefined,{Cookie})).status,200);
  assert.equal((await c.call('complete',null,undefined,{Cookie})).status,200);
  assert.throws(()=>createReceiver(c.config),/EEXIST/);
});
test('malformed XML, DTD, unsupported encoding, invalid UTF-8 and excessive depth fail validation',async t => {
  const c = await client(t); await c.init();
  const samples = ['<broken', '<!DOCTYPE a><КоммерческаяИнформация/>',
    '<?xml version="1.0" encoding="windows-1251"?><КоммерческаяИнформация/>',Buffer.from([255]),
    '<КоммерческаяИнформация>' + '<a>'.repeat(66) + '</a>'.repeat(66) + '</КоммерческаяИнформация>'];
  for (const [i,s] of samples.entries()) {
    const name = i + '.xml';
    assert.equal((await c.call('file',name,s)).status,200); assert.equal((await c.call('import',name)).status,422);
  }
});
test('chunk, file, session and persistent archive limits',async t => {
  const c = await client(t,{chunk:4,file:6,session:8,archive:10}); await c.init();
  for (const [name,data,status] of [['a.xml','12345',413],['a.xml','1234',200],['a.xml','345',413],['b.xml','5678',200],['c.xml','9',413]]) {
    assert.equal((await c.call('file',name,data)).status,status);
  }
  await c.stop(); await c.start(); await c.init(); assert.equal((await c.call('file','a.xml','abc')).status,413);
});
test('path escape, ZIP, public reads and foreign storage are rejected',async t => {
  const c = await client(t); await c.init();
  for (const name of ['../test.xml','/root.xml','x\\bad.xml','%2e%2e/a.xml','dir//b.xml','data.zip','x\0.xml']) assert.equal((await c.call('file',name,'x')).status,400);
  assert.equal((await c.call('file','import_files/01/фото.jpg',Buffer.from([0,5]))).status,200);
  assert.equal((await fetch(c.origin + '/files/import_files/01/фото.jpg')).status,404);
  assert.throws(()=>createReceiver({...c.config,storage:c.temp}),/empty/);
});
test('offline report resolves classifier across files and separates missing, negative and zero',async t => {
  const c = await client(t); await c.init();
  for (const [name,data] of [['offers.xml',offers],['import.xml',xml]]) {
    await c.call('file',name,data); assert.equal((await c.call('import',name)).status,200);
  }
  const ref = path.join(c.temp,'retail.json');
  fs.writeFileSync(ref,JSON.stringify({categories:[{items:[{flavors:[{id:'100'},{id:'101'}]}]}]}));
  const dest = path.join(c.temp,'report');
  const s = await analyze(c.sessionDirs()[0],dest,ref);
  assert.deepEqual(s.counts,{product:2,offer:3,variantOffers:1,category:2,priceType:1,warehouse:2});
  assert.equal(s.duplicateOccurrences,1); assert.equal(s.unknownReferences,1); assert.equal(s.prices,1);
  assert.deepEqual(s.retail,{referenceIds:2,exact:2,unmatched:1});
  assert.equal(s.warehouses.find(w=>w.id==='W1').negative,1); assert.equal(s.warehouses.find(w=>w.id==='W1').positive,1);
  assert.equal(s.warehouses.find(w=>w.id==='W2').zero,1); assert.equal(s.warehouses.find(w=>w.id==='W2').absentRows,2);
  assert.equal(s.warehouses.find(w=>w.id==='X').missingQuantity,1);
  assert.deepEqual(s.files.map(f=>f.changeFlags[0].value),['true','false']);
  assert.ok(s.files.every(f=>f.version==='2.10'));
  const rows = fs.readFileSync(path.join(dest,'records.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.find(r=>r.flags?.Скрыт).flags,{Статус:'Удален',Скрыт:'true'});
  assert.equal(rows.find(r=>r.prices?.length).prices[0].value,'120.50');
  assert.equal(s.files[0].bytes,offers.length);
});
test('real isolated SQLite unchanged; only loopback client traffic during exchange',async t => {
  const c = await client(t);
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = path.join(c.temp,'control.sqlite');
  const db = new DatabaseSync(sqlite);
  db.exec('CREATE TABLE control (v TEXT); INSERT INTO control VALUES (\'untouched\')'); db.close();
  const before = fs.readFileSync(sqlite);
  const hosts = [];
  const connect = net.Socket.prototype.connect;
  t.mock.method(net.Socket.prototype,'connect',function(...args) {
    const o = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = o.host || o.hostname;
    hosts.push(host);
    assert.equal(host,'127.0.0.1');
    return connect.apply(this,args);
  });
  await c.init(); await c.call('file','a.xml',xml); assert.equal((await c.call('import','a.xml')).status,200);
  assert.ok(hosts.length); assert.deepEqual(fs.readFileSync(sqlite),before);
  const check = new DatabaseSync(sqlite,{readOnly:true}); assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check,'ok'); check.close();
});
test('offline inspection distinguishes complete but unimported XML from interrupted files',async t => {
  const c = await client(t); await c.init();
  await c.call('file','a.xml',xml); await c.call('file','b.xml','<');
  const dir = c.sessionDirs()[0];
  const before = fs.readFileSync(path.join(dir,'manifest.json'));
  const s = await analyze(dir,path.join(c.temp,'report'));
  assert.deepEqual(s.files.map(f=>f.analysis),['offline-only','incomplete-invalid-or-unsupported']);
  assert.ok(s.files.every(f=>!f.validated)); assert.equal(s.counts.product,2);
  assert.deepEqual(fs.readFileSync(path.join(dir,'manifest.json')),before);
});
test('synthetic Alpha 8 scale: 6114 IDs, eleven warehouses, 67254 reported quantities',async t => {
  const c = await client(t); await c.init();
  const ids = Array.from({length:11},(_,i)=>'W' + i);
  const stores = ids.map(id=>'<Склад><Ид>' + id + '</Ид></Склад>').join('');
  const stock = ids.map(id=>'<Склад ИдСклада="' + id + '" КоличествоНаСкладе="1"/>').join('');
  const items = Array.from({length:6114},(_,i)=>'<Предложение><Ид>' + i + '</Ид>' + stock + '</Предложение>').join('');
  const data = Buffer.from('<КоммерческаяИнформация><Склады>' + stores + '</Склады><Предложения>' + items + '</Предложения></КоммерческаяИнформация>');
  for (let n=0;n<data.length;n+=1048576) assert.equal((await c.call('file','large.xml',data.subarray(n,n+1048576))).status,200);
  assert.equal((await c.call('import','large.xml')).status,200);
  const s = await analyze(c.sessionDirs()[0],path.join(c.temp,'report'));
  assert.equal(s.stockRows,67254); assert.equal(s.uniqueIds.offer,6114); assert.equal(s.uniqueIds.warehouse,11);
  assert.ok(s.warehouses.every(w=>w.positive === 6114 && w.absentRows === 0)); assert.equal(s.unknownReferences,0);
});

test('bad credentials and session quota do not revoke the existing empty cookie',async t => {
  const c = await client(t,{sessions:1});
  await c.init();
  const ticket = c.ticket;
  assert.equal((await c.call('checkauth',null,undefined,{Authorization:'Basic YmFk'})).status,401);
  assert.equal((await c.login()).status,507);
  assert.equal(c.ticket,ticket);
  assert.equal((await c.call('init')).status,200);
  const manifest = JSON.parse(fs.readFileSync(path.join(c.sessionDirs()[0],'manifest.json')));
  assert.equal(manifest.state,'open');
});

test('diagnostics log fixed fields and observed bytes without leaking request data',async t => {
  const c = await client(t,{chunk:1024});
  await c.init();
  const old = c.ticket;
  await c.init();
  assert.equal((await c.call('init',null,undefined,{Cookie:old})).status,401);
  const secret = 'never-log-this';
  await c.call(secret,null,undefined,{Authorization:'Basic '+secret});
  await c.call('file',secret+'.xml',secret);
  await c.call('file','too-big.xml',Buffer.alloc(1025));
  await c.call('file','',secret);
  assert.deepEqual(c.events.map(({mode,status,reason,bytes})=>[mode,status,reason,bytes]),[
    ['checkauth',200,null,0],['init',200,null,0],['checkauth',200,'empty-session-replaced',0],
    ['init',200,null,0],['init',401,'authentication',0],['unknown',400,'unsupported-mode',0],
    ['file',200,null,Buffer.byteLength(secret)],['file',413,'chunk-limit',0],['file',400,'invalid-filename',0],
  ]);
  assert.ok(c.events.every(e=>new Date(e.time).toISOString()===e.time));
  for (const value of [secret,c.config.password,old.split('=')[1],c.ticket.split('=')[1]]) {
    assert.ok(!JSON.stringify(c.events).includes(value));
  }
});

test('Saby sequence accepts the next batch without complete and preserves all previous files',async t => {
  const c = await client(t);
  await c.init();
  const original = c.ticket;
  const [first] = c.sessionDirs();
  const images = [[325896,'first.jpg'],[13185,'second.jpg'],[608857,'third.jpg']];
  const v207 = Buffer.from(xml.toString().replace('2.10','2.07'));
  const catalog = Buffer.concat([v207,Buffer.alloc(177031-v207.length,32)]);
  const files = [['import0_1.xml',catalog],...images.map(([size,name])=>[name,Buffer.alloc(size,7)])];
  for (const [name,data] of files) assert.equal((await c.call('file',name,data)).status,200);
  assert.equal((await c.call('import','import0_1.xml')).status,200);
  c.advance(2000);
  assert.equal((await c.login()).status,200);
  assert.equal((await c.call('init')).status,200);
  assert.equal((await c.call('import','import0_1.xml',undefined,{Cookie:original})).status,401);
  assert.equal((await c.call('file','offers.xml',offers)).status,200);
  assert.equal((await c.call('import','offers.xml')).status,200);
  const old = JSON.parse(fs.readFileSync(path.join(first,'manifest.json')));
  assert.equal(old.state,'rotated-after-import');
  assert.equal(old.files.length,4);
  for (const file of old.files) {
    assert.deepEqual(fs.readFileSync(path.join(first,'files',file.key)),new Map(files).get(file.name));
  }
  assert.equal(old.files.find(f=>f.name==='import0_1.xml').imported,true);
  assert.ok(c.events.some(e=>e.mode==='checkauth' && e.reason==='imported-session-closed' && e.status===200));
  const [next] = c.sessionDirs().filter(dir=>dir!==first);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(next,'manifest.json'))).files.map(f=>f.name),['offers.xml']);
});

test('unvalidated XML, later images and wrong credentials preserve the active cookie',async t => {
  const c = await client(t);
  await c.init();
  const ticket = c.ticket;
  assert.equal((await c.call('file','first.xml',xml)).status,200);
  assert.equal((await c.call('file','later.xml',offers.subarray(0,40))).status,200);
  assert.equal((await c.call('import','first.xml')).status,200);
  assert.equal((await c.call('import','first.xml')).status,200);
  assert.equal((await c.call('import','later.xml')).status,422);
  assert.equal((await c.login()).status,409);
  assert.equal((await c.call('file','later.xml',offers.subarray(40))).status,200);
  assert.equal((await c.call('import','later.xml')).status,200);
  assert.equal((await c.call('file','late.jpg',Buffer.from([1,2,3]))).status,200);
  assert.equal((await c.login()).status,409);
  assert.equal((await c.call('import','later.xml')).status,200);
  assert.equal((await c.call('checkauth',null,undefined,{Authorization:'Basic YmFk'})).status,401);
  assert.equal(c.ticket,ticket);
  assert.equal((await c.call('import','first.xml')).status,200);
  assert.equal((await c.login()).status,200);
});

test('a later broken POST blocks reauthorization during the write and until a successful retry and import',async t => {
  const c = await client(t);
  await c.init();
  assert.equal((await c.call('file','a.xml',xml)).status,200);
  assert.equal((await c.call('import','a.xml')).status,200);
  const [dir] = c.sessionDirs();
  const req = http.request(c.origin+'/exchange?type=catalog&mode=file&filename=b.xml',
    {method:'POST',headers:{Cookie:c.ticket,'Content-Length':'1024'}});
  req.on('error',()=>{});
  req.write('partial');
  for(let i=0;i<100;i++){
    if((await c.call('init')).status===409) break;
    assert.ok(i<99,'upload acquired session');
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.equal((await c.login()).status,409);
  const closed = new Promise(resolve=>req.once('close',resolve));
  req.destroy();
  await closed;
  for(let i=0;i<100;i++){
    if((await c.call('init')).status===200) break;
    assert.ok(i<99,'upload released session');
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.equal((await c.login()).status,409);
  assert.equal((await c.call('complete')).status,409);
  const old = JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
  assert.deepEqual(old.files.map(f=>f.name),['a.xml']);
  assert.equal((await c.call('file','b.xml',offers)).status,200);
  assert.equal((await c.login()).status,409);
  assert.equal((await c.call('import','b.xml')).status,200);
  assert.equal((await c.login()).status,200);
});

test('same filename and IDs from separate organization exports stay in separate sessions and reports',async t => {
  const c = await client(t);
  const manifests=[];
  for(const name of ['Организация А','Организация Б']){
    await c.init();
    const dir=c.sessionDirs().find(item=>!manifests.some(m=>m.dir===item));
    const data=Buffer.from(xml.toString().replace('<Классификатор>','<Классификатор><Владелец><Ид>'+name+'</Ид></Владелец>'));
    assert.equal((await c.call('file','import0_1.xml',data)).status,200);
    assert.equal((await c.call('import','import0_1.xml')).status,200);
    manifests.push({dir,data});
  }
  const summaries=[];
  for(const [i,{dir,data}] of manifests.entries()){
    const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
    assert.equal(manifest.state,i===0?'rotated-after-import':'open');
    assert.deepEqual(fs.readFileSync(path.join(dir,'files',manifest.files[0].key)),data);
    summaries.push(await analyze(dir,path.join(c.temp,'organization-'+i)));
  }
  assert.notEqual(summaries[0].session,summaries[1].session);
  assert.equal(summaries[0].counts.product,summaries[1].counts.product);
});

test('archive quota denial preserves an imported session and its token',async t => {
  const c = await client(t,{sessions:1});
  await c.init();
  const ticket = c.ticket;
  assert.equal((await c.call('file','a.xml',xml)).status,200);
  assert.equal((await c.call('import','a.xml')).status,200);
  assert.equal((await c.login()).status,507);
  assert.equal(c.ticket,ticket);
  assert.equal((await c.call('import','a.xml')).status,200);
  const manifest=JSON.parse(fs.readFileSync(path.join(c.sessionDirs()[0],'manifest.json')));
  assert.equal(manifest.state,'open');
  assert.equal(manifest.files[0].imported,true);
});

test('startup session limit defaults to 64 and validates the bounded decimal range',() => {
  assert.equal(sessionLimitFromEnv(undefined),64);
  for (const n of [1,64,512]) assert.equal(sessionLimitFromEnv(String(n)),n);
  for (const value of ['', '0','513','-1','1.5','1e2','0x40',' 64','64 ','064','64\n','9999999999']) {
    assert.throws(()=>sessionLimitFromEnv(value),/CML_MAX_SESSIONS.*1 to 512/);
  }
});

test('default archive limit persists across restarts',async t => {
  const c = await client(t);
  for(let i=0;i<64;i++) assert.equal((await c.login()).status,200);
  assert.equal((await c.login()).status,507);
  await c.stop();
  await c.start();
  assert.equal((await c.login()).status,507);
  assert.equal(c.sessionDirs().length,64);
});

test('512 permits a test run beyond the default and still rejects the next session at capacity',async t => {
  const c = await client(t,{sessions:sessionLimitFromEnv('512')});
  for(let i=0;i<512;i++) assert.equal((await c.login()).status,200);
  const ticket = c.ticket;
  assert.equal((await c.login()).status,507);
  assert.equal((await c.call('init',null,undefined,{Cookie:ticket})).status,200);
  assert.equal(c.sessionDirs().length,512);
});

const retention = {hotMs:100,archiveMs:100,intervalMs:60000,minFreeBytes:0};
const archived = c => path.join(c.storage,'.archive');

test('rotation preserves inactive raw files and reports, leaves the current session alone and restores for analysis',async t=>{
  const c=await client(t,{}, {retention});
  await c.init();
  const [first]=c.sessionDirs();
  await c.call('file','a.xml',xml);
  await c.call('import','a.xml');
  await c.init();
  const [current]=c.sessionDirs().filter(dir=>dir!==first);
  await c.call('file','unprocessed.xml','<');
  fs.mkdirSync(path.join(first,'reports'));
  fs.writeFileSync(path.join(first,'reports','summary.json'),'{"test":"report"}');
  c.advance(101);
  await c.rotate();
  assert.deepEqual(c.sessionDirs(),[current]);
  const id=path.basename(first);
  const former=path.join(archived(c),id);
  assert.throws(()=>fs.statSync(first),{code:'ENOENT'});
  assert.equal(fs.readFileSync(path.join(former,'reports','summary.json'),'utf8'),'{"test":"report"}');
  assert.equal(c.events.at(-1).archived,1);
  assert.equal(c.events.at(-1).active,1);
  await assert.rejects(restore(c.storage,id,path.join(c.temp,'during-run')),{code:'EEXIST'});
  await c.stop();
  const restored=await restore(c.storage,id,path.join(c.temp,'restored'));
  const manifest=JSON.parse(fs.readFileSync(path.join(restored,'manifest.json')));
  assert.deepEqual(fs.readFileSync(path.join(restored,'files',manifest.files[0].key)),xml);
  assert.equal((await analyze(restored,path.join(c.temp,'analysis'))).files[0].analysis,'imported');
  fs.writeFileSync(path.join(former,'files',manifest.files[0].key),Buffer.alloc(xml.length));
  await assert.rejects(restore(c.storage,id,path.join(c.temp,'corrupt')),/integrity/);
});

test('expired unchecked payload is preserved, verified empty archive expires after retention',async t=>{
  const c=await client(t,{idle:100}, {retention});
  await c.init();
  const [empty]=c.sessionDirs();
  await c.init();
  const [pending]=c.sessionDirs().filter(dir=>dir!==empty);
  await c.call('file','incomplete.xml','<');
  c.advance(101);
  await c.rotate(); // Idle active session becomes expired.
  c.advance(101);
  await c.rotate();
  const payload=path.join(archived(c),path.basename(pending));
  assert.equal(JSON.parse(fs.readFileSync(path.join(payload,'.integrity.json'))).classification,'interrupted');
  c.advance(101);
  await c.rotate();
  assert.deepEqual(fs.readdirSync(archived(c)),[path.basename(pending)]);
  assert.equal(c.events.at(-1).result.retainedPastDue,1);
});

test('archive rotation frees session slots without bypassing combined byte or disk limits',async t=>{
  let available=100000;
  const c=await client(t,{idle:100,sessions:1,archive:4096}, {retention,statfs:()=>({bavail:available,bsize:1})});
  await c.init();
  assert.equal((await c.call('file','part.xml',Buffer.alloc(4000,65))).status,200);
  assert.equal((await c.login()).status,409);
  c.advance(101);
  await c.rotate();
  c.advance(101);
  await c.rotate();
  assert.equal(c.events.at(-1).result.skippedForCapacity,1);
  assert.equal((await c.login()).status,507);
  const d=await client(t,{idle:100,sessions:1,archive:8192},{retention,statfs:()=>({bavail:available,bsize:1})});
  await d.init(); await d.call('file','part.xml',Buffer.alloc(4000,65));
  d.advance(101);await d.rotate();d.advance(101);await d.rotate();
  assert.equal(d.events.at(-1).result.archived,1);
  await d.stop();await d.start();
  await d.init();
  assert.equal((await d.call('file','large.xml',Buffer.alloc(5000,66))).status,413);
  available=0;
  assert.equal((await d.call('file','small.xml',Buffer.from('x'))).text,'failure\ndisk-space-limit\n');
});

test('interrupted archive move and stale staging file leave the source intact and are retryable',async t=>{
  const c=await client(t,{}, {retention});
  await c.init();
  const [dir]=c.sessionDirs();
  await c.call('file','a.xml',xml);
  await c.call('import','a.xml');
  await c.init();
  c.advance(101);
  await c.stop();
  fs.writeFileSync(path.join(dir,'.integrity.json.next'),'truncated index');
  const args={activeId:()=>path.basename(c.sessionDirs().find(folder=>folder!==dir)),
    now:Date.now()+10000,hotMs:100,archiveMs:100,cap:64*1024*1024};
  const failed=await rotate(c.storage,archived(c),{...args,move(){throw Error('interrupted');}});
  assert.equal(failed.failed,1);
  assert.ok(fs.existsSync(dir));
  assert.equal(fs.readdirSync(archived(c)).length,0);
  await c.start();await c.rotate();
  assert.ok(fs.existsSync(path.join(archived(c),path.basename(dir),'manifest.json')));
});

test('retention parameters default to 24h / 7d / 15min and reject invalid values',()=>{
  assert.deepEqual(retentionSettings({}),{hotMs:86400000,archiveMs:604800000,intervalMs:900000,minFreeBytes:67108864});
  for(const name of ['CML_HOT_HOURS','CML_ARCHIVE_DAYS','CML_ROTATION_MINUTES','CML_MIN_FREE_MIB']){
    for(const value of ['0','-1','1.2','999999','']) assert.throws(()=>retentionSettings({[name]:value}),new RegExp(name));
  }
});

test('automatic rotation keeps an active write and other receivers out of storage',async t=>{
  const c=await client(t,{idle:100},{retention:{...retention,intervalMs:10}});
  await c.init();
  const [previous]=c.sessionDirs();
  await c.init();
  const [current]=c.sessionDirs().filter(dir=>dir!==previous);
  const req=http.request(c.origin+'/exchange?type=catalog&mode=file&filename=a.xml',
    {method:'POST',headers:{Cookie:c.ticket,'Content-Length':xml.length}});
  req.on('error',()=>{});
  t.after(()=>req.destroy());
  req.write(xml.subarray(0,1));
  let busy=false;
  for(let i=0;i<100 && !busy;i++) busy=(await c.call('init')).status===409;
  assert.ok(busy);
  assert.equal((await c.login()).status,409);
  assert.throws(()=>createReceiver(c.config),{code:'EEXIST'});
  c.advance(201);
  for(let i=0;i<100 && !c.events.some(event=>event.type==='rotation' && event.result?.archived===1);i++){
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.ok(c.events.some(event=>event.type==='rotation' && event.result?.archived===1));
  assert.deepEqual(c.sessionDirs(),[current]);
  const response=once(req,'response');
  req.end(xml.subarray(1));
  const [res]=await response;
  res.resume();
  assert.equal(res.statusCode,200);
  assert.equal((await c.call('import','a.xml')).status,200);
  await c.rotate();
});

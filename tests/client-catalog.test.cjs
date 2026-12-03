'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const { open,migrate,save,saveFull } = require('../src/db.cjs');
const { createStaffServer } = require('../src/client-http.cjs');
const { createAdminHandler } = require('../src/admin-api.cjs');
const { visibleStores } = require('../src/client-catalog.cjs');
const { testSession } = require('./admin-session-fixture.cjs');
const { STORE_ORDER } = require('../src/warehouses.cjs');
const source = path.resolve(__dirname,'../source');
const endpoint = '/api/catalog/v1/catalog';
const productPath = '/api/admin/v1/products/101';

async function fixture(t,withAdmin=true) {
  const temp = await fs.mkdtemp(path.join(tmpdir(),'staff-catalog-'));
  const file = path.join(temp,'catalog.sqlite');
  const db = open(file);
  const stores = [...STORE_ORDER].reverse().concat('SI Орликовой');
  const item = (id,name) => ({id,name,price:150,priceStatus:'retained_confirmed',sourceName:name,
    stockStatus:stores.map((_,i)=>i===0 || i===11?'available':i===1?'negative':'zero'),stockQuantities:[12,0,0,0,0,0,0,0,0,0,0,21],
    negativeBalances:{1:-7},stores:[0,11],purchaseCost:'private-sentinel',storePrices:{0:{price:160,supplier:'private-sentinel'},11:{price:9999}}});
  const data = {stores,categories:[{name:'Жидкости',items:[{name:'ELFBAR',flavors:[
    item('101','Blackberry Ice'),item('102','Cherry'),item('6220','Hidden booster'),item('11045','Промо секрет')] }]},
    {name:'Бустеры',items:[{name:'Hidden group',flavors:[item('1000','Hidden')]}]}]};
  migrate(db);save(db,data);
  const {auth,cookie} = testSession(db);
  const admin = withAdmin && await createAdminHandler({db,directory:path.resolve(__dirname,'../admin'),source,writable:true,auth});
  const server = await createStaffServer({db,auth,source,admin});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  const fetchLocal = (p,opts={})=>fetch(origin+p,{redirect:'manual',...opts,headers:{cookie,...opts.headers}});
  const load = async () => {const res=await fetchLocal(endpoint);assert.equal(res.status,200);return res.json();};
  const itemView = async ()=>(await fetchLocal(productPath)).json();
  const write = async (p,method,input,headers={}) => {
    const binary = Buffer.isBuffer(input);
    const res = await fetchLocal(p,{method,headers:{origin,'content-type':binary?'image/webp':'application/json',...headers},
      body:binary?input:JSON.stringify(input)});
    assert.equal(res.status,200);return res.json();
  };
  t.after(async()=>{await new Promise(r=>server.close(r));db.close();await fs.rm(temp,{recursive:true,force:true});});
  return {db,file,data,fetchLocal,load,itemView,write};
}

test('staff DTO serves eleven approved addresses and only visible merchandise and sale fields',async t=>{
  const f=await fixture(t);const catalog=await f.load();
  assert.deepEqual(catalog.stores.map(s=>s.name),STORE_ORDER);
  assert.ok(catalog.stores.every(s=>s.address));
  assert.deepEqual(catalog.categories.map(c=>c.name),['Жидкости']);
  const products=catalog.categories[0].items[0].flavors;
  assert.deepEqual(products.map(p=>p.id),['101','102']);
  assert.equal(products[0].displayName,'Ежевика со льдом');
  assert.equal(products[0].priceStatus,'retained_confirmed');
  assert.deepEqual(products[0].stores,[10]);assert.deepEqual(products[0].storePrices,{10:160});
  assert.doesNotMatch(JSON.stringify(catalog),/private-sentinel|purchaseCost|negativeBalances|stockQuantities|stockStatus|Орликовой|6220|11045|9999|photoGroupId|password|permissions|history/i);
  assert.deepEqual(visibleStores({stockStatus:['unknown','missing','available','zero','negative']},[0,1,2,3,4,-1]),[2]);
});

test('both server modes enforce session and RBAC for aliases and conditional requests',async t=>{
  for (const withAdmin of [false,true]) {
    const f=await fixture(t,withAdmin);
    const response=await f.fetchLocal(endpoint);
    const etag=response.headers.get('etag');await response.arrayBuffer();
    assert.equal((await f.fetchLocal('/data.json',{headers:{'if-none-match':etag}})).status,304);
    for(const p of [endpoint,'/data.json','/health'])assert.equal((await f.fetchLocal(p,{headers:{cookie:'','if-none-match':etag}})).status,401);
    assert.equal((await f.fetchLocal('/preview/',{headers:{cookie:''}})).status,303);
    for(const p of ['/source/data.json','/assets/device-photos/smoant--pasito-2.webp','/preview/overrides.json','/catalog.sqlite','/catalog/group-photos/g'+'a'.repeat(64),endpoint+'/6220'])assert.equal((await f.fetchLocal(p)).status,404);
    assert.equal((await f.fetchLocal(endpoint,{method:'POST'})).status,405);
    assert.equal((await f.fetchLocal(endpoint,{headers:{'x-forwarded-for':'external'}})).status,403);
    f.db.exec("DELETE FROM admin_role_permission WHERE permission_id='products.read'");
    assert.equal((await f.fetchLocal(endpoint,{headers:{'if-none-match':etag}})).status,403);
    if(!withAdmin)assert.equal((await f.fetchLocal('/api/admin/v1/products')).status,404);
  }
});

test('edits, item/category stop-list and restore invalidate the catalog immediately',async t=>{
  const f=await fixture(t);let v=await f.itemView();
  const rename=await f.write(productPath,'PATCH',{version:v.version,changes:{name:'Ручное имя',line:'Линейка',taste:'Вишня'}});
  const list=async()=>(await f.load()).categories.flatMap(c=>c.items.flatMap(g=>g.flavors));
  assert.equal((await list()).find(p=>p.id==='101').displayName,'Ручное имя · Вишня');
  assert.equal((await list()).find(p=>p.id==='101').line,'Линейка');
  const etag=(await f.fetchLocal(endpoint,{method:'HEAD'})).headers.get('etag');
  let version=rename.version;
  for(const [target,ids,hidden,expected] of [
    ['products',['101'],true,['102']],['categories',['Жидкости'],true,[]],
    ['categories',['Жидкости'],false,['102']],['products',['101'],false,['101','102']]
  ]) {
    ({version}=await f.write('/api/admin/v1/visibility','POST',{version,target,ids,hidden}));
    assert.deepEqual((await list()).map(p=>p.id).sort(),expected);
    if(hidden)assert.equal((await f.fetchLocal('/data.json',{headers:{'if-none-match':etag}})).status,200);
  }
});

test('visible group photo changes, hides and deletes even for previously cached URLs',async t=>{
  const f=await fixture(t),v=await f.itemView();
  const pathPhoto='/api/admin/v1/photo-groups/'+v.photoGroupId+'/photo';
  const publicUrl=async()=>(await f.load()).categories[0].items[0].flavors[0].photoUrl;
  const files=(await fs.readdir(path.join(source,'assets/device-photos'))).filter(x=>x.endsWith('.webp'));
  let version=v.version,previous;
  for(const file of files.slice(0,2)) {
    const bytes=await fs.readFile(path.join(source,'assets/device-photos',file));
    ({version}=await f.write(pathPhoto,'PUT',bytes,{'x-catalog-version':version}));
    const url=await publicUrl();
    const res=await f.fetchLocal(url);
    assert.equal(res.headers.get('content-type'),'image/webp');
    assert.ok((await res.arrayBuffer()).byteLength);
    assert.equal((await f.fetchLocal(url,{headers:{cookie:''}})).status,401);
    if(previous)assert.equal((await f.fetchLocal(previous)).status,404);
    previous=url;
  }
  for(const hidden of [true,false]){
    ({version}=await f.write('/api/admin/v1/visibility','POST',{version,target:'categories',ids:['Жидкости'],hidden}));
    assert.equal((await f.fetchLocal(previous)).status,hidden?404:200);
  }
  await f.write(pathPhoto,'DELETE',undefined,{'x-catalog-version':version});
  assert.equal(await publicUrl(),undefined);
  assert.equal((await f.fetchLocal(previous)).status,404);
});

test('committed synthetic price and stock changes on a separate SQLite connection revalidate read-only storefront',async t=>{
  const f=await fixture(t,false);const before=await f.fetchLocal(endpoint);await before.arrayBuffer();
  const next=structuredClone(f.data),p=next.categories[0].items[0].flavors[0];
  p.price=275;p.priceStatus='manual_fallback';p.stockStatus[0]='zero';p.stockQuantities[0]=0;p.stores=[11];
  const writer=open(f.file);try{saveFull(writer,next,f.data);}finally{writer.close();}
  const after=await f.fetchLocal(endpoint,{headers:{'if-none-match':before.headers.get('etag')}});
  assert.equal(after.status,200);
  const actual=(await after.json()).categories[0].items[0].flavors[0];
  assert.equal(actual.price,275);assert.equal(actual.priceStatus,'manual_fallback');assert.deepEqual(actual.stores,[]);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(f.db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('full sync with an offline source invalidates staff cache and preserves the manual name', async t => {
  const { synchronize } = require('../src/sync.cjs');
  const f = await fixture(t);
  const item = await f.itemView();
  await f.write(productPath,'PATCH',{version:item.version,changes:{name:'Название сотрудника'}});
  const before = await f.fetchLocal(endpoint,{method:'HEAD'});
  const engine = path.join(path.dirname(f.file),'offline-engine');
  await fs.mkdir(engine);
  await fs.writeFile(path.join(engine,'update-script.js'),
    'exports.client = () => ({ metrics: () => ({ requests: 0 }) });');
  await fs.writeFile(path.join(engine,'fast-integrated-test.js'), `
    exports.buildCatalog = async (old, api, report) => {
      const candidate = structuredClone(old);
      const item = candidate.categories[0].items[0].flavors[0];
      item.price = 310;
      item.priceStatus = 'confirmed';
      item.stockStatus[0] = 'zero';
      item.stockQuantities[0] = 0;
      item.stores = [11];
      report.readyForReview = true;
      report.assortment = { added: [] };
      return { candidate };
    };
  `);
  const result = await synchronize(f.file,'full',engine);
  assert.equal(result.requests,0);
  assert.equal(f.db.prepare('SELECT outcome FROM catalog_sync_log').get().outcome,'success');
  const response = await f.fetchLocal(endpoint,{headers:{'if-none-match':before.headers.get('etag')}});
  assert.equal(response.status,200);
  assert.notEqual(response.headers.get('etag'),before.headers.get('etag'));
  const products = (await response.json()).categories.flatMap(c=>c.items.flatMap(g=>g.flavors));
  const updated = products.find(p=>p.id==='101');
  assert.equal(updated.displayName,'Название сотрудника');
  assert.deepEqual(updated.stores,[]);
  assert.equal(updated.price,310);
});

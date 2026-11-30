'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {stageNew,verifyAndStage}=require('./fast-new-assortment');
const {benchmark}=require('./fast-stock-test');
const {STORE_ORDER,WAREHOUSES}=require('./update-script');
const fold=(id,name,parent)=>({id,hierarchicalId:id,name,hierarchicalParent:parent});
const row=(id,name,parent,cost)=>({id,name,hierarchicalParent:parent,cost});
function fixture(){
 const folders=new Map([fold(1,'Раздел'),fold(2,'Группа',1),fold(3,'Новая группа',1),fold(4,'Бустеры',1),fold(5,'Разделённая',1),fold(6,'Вывод из ассортимента',1),fold(7,'Зажигалки'),fold(8,'Системы и устройства'),fold(9,'Brand ModelA',8),fold(15,'Brand ModelB',8)].map(x=>[String(x.id),x]));
 const roots=new Set(['1','7','8']);
 const old=(id,name,stock='zero')=>({id,name,sourceName:name,price:100,priceStatus:'confirmed',stores:[],stockStatus:Array(STORE_ORDER.length).fill(stock)});
 const prev={stores:STORE_ORDER,categories:[{name:'Раздел',items:[{name:'Группа',folderId:'2',flavors:[old('10','Первый','negative')]},{name:'Группа А',folderId:'5',flavors:[old('20','А')]},{name:'Группа Б',folderId:'5',flavors:[old('21','Б')]}]},{name:'Системы и устройства',items:[{name:'Brand — ModelA',folderId:'9',flavors:[old('30','Brand ModelA red')]}]}]};
 const products=new Map([row(10,'Первый',2,100),row(11,'Второй',2,150),row(12,'Новый 1',3,200),row(13,'Новый 2',3,250),row(14,'Бустер',4,90),row(16,'Без цены',2,null),row(17,'первый',2,100),row(18,'Неясный',5,100),row(19,'Снят',6,100),row(20,'А',5,100),row(21,'Б',5,100),row(22,'Зажигалка',7,100),row(23,'Нет папки',999,100),row(30,'Brand ModelA red',9,100),row(31,'Brand ModelA blue',9,120),row(32,'Brand ModelB black',15,300),row(33,'Brand ModelB white',15,310),row(14306,'Исключённый ID',2,800),row(14326,'Исключённый ID 2',2,800)].map(x=>[String(x.id),x]));
 return {prev,folders,roots,products};
}
test('new variant, new group and new model; preserve original',()=>{
 const {prev,folders,roots,products}=fixture(),before=JSON.stringify(prev),r=stageNew(prev,folders,roots,products);
 assert.deepEqual(r.added.map(x=>x.id).sort(),['11','12','13','31','32','33']);
 assert.equal(JSON.stringify(prev),before);
 assert.equal(r.next.categories[0].items.find(g=>g.name==='Новая группа').flavors.length,2);
 assert.equal(r.next.categories[1].items.find(g=>g.name==='Brand — ModelB').flavors.length,2);
 assert.equal(r.next.categories[0].items[0].flavors[0].name,'Первый');
 assert.equal(r.next.categories[0].items[0].maxKnownPrice,150);
 assert.equal(r.next.categories[0].items[0].flavors[1].stockStatus[0],'missing');
});
test('excluded IDs, excluded folders, duplicate name, missing price and ambiguous folder never added',()=>{
 const x=fixture(),r=stageNew(x.prev,x.folders,x.roots,x.products);
 for(const id of ['14','16','17','18','19','22','23','14306','14326'])assert.ok(!r.added.some(x=>x.id===id),id);
 assert.ok(r.deferred.some(x=>x.id==='16'));assert.ok(r.deferred.some(x=>x.id==='17'));assert.ok(r.deferred.some(x=>x.id==='18'));
});
test('running twice never duplicates IDs',()=>{
 const x=fixture(),r=stageNew(x.prev,x.folders,x.roots,x.products),again=stageNew(r.next,x.folders,x.roots,x.products);
 assert.equal(again.added.length,0);assert.deepEqual(again.next,r.next);
});
function mockApi(fail=false){
 let count=0;return {login:async()=>{},count:()=>count,get:async(endpoint,p)=>{
  assert.equal(endpoint,'nomenclature/balances');count++;
  if(fail)throw Error('HTTP 500 mock');
  const first=p.warehouses[0]===WAREHOUSES.get(STORE_ORDER[0]).warehouseId;
  return {balances:p.nomenclatures.flatMap(id=>first&&['10','11'].includes(id)?[{nomenclature:id,balance:3}]:id==='12'?[{nomenclature:id,balance:-2}]:[]),outcome:{hasMore:false}};
 }};
}
test('actual stock engine: negative becomes positive, absent becomes zero, new ID checked in all stores',async()=>{
 const x=fixture(),r=stageNew(x.prev,x.folders,x.roots,x.products);
 const {candidate,stats}=await benchmark(mockApi(),r.next,200,()=>{});
 const all=candidate.categories.flatMap(c=>c.items.flatMap(g=>g.flavors)),get=id=>all.find(f=>f.id===id);
 assert.deepEqual(get('10').stores,[0]);assert.equal(get('10').stockStatus[0],'available');
 assert.deepEqual(get('11').stores,[0]);assert.equal(get('11').stockStatus[1],'zero');
 assert.deepEqual(get('12').stores,[]);assert.equal(get('12').stockStatus[0],'negative');
 assert.equal(stats.length,STORE_ORDER.length);assert.ok(stats.every(s=>s.unknown===0&&s.sampleDifferences===0));
 assert.ok(all.every(f=>f.stockStatus.every(s=>s!=='missing')));
});
test('API failure does not turn unknown into zero or modify input',async()=>{
 const x=fixture(),r=stageNew(x.prev,x.folders,x.roots,x.products),before=JSON.stringify(r.next);
 await assert.rejects(()=>benchmark(mockApi(true),r.next,200,()=>{}),/HTTP 500 mock/);
 assert.equal(JSON.stringify(r.next),before);
});

test('independent exact ID and price verification gates the actual integrated staging',async()=>{
 const x=fixture();
 const r=await verifyAndStage(x.prev,x.folders,x.roots,x.products,async p=>[...x.products.values()].filter(v=>String(v.hierarchicalParent)===p).flatMap(v=>String(v.id)==='11'?[]:String(v.id)==='12'?[{...v,cost:999}]:[v]));
 assert.deepEqual(r.added.map(v=>v.id).sort(),['13','31','32','33']);
 assert.ok(r.deferred.some(v=>v.id==='11'&&v.reason==='independent_folder_confirmation_failed'));
 assert.ok(r.deferred.some(v=>v.id==='12'&&v.reason==='independent_folder_confirmation_failed'));
 const {candidate}=await benchmark(mockApi(),r.next,200,()=>{});
 assert.ok(candidate.categories.every(c=>c.items.every(g=>g.flavors.every(f=>f.stockStatus.every(s=>s!=='missing')))));
});

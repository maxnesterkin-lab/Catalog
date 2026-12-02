'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {client,paged,STORE_ORDER}=require('./update-script');
const {benchmark,collect}=require('./fast-stock-test');
const {validateCandidate}=require('./saby-sync-runner');
const {cursor,tests,price,folderId}=require('./fast-catalog-discovery');
const {verifyAndStage}=require('./fast-new-assortment');
const {recoverPrices,uuid}=require('./price-recovery');
const {localFailure,startRecovery}=require('./full-recovery');
const MANUAL_ID='14396',MANUAL_PRICE=480;
function entries(prev){
 const out=new Map();
 for(const c of prev.categories)for(const g of c.items)for(const f of g.flavors){
  const k=String(f.id);if(out.has(k))throw Error('Duplicate ID '+k);
  out.set(k,{f,g,c});
 }
 return out;
}
function applyPrices(prev,confirmed){
 const next=structuredClone(prev);
 const unresolved=[],retained=[],blocking=[],manual=[],changed=[],renames=[];
 let cleared=0;
 for(const [k,{f,g}] of entries(next)){
  const row=confirmed.get(k),p=price(row?.cost);
  if(p===null){
   if(k===MANUAL_ID&&f.price===MANUAL_PRICE){manual.push(k);f.priceStatus='manual_fallback';if(f.storePrices){delete f.storePrices;cleared++;}}
   else {
    unresolved.push(k);
    if(price(f.price)!==null&&['confirmed','retained_confirmed'].includes(f.priceStatus)){
     if(f.priceStatus==='confirmed' && !f.priceConfirmedAt && prev.updated)f.priceConfirmedAt=prev.updated;
     retained.push({id:k,price:f.price,lastConfirmedAt:f.priceConfirmedAt??null});f.priceStatus='retained_confirmed';
     if(f.storePrices){delete f.storePrices;cleared++;}
    }else blocking.push(k);
   }
   continue;
  }
  if(f.price!==p)changed.push({id:k,before:f.price,after:p});
  f.price=p;f.priceStatus='confirmed';delete f.priceConfirmedAt;
  if(f.storePrices){delete f.storePrices;cleared++;}
  // Do not undo curated public labels. Source changes are reported for review.
  if(typeof row.name==='string'&&row.name.trim()&&row.name.trim()!==f.sourceName){
   if(f.sourceName)renames.push({id:k,before:f.sourceName,after:row.name});
   else f.sourceName=row.name.trim();
  }
 }
 for(const c of next.categories)for(const g of c.items){
  const prices=g.flavors.map(f=>price(f.price)).filter(p=>p!==null);
  if(prices.length){g.price=Math.min(...prices);g.minKnownPrice=g.price;g.maxKnownPrice=Math.max(...prices);}
 }
 return {next,unresolved,retained,blocking,manual,changed,renames,cleared};
}
async function selftest(){
 await tests();
 const prev={categories:[{name:'a',items:[{name:'b',flavors:[{id:'1',name:'edited',sourceName:'old',price:100,storePrices:{0:{price:100}}},{id:'2',price:90,priceStatus:'confirmed',storePrices:{0:{price:90}}},{id:'3',price:70},{id:MANUAL_ID,price:480}]}]}]};
 const r=applyPrices(prev,new Map([['1',{cost:200,name:'new'}]]));
 assert.equal(r.next.categories[0].items[0].flavors[0].name,'edited');assert.equal(r.next.categories[0].items[0].flavors[0].price,200);
 assert.equal(r.next.categories[0].items[0].flavors[0].storePrices,undefined);assert.equal(prev.categories[0].items[0].flavors[0].price,100);
 assert.deepEqual(r.unresolved,['2','3']);assert.deepEqual(r.retained,[{id:'2',price:90,lastConfirmedAt:null}]);assert.deepEqual(r.blocking,['3']);assert.equal(r.next.categories[0].items[0].flavors[1].priceStatus,'retained_confirmed');assert.equal(r.next.categories[0].items[0].flavors[1].storePrices,undefined);assert.equal(applyPrices(r.next,new Map([['2',{cost:95}]])).next.categories[0].items[0].flavors[1].priceStatus,'confirmed');assert.deepEqual(r.manual,[MANUAL_ID]);assert.equal(r.renames.length,1);assert.equal(r.changed.length,1);
 console.log('Integrated unit tests passed');
}
async function buildCatalog(prev,api=client(process.env),report={}){
 const started=Date.now(),wanted=entries(prev);
 collect(prev);assert.deepEqual(prev.stores,STORE_ORDER);
 Object.assign(report,{positions:wanted.size,price:{errors:[]},assortment:{},stock:{},publication:false});
 await api.login();
 const stageStart=Date.now();
 const raw=await cursor(api,{},1000);
 const products=new Map([...raw.found].filter(([k])=>k.startsWith('P:')).map(([k,x])=>[k.slice(2),x]));
 const folders=new Map([...raw.found].filter(([k])=>k.startsWith('F:')).map(([k,x])=>[k.slice(2),x]));
 const root=await paged(api,{withBalance:false},100);
 const roots=new Set(root.filter(x=>x.isParent).map(folderId));if(!roots.size)throw Error('No root folders');
 for(const x of root.filter(x=>x.isParent))folders.set(folderId(x),x);
 const confirmed=new Map([...products].filter(([k,x])=>wanted.has(k)&&price(x.cost)!==null));
 if(!confirmed.size)throw Error('Global catalog returned no known positive prices');
 report.price.initial=confirmed.size;
 const discoveryRequests=api.count();
 const readFolders=new Map(),folderOnly=new Set();
 function trackFolderOnly(rows){
  for(const row of rows){
   const id=String(row.id);
   if(!row.isParent && !products.has(id) && !wanted.has(id))folderOnly.add(id);
  }
 }
 const folderApi={get:(endpoint,params)=>api.get(endpoint,params,{fallbackOn500:true})};
 async function readFolder(parent){
  const key=String(parent);
  if(readFolders.has(key))return readFolders.get(key);
  let rows;
  try{
   rows=await paged(folderApi,{folder:key,withBalance:false},100);
  }catch(error){
   const reason=localFailure(error);
   if(!reason)throw error;
   report.price.errors.push({folder:key,error:reason});
   rows=[];
  }
  for(const row of rows){
   const id=String(row.id),cost=price(row.cost);
   if(row.isParent||!wanted.has(id)||cost===null||(row.hierarchicalParent!=null && String(row.hierarchicalParent)!==key))continue;
   const previous=confirmed.get(id);
   if(previous && price(previous.cost)!==cost)throw Error('Conflicting base price ID '+id);
   confirmed.set(id,row);
  }
  trackFolderOnly(rows);
  readFolders.set(key,rows);
  return rows;
 }
 const needed=new Set();
 for(const [id,{g}] of wanted){
  if(confirmed.has(id))continue;
  const parent=products.get(id)?.hierarchicalParent??g.folderId;
  if(parent!=null)needed.add(String(parent));
 }
 for(const parent of needed)await readFolder(parent);
 // New IDs need matching observations from the cursor and their own folder.
 const recovery=report.price.recovery={};
 let phase,additions,folderRequests;
 try{
  additions=await verifyAndStage(prev,folders,roots,products,readFolder,async pendingNew=>{
   folderRequests=api.count()-discoveryRequests;
   phase=startRecovery(api,recovery);
   const pending=new Map(),retried=new Map();
   function enqueue(folder,id){
    if(!pending.has(folder))pending.set(folder,new Set());
    pending.get(folder).add(id);
   }
   for(const a of pendingNew)enqueue(a.folder,a.id);
   for(const [id,{g}] of wanted){
    if(confirmed.has(id))continue;
    const parent=products.get(id)?.hierarchicalParent??g.folderId;
    if(parent!=null)enqueue(String(parent),id);
   }
   recovery.pendingFolders=pending.size;
   await phase.folders(pending,(folder,rows,ids)=>{
    trackFolderOnly(rows);
    retried.set(folder,rows);
    for(const row of rows){
     const id=String(row.id);
     if(!ids.has(id)||!wanted.has(id)||row.isParent||String(row.hierarchicalParent??'')!==folder||price(row.cost)===null)continue;
     confirmed.set(id,row);
     recovery.recoveredIds.push(id);
    }
   });
   return retried;
  });
  for(const item of additions.added)confirmed.set(item.id,products.get(item.id));
  recovery.recoveredIds.push(...additions.recoveredNew);
  const staged=entries(additions.next);
  function remember(row){
   const item=staged.get(String(row.id))?.f;
   const externalId=uuid(row.externalId);
   if(item && !row.isParent && externalId)item.externalId=externalId;
  }
  for(const row of products.values())remember(row);
  for(const rows of readFolders.values())for(const row of rows)remember(row);
  const lookups=await recoverPrices(phase.api,additions.next,confirmed,Date.now(),phase.available);
  Object.assign(recovery,lookups);
  recovery.recoveredIds.push(...lookups.results.filter(r=>price(r.cost)!==null).map(r=>r.id));
 }finally{
  phase?.finish();
 }
 const prices=applyPrices(additions.next,confirmed);
 report.assortment={...additions.audit,folderOnly:[...folderOnly],cursorProducts:products.size,cursorFolders:folders.size,added:additions.added,deferred:additions.deferred};
 Object.assign(report.price,{confirmed:confirmed.size,retained:prices.retained,blocking:prices.blocking,manual:prices.manual,changed:prices.changed,renames:prices.renames,folders:readFolders.size,discoveryRequests,folderRequests,seconds:Math.round((Date.now()-stageStart)/1000)});
 recovery.unconfirmedIds=[...new Set([...prices.unresolved,...prices.manual,...folderOnly,
  ...additions.deferred.map(x=>x.id),...additions.audit.unresolved.map(x=>x.id),...additions.audit.allowedButNotMapped])];
 if(prices.blocking.length)throw Error('No confirmed price available for ID(s): '+prices.blocking.join(', '));
 console.log('Prices: '+JSON.stringify({current:confirmed.size,retained:prices.retained.length,manual:prices.manual.length,folders:readFolders.size,folderErrors:report.price.errors.length}));
 const stockStart=Date.now(),beforeStock=api.count();
 const {candidate,stats}=await benchmark(api,prices.next,500);
 report.stock={stats,seconds:Math.round((Date.now()-stockStart)/1000),requests:api.count()-beforeStock};
 const stamp=new Date().toISOString();
 const final={...candidate,updated:stamp,stockUpdated:stamp};
 const finalEntries=entries(final),oldEntries=entries(prev),newEntries=new Map(additions.added.map(x=>[x.id,x]));
 assert.equal(collect(final).size,wanted.size+newEntries.size);
 for(const k of oldEntries.keys())assert.ok(finalEntries.has(k),'Old ID lost: '+k);
 for(const [k,{f,c,g}] of finalEntries){
  const old=oldEntries.get(k);
  if(old){assert.equal(f.name,old.f.name);assert.equal(c.name,old.c.name);assert.equal(g.name,old.g.name);}
  else {const expected=newEntries.get(k);assert.ok(expected,'Unexpected new ID '+k);assert.equal(c.name,expected.category);assert.equal(g.name,expected.group);assert.equal(f.price,expected.price);assert.equal(f.priceStatus,'confirmed');}
  assert.deepEqual(f.stores,f.stockStatus.flatMap((s,i)=>s==='available'?[i]:[]));
 }
 const groupFields=g=>Object.fromEntries(Object.entries(g).filter(([k])=>!['flavors','price','minKnownPrice','maxKnownPrice'].includes(k)));
 for(const c of prev.categories){
  const current=final.categories.find(x=>x.name===c.name);assert.ok(current);
  assert.deepEqual(Object.fromEntries(Object.entries(current).filter(([k])=>k!=='items')),Object.fromEntries(Object.entries(c).filter(([k])=>k!=='items')));
  for(const g of c.items){const n=current.items.find(x=>x.name===g.name);assert.ok(n);assert.deepEqual(groupFields(n),groupFields(g));}
 }
 report.readyForReview=true;
 report.metrics=api.metrics?.();
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();
 console.log('Integrated result: '+JSON.stringify({positions:wanted.size,confirmed:confirmed.size,manual:prices.manual.length,unresolved:prices.unresolved,retained:prices.retained.length,blocking:prices.blocking,priceChanged:prices.changed.length,proposedNew:report.assortment.additions.length,addedNew:additions.added.length,deferredNew:additions.deferred.length,totalPositions:finalEntries.size,stockUnknown:stats.reduce((n,x)=>n+x.unknown,0),stockSampleDifferences:stats.reduce((n,x)=>n+x.sampleDifferences,0),stockChanged:stats.reduce((n,x)=>n+x.changed,0),seconds:report.seconds,requests:report.requests,readyForReview:report.readyForReview,publication:false}));
 return {candidate:final,report};
}
async function main(){
 const output=process.argv[2];if(!output||path.resolve(output)===path.resolve('data.json'))throw Error('Separate preview output required');
 const input=process.argv[3]||'data.json';
 if(path.resolve(output)===path.resolve(input))throw Error('Preview must not overwrite input');
 const {candidate,report}=await buildCatalog(JSON.parse(fs.readFileSync(input,'utf8')));
 fs.writeFileSync(output,JSON.stringify(candidate));
 validateCandidate(output,true);
 fs.writeFileSync(output+'.report.json',JSON.stringify(report,null,2));
}
module.exports={buildCatalog,applyPrices};
if(require.main===module)(process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Integrated test stopped: '+e.message);process.exitCode=1;});

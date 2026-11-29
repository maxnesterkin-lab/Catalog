'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {client,paged,STORE_ORDER}=require('./update-script');
const {benchmark,collect}=require('./fast-stock-test');
const {validateCandidate}=require('./saby-sync-runner');
const {cursor,tests,classify,price,folderId}=require('./fast-catalog-discovery');
const {verifyAndStage}=require('./fast-new-assortment');
const MANUAL_ID='14396';
function isLoopGroup(c,g){
 return c.name==='Альтернативный табак'&&String(g.folderId)==='10896'&&g.name==='Энергетические паучи LOOP Energy';
}
function loopPeerPrice(g,confirmed){
 const peers=g.flavors.filter(f=>String(f.id)!==MANUAL_ID);
 if(peers.length<2)return null;
 const prices=peers.map(f=>price(confirmed.get(String(f.id))?.cost));
 return prices.every(p=>p!==null&&p===prices[0])?prices[0]:null;
}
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
 const unresolved=[],retained=[],blocking=[],manual=[],changed=[],renames=[],groupFallback=[],loopRetained=[];
 let cleared=0;
 for(const [k,{f,g,c}] of entries(next)){
  const row=confirmed.get(k),p=price(row?.cost);
  if(p===null){
   if(k===MANUAL_ID&&isLoopGroup(c,g)){
    const peer=loopPeerPrice(g,confirmed);
    if(peer!==null){
     if(f.price!==peer)changed.push({id:k,before:f.price,after:peer});
     f.price=peer;f.priceStatus='group_fallback';
     groupFallback.push({id:k,price:peer,peers:g.flavors.length-1});
    }else if(price(f.price)!==null&&['confirmed','retained_confirmed','manual_fallback','group_fallback','retained_group_fallback'].includes(f.priceStatus)){
     loopRetained.push({id:k,price:f.price});f.priceStatus='retained_group_fallback';
    }else{unresolved.push(k);blocking.push(k);continue;}
    if(f.storePrices){delete f.storePrices;cleared++;}
   }
   else {
    unresolved.push(k);
    if(price(f.price)!==null&&['confirmed','retained_confirmed'].includes(f.priceStatus)){
     retained.push({id:k,price:f.price});f.priceStatus='retained_confirmed';
     if(f.storePrices){delete f.storePrices;cleared++;}
    }else blocking.push(k);
   }
   continue;
  }
  if(f.price!==p)changed.push({id:k,before:f.price,after:p});
  f.price=p;f.priceStatus='confirmed';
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
 return {next,unresolved,retained,blocking,manual,groupFallback,loopRetained,changed,renames,cleared};
}
async function selftest(){
 await tests();
 const prev={categories:[{name:'a',items:[{name:'b',flavors:[{id:'1',name:'edited',sourceName:'old',price:100,storePrices:{0:{price:100}}},{id:'2',price:90,priceStatus:'confirmed',storePrices:{0:{price:90}}},{id:'3',price:70}]}]}]};
 const r=applyPrices(prev,new Map([['1',{cost:200,name:'new'}]]));
 assert.equal(r.next.categories[0].items[0].flavors[0].name,'edited');assert.equal(r.next.categories[0].items[0].flavors[0].price,200);
 assert.equal(r.next.categories[0].items[0].flavors[0].storePrices,undefined);assert.equal(prev.categories[0].items[0].flavors[0].price,100);
 assert.deepEqual(r.unresolved,['2','3']);assert.deepEqual(r.retained,[{id:'2',price:90}]);assert.deepEqual(r.blocking,['3']);assert.equal(r.next.categories[0].items[0].flavors[1].priceStatus,'retained_confirmed');assert.equal(r.next.categories[0].items[0].flavors[1].storePrices,undefined);assert.equal(applyPrices(r.next,new Map([['2',{cost:95}]])).next.categories[0].items[0].flavors[1].priceStatus,'confirmed');assert.deepEqual(r.manual,[]);assert.equal(r.renames.length,1);assert.equal(r.changed.length,1);
 const loop={categories:[{name:'Альтернативный табак',items:[{name:'Энергетические паучи LOOP Energy',folderId:'10896',flavors:[{id:'p1',price:480,priceStatus:'confirmed'},{id:'p2',price:480,priceStatus:'confirmed'},{id:MANUAL_ID,price:480,priceStatus:'manual_fallback',storePrices:{0:{price:480}}}]}]}]};
 const peers=new Map([['p1',{cost:510}],['p2',{cost:510}]]);
 const fOf=result=>entries(result.next).get(MANUAL_ID).f;
 let lr=applyPrices(loop,peers);
 assert.equal(fOf(lr).price,510);assert.equal(fOf(lr).priceStatus,'group_fallback');assert.equal(fOf(lr).storePrices,undefined);assert.deepEqual(lr.groupFallback,[{id:MANUAL_ID,price:510,peers:2}]);assert.deepEqual(lr.blocking,[]);
 assert.equal(entries(loop).get(MANUAL_ID).f.price,480);
 const direct=applyPrices(lr.next,new Map([...peers,[MANUAL_ID,{cost:530}]]));assert.equal(fOf(direct).price,530);assert.equal(fOf(direct).priceStatus,'confirmed');assert.deepEqual(direct.groupFallback,[]);
 const conflict=applyPrices(lr.next,new Map([['p1',{cost:550}],['p2',{cost:560}]]));assert.equal(fOf(conflict).price,510);assert.equal(fOf(conflict).priceStatus,'retained_group_fallback');assert.equal(conflict.loopRetained.length,1);
 const missing=applyPrices(lr.next,new Map([['p1',{cost:550}]]));assert.equal(fOf(missing).price,510);assert.equal(missing.loopRetained.length,1);
 const empty=applyPrices(lr.next,new Map());assert.equal(fOf(empty).price,510);
 const resumed=applyPrices(conflict.next,new Map([['p1',{cost:560}],['p2',{cost:560}]]));assert.equal(fOf(resumed).price,560);assert.equal(fOf(resumed).priceStatus,'group_fallback');
 const wrong=structuredClone(loop);wrong.categories[0].items[0].folderId='other';assert.ok(applyPrices(wrong,peers).blocking.includes(MANUAL_ID));
 const untrusted=structuredClone(loop);entries(untrusted).get(MANUAL_ID).f.priceStatus=null;assert.ok(applyPrices(untrusted,new Map()).blocking.includes(MANUAL_ID));
 console.log('LOOP fallback tests passed: direct, unanimous, conflict, missing, recovery, scope and provenance');
 console.log('Integrated unit tests passed');
}
async function main(){
 await selftest();
 const output=process.argv[2];if(!output||path.resolve(output)===path.resolve('data.json'))throw Error('Separate preview output required');
 const input=process.argv[3]||'data.json';
 if(path.resolve(output)===path.resolve(input))throw Error('Preview must not overwrite input');
 const started=Date.now(),prev=JSON.parse(fs.readFileSync(input,'utf8')),wanted=entries(prev);
 collect(prev);assert.deepEqual(prev.stores,STORE_ORDER);
 const api=client(process.env);await api.login();
 const report={positions:wanted.size,price:{errors:[],controls:[]},assortment:{},stock:{},publication:false};
 const save=()=>fs.writeFileSync(output+'.report.json',JSON.stringify(report,null,2));
 const stageStart=Date.now();
 const raw=await cursor(api,{},200);
 const products=new Map([...raw.found].filter(([k])=>k.startsWith('P:')).map(([k,x])=>[k.slice(2),x]));
 const folders=new Map([...raw.found].filter(([k])=>k.startsWith('F:')).map(([k,x])=>[k.slice(2),x]));
 const root=await paged(api,{withBalance:false},100);
 const roots=new Set(root.filter(x=>x.isParent).map(folderId));if(!roots.size)throw Error('No root folders');
 for(const x of root.filter(x=>x.isParent))folders.set(folderId(x),x);
 const confirmed=new Map([...products].filter(([k,x])=>wanted.has(k)&&price(x.cost)!==null));
 report.price.initial=confirmed.size;report.assortment=classify(prev,folders,roots,products);
 report.assortment.products=products.size;report.assortment.folders=folders.size;report.assortment.seconds=Math.round((Date.now()-stageStart)/1000);
 // Initial cursor audit; ordinary folder reads may recover rows omitted by the cursor.
 console.log('Integrated discovery: '+JSON.stringify({products:products.size,knownPrices:confirmed.size,unknown:report.assortment.unknown,excluded:report.assortment.excluded.length,unresolved:report.assortment.unresolved.length,proposed:report.assortment.additions.length,allowedButNotMapped:report.assortment.allowedButNotMapped.length}));
 const missing=()=>[...wanted.keys()].filter(k=>!confirmed.has(k));
 const priceStart=Date.now(),priceBefore=api.count(),readFolders=new Map();
 const bounded=()=>api.count()-priceBefore<1100&&Date.now()-priceStart<15*60000;
 function ingest(part){
  for(const x of part)if(!x.isParent&&wanted.has(String(x.id))&&price(x.cost)!==null){
   const k=String(x.id),old=confirmed.get(k);
   if(old&&price(old.cost)!==price(x.cost))throw Error('Conflicting base price ID '+k);
   if(!old)confirmed.set(k,x);
  }
 }
 async function readFolder(k,retry=false){
  if(!retry&&readFolders.has(k))return readFolders.get(k);
  if(!bounded())return [];
  let part=[];
  for(const size of [100,25,10,3,1]){
   try{part=await paged(api,{folder:k,withBalance:false},size);break;}
   catch(e){report.price.errors.push({folder:k,size,error:e.message});if(e.status&&e.status<500)break;}
   if(!bounded())break;
  }
  readFolders.set(k,part);ingest(part);return part;
 }
 const list=new Set();
 for(const k of missing()){
  const {g}=wanted.get(k);
  for(const f of [products.get(k)?.hierarchicalParent,g.folderId,k==='9186'?'8821':null,k===MANUAL_ID?'10896':null])if(f!=null)list.add(String(f));
 }
 for(const f of list){if(!bounded())break;await readFolder(f);}
 report.price.afterFolders=confirmed.size;
 for(const k of missing()){
  if(!bounded())break;
  const {f}=wanted.get(k);
  const source=String(f.sourceName||'').trim();
  const searches=[...new Set([source,source.replace(/[()]/g,'').replace(/\s+/g,' '),source.split(' - ')[0],String(f.name||'').replace(/ — /g,' '),k==='9186'?'Sky Blue':null,k===MANUAL_ID?'Соур Бласт':null].filter(s=>s&&s.length>=4))];
  for(const search of searches){
   if(!bounded()||confirmed.has(k))break;
   try{const x=(await cursor(api,{searchString:search},25,12)).found.get('P:'+k);if(x)ingest([x]);}
   catch(e){report.price.errors.push({id:k,search,error:e.message});}
   if(!confirmed.has(k)&&bounded()){
    try{const x=(await paged(api,{searchString:search,withBalance:false},25)).find(x=>!x.isParent&&String(x.id)===k);if(x)ingest([x]);}
    catch(e){report.price.errors.push({id:k,search,error:e.message});}
   }
  }
 }
 report.price.afterSearch=confirmed.size;
 // A cursor may omit an ID even when normal folder paging returns it. Revisit remaining folders once.
 const retryFolders=new Set();
 for(const k of missing()){
  const {g}=wanted.get(k);
  for(const f of [products.get(k)?.hierarchicalParent,g.folderId,k==='9186'?'8821':null,k===MANUAL_ID?'10896':null])if(f!=null)retryFolders.add(String(f));
 }
 for(const f of retryFolders){if(!bounded())break;await readFolder(f,true);}
 report.price.afterRetry=confirmed.size;
 // Independent exact-ID control, sampled across public groups.
 const selected=new Map();
 for(const [k,{g,c}] of wanted){
  const parent=products.get(k)?.hierarchicalParent??g.folderId;
  if(parent!=null&&confirmed.has(k)&&!selected.has(c.name+':'+parent))selected.set(c.name+':'+parent,{k,parent:String(parent),category:c.name});
 }
 const controlEntries=[],cats=new Set();
 for(const x of selected.values())if(!cats.has(x.category)){cats.add(x.category);controlEntries.push(x);}
 for(const x of selected.values())if(controlEntries.length<24&&!controlEntries.includes(x))controlEntries.push(x);
 for(const x of controlEntries){
  if(!bounded())break;
  let part;
  try{part=await paged(api,{folder:x.parent,withBalance:false},100);}
  catch(e){report.price.controls.push({...x,error:e.message});continue;}
  const row=part.find(r=>!r.isParent&&String(r.id)===x.k);
  const observed=price(row?.cost),expected=price(confirmed.get(x.k)?.cost);
  report.price.controls.push({...x,expected,observed,match:observed!==null&&observed===expected});
 }
 const prices=applyPrices(prev,confirmed);
 Object.assign(report.price,{confirmed:confirmed.size,unresolved:prices.unresolved,retained:prices.retained,blocking:prices.blocking,manual:prices.manual,groupFallback:prices.groupFallback,loopRetained:prices.loopRetained,changed:prices.changed,renames:prices.renames,clearedStorePriceFields:prices.cleared,seconds:Math.round((Date.now()-priceStart)/1000),requests:api.count()-priceBefore});
 console.log('Integrated prices: '+JSON.stringify({initial:report.price.initial,afterFolders:report.price.afterFolders,confirmed:confirmed.size,unresolved:prices.unresolved,retained:prices.retained.length,blocking:prices.blocking,manual:prices.manual,groupFallback:prices.groupFallback,loopRetained:prices.loopRetained,changed:prices.changed.length,controls:report.price.controls.length,matches:report.price.controls.filter(x=>x.match).length,controlDifferences:report.price.controls.filter(x=>x.observed!=null&&!x.match).length,seconds:report.price.seconds}));
 // Recover extra IDs seen in already-successful ordinary folder reads, without inventing their parent.
 let extraRows=0;
 for(const [parent,part] of readFolders)for(const row of part){
  if(row.isParent||row.id==null||String(row.hierarchicalParent??'')!==parent||!folders.has(parent))continue;
  const k=String(row.id);
  if(!products.has(k)){products.set(k,row);extraRows++;}
 }
 const additions=await verifyAndStage(prices.next,folders,roots,products,async parent=>{
  // A new SKU needs independent exact-ID confirmation, not only a cursor result.
  return readFolder(parent);
 });
 report.assortment={...additions.audit,cursorProducts:report.assortment.products,cursorFolders:report.assortment.folders,extraRows,added:additions.added,deferred:additions.deferred};
 console.log('Integrated additions: '+JSON.stringify({added:additions.added.length,deferred:additions.deferred.length,extraRows,excluded:report.assortment.excluded.length,unresolved:report.assortment.unresolved.length,individualExclusions:report.assortment.allowedButNotMapped.length}));
 save();
 const stockStart=Date.now(),beforeStock=api.count();
 const {candidate,stats}=await benchmark(api,additions.next,200);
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
 fs.writeFileSync(output,JSON.stringify(final));
 validateCandidate(output,true);
 report.readyForReview=prices.blocking.length===0&&prices.retained.length<=Math.floor(wanted.size*0.005)&&report.price.controls.filter(x=>x.observed!=null&&!x.match).length===0&&report.price.controls.filter(x=>x.match).length>=Math.min(10,controlEntries.length);
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();save();
 console.log('Integrated result: '+JSON.stringify({positions:wanted.size,confirmed:confirmed.size,manual:prices.manual.length,groupFallback:prices.groupFallback,loopRetained:prices.loopRetained,unresolved:prices.unresolved,retained:prices.retained.length,blocking:prices.blocking,priceChanged:prices.changed.length,proposedNew:report.assortment.additions.length,addedNew:additions.added.length,deferredNew:additions.deferred.length,totalPositions:finalEntries.size,stockUnknown:stats.reduce((n,x)=>n+x.unknown,0),stockSampleDifferences:stats.reduce((n,x)=>n+x.sampleDifferences,0),stockChanged:stats.reduce((n,x)=>n+x.changed,0),seconds:report.seconds,requests:report.requests,readyForReview:report.readyForReview,publication:false}));
}
if(require.main===module)(process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Integrated test stopped: '+e.message);process.exitCode=1;});

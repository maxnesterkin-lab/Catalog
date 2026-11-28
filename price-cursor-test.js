'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {client,paged,STORE_ORDER,WAREHOUSES}=require('./update-script');
const price=v=>typeof v==='number'||typeof v==='string'&&v.trim() ? (Number.isFinite(Number(v))&&Number(v)>0?Number(v):null):null;
const id=v=>{if(v==null||!String(v).trim())throw Error('Missing identifier');return String(v);};
function rows(d){
 const x=d?.nomenclatures;
 if(Array.isArray(x))return x;
 if(x&&typeof x==='object')return 'id' in x||'hierarchicalId' in x?[x]:Object.values(x);
 throw Error('Missing nomenclatures');
}
async function cursor(api,params,size,limit=450){
 const found=new Map(),positions=new Set();
 let position;
 for(let page=0;page<limit;page++){
  const d=await api.get('v2/nomenclature/list',{...params,withBalance:false,pageSize:size,order:'after',...(position==null?{}:{position})});
  const part=rows(d);
  for(const x of part){
   const k=x.isParent?'F:'+id(x.hierarchicalId??x.id):'P:'+id(x.id);
   if(found.has(k))throw Error('Duplicate cursor row on page '+page);
   found.set(k,x);
  }
  if(d?.outcome?.hasMore===false)return {found,pages:page+1};
  if(d?.outcome?.hasMore!==true||!part.length)throw Error('Incomplete cursor pagination');
  const next=id(part.at(-1).hierarchicalId);
  if(!/^\d+$/.test(next)||positions.has(next))throw Error('Invalid/repeated cursor position');
  positions.add(next);position=next;
 }
 throw Error('Cursor page limit exceeded');
}
async function selftest(){
 const p=(n)=>({id:n,hierarchicalId:n,isParent:false,cost:10});
 let calls=0;
 const mock={get:async(_,q)=>{calls++;if(calls===1){assert.equal(q.position,undefined);return {nomenclatures:[p(1),p(2)],outcome:{hasMore:true}};}assert.equal(q.position,'2');return {nomenclatures:[p(3)],outcome:{hasMore:false}};}};
 assert.equal((await cursor(mock,{},200)).found.size,3);
 await assert.rejects(()=>cursor({get:async()=>({nomenclatures:[p(1)],outcome:{hasMore:true}})}, {},200),/Duplicate/);
 await assert.rejects(()=>cursor({get:async()=>({nomenclatures:[],outcome:{hasMore:true}})}, {},200),/Incomplete/);
 await assert.rejects(()=>cursor({get:async()=>({nomenclatures:[{id:1}],outcome:{hasMore:true}})}, {},200),/Missing identifier/);
 assert.equal(price('0'),null);assert.equal(price('2800'),2800);
 console.log('Cursor unit checks passed');
}
function productMap(found){
 return new Map([...found].filter(([k])=>k.startsWith('P:')).map(([k,v])=>[k.slice(2),v]));
}
async function main(){
 await selftest();
 const prev=JSON.parse(fs.readFileSync('data.json','utf8'));
 assert.deepEqual(prev.stores,STORE_ORDER);
 const wanted=new Map();
 for(const c of prev.categories)for(const g of c.items)for(const f of g.flavors){
  const k=id(f.id);if(wanted.has(k))throw Error('Duplicate catalog ID');
  wanted.set(k,{f,category:c.name,folder:g.folderId==null?null:String(g.folderId)});
 }
 const api=client(process.env);
 await api.login();
 const started=Date.now(),report={positions:wanted.size,stores:[],base:{},historical:{}};
 const save=()=>fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 let historical=0,historicalDifferences=0;
 for(const {f} of wanted.values())for(const sp of Object.values(f.storePrices||{})){
  if(price(sp.price)===null)continue;historical++;if(price(sp.price)!==price(f.price))historicalDifferences++;
 }
 report.historical={observations:historical,differences:historicalDifferences};
 const global=productMap((await cursor(api,{},200)).found);
 const current=new Map();
 for(const [k,row] of global)if(wanted.has(k)&&price(row.cost)!==null)current.set(k,price(row.cost));
 report.base={initial:current.size};
 const folderMap=new Map();
 for(const [k,v] of wanted){
  const folder=global.get(k)?.hierarchicalParent??v.folder;
  if(folder!=null){
   const f=String(folder);if(!folderMap.has(f))folderMap.set(f,{ids:[],category:v.category});
   folderMap.get(f).ids.push(k);
  }
 }
 const baseFolders=new Map();
 async function baseFor(folder){
  if(baseFolders.has(folder))return baseFolders.get(folder);
  let rows=[];
  try{rows=await paged(api,{folder,withBalance:false},100);}
  catch(e){(report.base.errors??=[]).push({folder,error:e.message});}
  const out=new Map();
  for(const row of rows)if(!row.isParent&&wanted.has(String(row.id))&&price(row.cost)!==null)out.set(String(row.id),price(row.cost));
  baseFolders.set(folder,out);return out;
 }
 for(const [i,name] of STORE_ORDER.entries()){
  const t=Date.now(),before=api.count(),pointId=WAREHOUSES.get(name).pointId;
  const active=new Set([...wanted].filter(([,v])=>v.f.stores?.includes(i)).map(([k])=>k));
  const candidates=[...folderMap].map(([folder,v])=>({folder,category:v.category,ids:v.ids.filter(k=>active.has(k))})).filter(x=>x.ids.length).sort((a,b)=>b.ids.length-a.ids.length||a.folder.localeCompare(b.folder));
  const selected=[],picked=new Set();
  function add(v){if(v&&!picked.has(v.folder)&&selected.length<24){picked.add(v.folder);selected.push(v);}}
  // Cover each active category first, then high-coverage folders and previously unconfirmed store prices.
  const categories=[...new Set(candidates.map(v=>v.category))];
  for(const cat of categories)add(candidates.find(v=>v.category===cat));
  for(const v of candidates.slice().sort((a,b)=>b.ids.filter(k=>!wanted.get(k).f.storePrices?.[i]).length-a.ids.filter(k=>!wanted.get(k).f.storePrices?.[i]).length).slice(0,8))add(v);
  for(const v of candidates)add(v);
  const entry={store:name,available:active.size,selectedFolders:selected.length,categories:[],expected:0,matched:0,missing:0,noPrice:0,noBase:0,compared:0,differences:[],failedFolders:[],rootProbe:null};
  report.stores.push(entry);
  const seen=new Map(),sampleIds=new Set(),covered=new Set();
  const catStats=new Set();
  // Root with balances uses a separate request shape from the earlier failed cursor.
  // Limit it to one request page; only use it for diagnostic coverage, not as proof of completeness.
  try{
   const root=await api.get('v2/nomenclature/list',{pointId,withBalance:true,page:0,pageSize:25});
   entry.rootProbe={rows:rows(root).length,hasMore:root.outcome?.hasMore??null};
  }catch(e){entry.rootProbe={error:e.message};}
  for(const v of selected){
   if(Date.now()-started>32*60000||api.count()>1550){entry.truncated=true;break;}
   for(const k of v.ids)sampleIds.add(k);
   catStats.add(v.category);
   let part;
   try{part=await paged(api,{pointId,folder:v.folder,withBalance:true},100);}
   catch(e){
    try{part=await paged(api,{pointId,folder:v.folder,withBalance:true},25);}
    catch(e2){entry.failedFolders.push({folder:v.folder,error:e2.message});continue;}
   }
   for(const k of v.ids)covered.add(k);
   for(const row of part){
    const k=String(row.id);
    if(row.isParent||!active.has(k)||!wanted.has(k))continue;
    const p=price(row.cost);
    if(seen.has(k)&&seen.get(k)!==p)throw Error('Conflicting store price for '+name+' ID '+k);
    seen.set(k,p);
    if(!current.has(k)){
     const local=await baseFor(v.folder);
     if(local.has(k))current.set(k,local.get(k));
    }
   }
  }
  entry.categories=[...catStats];entry.expected=sampleIds.size;entry.validatedFolderIds=covered.size;
  for(const k of sampleIds){
   if(!seen.has(k)){entry.missing++;continue;}
   entry.matched++;
   const p=seen.get(k);
   if(p===null){entry.noPrice++;continue;}
   if(!current.has(k)){entry.noBase++;continue;}
   entry.compared++;
   if(current.get(k)!==p)entry.differences.push({id:k,base:current.get(k),storePrice:p});
  }
  entry.requests=api.count()-before;entry.seconds=Math.round((Date.now()-t)/1000);
  console.log('Store price comparison: '+JSON.stringify(entry));save();
 }
 report.base.final=current.size;report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();
 report.totals=report.stores.reduce((o,s)=>({available:o.available+s.available,expected:o.expected+s.expected,compared:o.compared+s.compared,differences:o.differences+s.differences.length,missing:o.missing+s.missing,noPrice:o.noPrice+s.noPrice,noBase:o.noBase+s.noBase,failedFolders:o.failedFolders+s.failedFolders.length}),{available:0,expected:0,compared:0,differences:0,missing:0,noPrice:0,noBase:0,failedFolders:0});
 save();
 console.log('Store price audit result: '+JSON.stringify({stores:report.stores.length,...report.totals,seconds:report.seconds,requests:report.requests,historical:report.historical}));
}
if(require.main===module){
 (process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Store price audit stopped: '+e.message);process.exitCode=1;});
}
module.exports={cursor};

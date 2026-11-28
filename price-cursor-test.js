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
const samples=['11324','7898','7596','9279','7842','12202','7788','11596','8113','9792','10052','9274'];
async function priceLists(api,pointId,actualDate){
 const items=new Map();
 for(let page=0;page<20;page++){
  const d=await api.get('nomenclature/price-list',{pointId,actualDate,page,pageSize:100});
  const field=['priceLists','priceList','prices','items','data','result'].find(k=>d?.[k]!=null);
  const x=Array.isArray(d)?d:d?.[field];
  if(!x||typeof x!=='object')throw Error('Unknown price list response fields: '+Object.keys(d||{}).join(','));
  const part=Array.isArray(x)?x:x.id!=null?[x]:Object.values(x);
  for(const item of part){const k=id(item.id);if(items.has(k))throw Error('Repeated price list ID');items.set(k,{id:k});}
  if(d?.outcome?.hasMore===false||(!d?.outcome&&part.length<100))return [...items.values()];
  if(d?.outcome?.hasMore!==true||!part.length)throw Error('Uncertain price list pagination');
 }
 throw Error('Price list page limit');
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
  wanted.set(k,{f,folder:g.folderId});
 }
 const underlying=client(process.env);
 const api={login:underlying.login,count:underlying.count,get:async(...a)=>{
  if(underlying.count()>=1800)throw Error('Diagnostic request budget reached');
  return underlying.get(...a);
 }};
 await api.login();
 const started=Date.now(),report={positions:wanted.size,startedAt:new Date().toISOString(),stores:[],missing:{}};
 const save=()=>fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 const global=productMap((await cursor(api,{},200)).found);
 const missing=new Set([...wanted.keys()].filter(k=>price(global.get(k)?.cost)===null));
 report.global={products:global.size,confirmed:wanted.size-missing.size,missing:missing.size};
 const actualDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
 let points=new Map();
 try{
  const d=await api.get('point/list',{product:'retail',withPrices:true,page:0,pageSize:100});
  const p=d.salesPoints;
  if(!Array.isArray(p)||d.outcome?.hasMore===true)throw Error('Unexpected point list');
  points=new Map(p.map(x=>[String(x.id),x]));
 }catch(e){report.pointError=e.message;}
 for(const name of STORE_ORDER){
  const start=Date.now(),before=api.count(),pointId=WAREHOUSES.get(name).pointId;
  const point=points.get(String(pointId)),entry={store:name,defaultPriceList:point?.defaultPriceList??null,attempts:[]};
  report.stores.push(entry);
  let lists=[];
  try{lists=await priceLists(api,pointId,actualDate);entry.activeLists=lists.map(x=>x.id);}
  catch(e){entry.listError=e.message;}
  const choices=[...new Set([point?.defaultPriceList,...lists.map(x=>x.id)].filter(v=>v!=null&&/^\d+$/.test(String(v))&&Number(v)>0).map(String))].slice(0,3);
  const control=new Map();
  for(const folder of ['11324','7898','7596']){
   try{for(const row of await paged(api,{pointId,folder,withBalance:true},100))if(!row.isParent&&wanted.has(String(row.id)))control.set(String(row.id),price(row.cost));}
   catch(e){(entry.controlErrors??=[]).push({folder,error:e.message});}
  }
  for(const list of choices){
   const test={priceListId:list,active:lists.some(x=>x.id===list),default:String(point?.defaultPriceList)===list};
   entry.attempts.push(test);
   let result;
   for(const size of [200,25]){
    try{result=await cursor(api,{pointId,priceListId:list},size,350);test.pageSize=size;break;}
    catch(e){(test.errors??=[]).push(e.message);if(!e.status||![400,422,500,502,503,504].includes(e.status))break;}
   }
   if(result){
    const products=productMap(result.found);
    test.products=products.size;
    test.known=[...products].filter(([k,v])=>wanted.has(k)&&price(v.cost)!==null).length;
    test.sampled=control.size;test.sampleMissing=0;test.differences=0;
    for(const [k,v] of control){if(!products.has(k))test.sampleMissing++;else if(price(products.get(k).cost)!==v)test.differences++;}
    test.recoveredMissing=[...missing].filter(k=>price(products.get(k)?.cost)!==null).length;
    test.differentFromGlobal=[...products].filter(([k,v])=>price(v.cost)!==null&&price(global.get(k)?.cost)!==null&&price(v.cost)!==price(global.get(k).cost)).length;
   }
  }
  entry.seconds=Math.round((Date.now()-start)/1000);entry.requests=api.count()-before;
  console.log('Price list scope: '+JSON.stringify(entry));save();
  if(api.count()>1250)break;
 }
 // Only base-price recovery here; shop prices never substitute for global prices.
 const folders=new Set();
 for(const k of missing){
  const v=wanted.get(k);
  if(v.folder!=null&&String(v.folder).trim())folders.add(String(v.folder));
 }
 const recovered=new Map(),failures=[];
 for(const folder of folders){
  if(api.count()>=1550)break;
  let part;
  for(const size of [100,25]){
   try{part=await paged(api,{folder,withBalance:false},size);break;}
   catch(e){if(size===25)failures.push({folder,error:e.message});if(!e.status||![400,422,500,502,503,504].includes(e.status))break;}
  }
  for(const row of part||[])if(!row.isParent&&missing.has(String(row.id))&&price(row.cost)!==null)recovered.set(String(row.id),price(row.cost));
 }
 report.missing={initial:missing.size,folders:folders.size,folderFailures:failures,recoveredByFolder:recovered.size,searchAttempted:0,searchErrors:[],recoveredBySearch:0};
 for(const k of missing){
  if(recovered.has(k)||report.missing.searchAttempted>=40||api.count()>=1700)continue;
  const v=wanted.get(k).f;
  const search=String(v.sourceName||'').trim();
  if(search.length<4)continue;
  report.missing.searchAttempted++;
  try{
   const found=productMap((await cursor(api,{searchString:search},25,10)).found);
   const p=price(found.get(k)?.cost);
   if(p!==null){recovered.set(k,p);report.missing.recoveredBySearch++;}
  }catch(e){report.missing.searchErrors.push({id:k,error:e.message});}
 }
 report.missing.remaining=[...missing].filter(k=>!recovered.has(k));
 report.missing.remainingCount=report.missing.remaining.length;
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();
 report.finishedAt=new Date().toISOString();save();
 console.log('Missing price result: '+JSON.stringify({...report.missing,remaining:undefined}));
 console.log('Price list diagnostic result: '+JSON.stringify({global:report.global,storesChecked:report.stores.length,seconds:report.seconds,requests:report.requests}));
}
if(require.main===module){
 (process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Price list diagnostic stopped: '+e.message);process.exitCode=1;});
}
module.exports={cursor};

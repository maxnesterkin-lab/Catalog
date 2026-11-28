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
async function main(){
 await selftest();
 const prev=JSON.parse(fs.readFileSync('data.json','utf8'));
 assert.deepEqual(prev.stores,STORE_ORDER);
 const wanted=new Map();
 for(const c of prev.categories)for(const g of c.items)for(const f of g.flavors){
  const k=id(f.id);if(wanted.has(k))throw Error('Duplicate catalog ID');
  wanted.set(k,f);
 }
 assert(wanted.size>0);
 const underlying=client(process.env);
 const api={login:underlying.login,count:underlying.count,get:async(...a)=>{
  if(underlying.count()>=2200)throw Error('Diagnostic request budget reached');
  return underlying.get(...a);
 }};
 await api.login();
 const started=Date.now(),report={positions:wanted.size,startedAt:new Date().toISOString(),scopes:[]};
 const scopes=[{name:'global',params:{}},...STORE_ORDER.map((name,i)=>({name,i,params:{pointId:WAREHOUSES.get(name).pointId}}))];
 for(const scope of scopes){
  const start=Date.now(),before=api.count(),entry={scope:scope.name,attempts:[],sampleErrors:[]};
  report.scopes.push(entry);
  let result;
  for(const size of [200,100,25]){
   try{result=await cursor(api,scope.params,size);entry.pageSize=size;break;}
   catch(e){entry.attempts.push({pageSize:size,error:e.message});if(!e.status||![400,414,422,500,502,503,504].includes(e.status))break;}
  }
  if(result){
   const products=new Map([...result.found].filter(([k])=>k.startsWith('P:')).map(([k,v])=>[k.slice(2),v]));
   const known=[...products].filter(([k])=>wanted.has(k));
   entry.pages=result.pages;entry.folders=result.found.size-products.size;
   entry.products=products.size;entry.known=known.length;entry.positivePrices=known.filter(([,v])=>price(v.cost)!==null).length;
   entry.otherIds=products.size-known.length; // not automatically eligible additions
   entry.parentField=known.filter(([,v])=>v.hierarchicalParent!=null).length;
   const control=new Map();
   for(const folder of samples){
    try{
     const part=await paged(api,{...scope.params,folder,withBalance:scope.i!==undefined},100);
     for(const row of part)if(!row.isParent&&wanted.has(String(row.id)))control.set(String(row.id),price(row.cost));
    }catch(e){entry.sampleErrors.push({folder,error:e.message});}
   }
   entry.sampled=control.size;entry.sampleMissing=0;entry.priceDifferences=0;
   for(const [k,v] of control){
    if(!products.has(k))entry.sampleMissing++;
    else if(price(products.get(k).cost)!==v)entry.priceDifferences++;
   }
   entry.pasito=['11322','10569'].map(k=>({id:k,returned:products.has(k),price:price(products.get(k)?.cost)}));
  }
  entry.seconds=Math.round((Date.now()-start)/1000);entry.requests=api.count()-before;
  console.log('Price cursor scope: '+JSON.stringify(entry));
  fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
  if(api.count()>=2100)break;
 }
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();
 report.finishedAt=new Date().toISOString();
 fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 console.log('Price cursor result: '+JSON.stringify(report));
}
if(require.main===module){
 (process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Price cursor diagnostic stopped: '+e.message);process.exitCode=1;});
}
module.exports={cursor};

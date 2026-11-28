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
const targets=[{id:'14396',folder:'10896',search:'Соур Бласт'},{id:'9186',folder:'8821',search:'Sky Blue'}];
function inspect(row){
 const raw=Object.hasOwn(row,'cost')?row.cost:null;
 return {id:String(row.id),name:row.name,folder:row.hierarchicalParent??null,costPresent:Object.hasOwn(row,'cost'),costType:typeof raw,cost:raw,positivePrice:price(raw)};
}
async function main(){
 await selftest();
 const api=client(process.env);
 await api.login();
 const started=Date.now(),report={items:[]};
 for(const target of targets){
  const entry={id:target.id,folder:target.folder,checks:[],matches:[]};
  report.items.push(entry);
  async function check(label,read,scope='global'){
   try{
    const part=await read();
    const matches=part.filter(x=>!x.isParent&&String(x.id)===target.id).map(inspect);
    entry.checks.push({label,scope,rows:part.length,matches});
    entry.matches.push(...matches.map(x=>({...x,scope,method:label})));
    return matches;
   }catch(e){entry.checks.push({label,scope,error:e.message});return [];}
  }
  for(const size of [100,25,10,3,1]){
   const match=await check('folder paged '+size,()=>paged(api,{folder:target.folder,withBalance:false},size));
   if(match.length)break;
  }
  for(const size of [25,10]){
   const match=await check('folder cursor '+size,async()=>[...(await cursor(api,{folder:target.folder},size,120)).found.values()]);
   if(match.length)break;
  }
  for(const size of [25,5,1]){
   const match=await check('short search '+size,()=>paged(api,{searchString:target.search,withBalance:false},size));
   if(match.length)break;
  }
  for(const name of STORE_ORDER){
   const pointId=WAREHOUSES.get(name).pointId;
   await check('store folder',()=>paged(api,{pointId,folder:target.folder,withBalance:true},25),name);
   if(api.count()>600)break;
  }
  const prices=[...new Set(entry.matches.filter(x=>x.scope==='global'&&x.positivePrice!==null).map(x=>x.positivePrice))];
  entry.baseStatus=prices.length===1?'confirmed':prices.length>1?'conflict':'unconfirmed';
  entry.basePrice=prices.length===1?prices[0]:null;
  console.log('Final two item: '+JSON.stringify(entry));
  fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 }
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();
 fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 console.log('Final two result: '+JSON.stringify({seconds:report.seconds,requests:report.requests,items:report.items.map(x=>({id:x.id,baseStatus:x.baseStatus,basePrice:x.basePrice,storeMatches:x.matches.filter(y=>y.scope!=='global'&&y.positivePrice!==null).length}))}));
}
if(require.main===module){
 (process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Final two diagnostic stopped: '+e.message);process.exitCode=1;});
}
module.exports={cursor};

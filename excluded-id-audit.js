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
const {fillWarehouseBalances}=require('./update-script');
const TARGETS=['13756','3805','14326','14306'];
async function main(){
 await selftest();
 const api=client(process.env);await api.login();
 const started=Date.now(),report={items:[],failedFolders:[]};
 const found=new Map(),folders=new Map();
 function record(row,parent,method){
  if(row.isParent){const k=id(row.hierarchicalId??row.id);folders.set(k,{name:row.name,parent:parent??row.hierarchicalParent??null});return;}
  const k=id(row.id);if(!TARGETS.includes(k))return;
  const raw={id:k,name:row.name,parent:parent??row.hierarchicalParent??null,cost:row.cost??null,method};
  if(found.has(k)&&found.get(k).name!==raw.name)throw Error('Conflicting names for '+k);
  found.set(k,raw);
 }
 const save=()=>fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 const fast=await cursor(api,{},200);
 for(const row of fast.found.values())record(row,null,'cursor');
 console.log('Excluded IDs found by cursor: '+JSON.stringify([...found.values()]));
 const root=await paged(api,{withBalance:false},100);
 const queue=[],visited=new Set();
 for(const row of root){record(row,null,'root');if(row.isParent)queue.push(id(row.hierarchicalId??row.id));}
 while(queue.length&&found.size<TARGETS.length&&Date.now()-started<29*60000&&api.count()<1600){
  const k=queue.shift();if(visited.has(k))continue;visited.add(k);
  let part,last;
  for(const size of [100,25,5,1]){
   try{part=await paged(api,{folder:k,withBalance:false},size);break;}
   catch(e){last=e;if(e.status&&e.status<500)break;}
  }
  if(!part){report.failedFolders.push({folder:k,error:last?.message});continue;}
  for(const row of part){record(row,k,'folder');if(row.isParent)queue.push(id(row.hierarchicalId??row.id));}
  if(visited.size%50===0)console.log('Excluded ID audit: folders='+visited.size+'; found='+found.size);
 }
 const leaves=TARGETS.map(k=>({id:k,stock:Array(STORE_ORDER.length).fill(null)}));
 for(const [si,name] of STORE_ORDER.entries()){
  try{await fillWarehouseBalances(api,{name,...WAREHOUSES.get(name)},leaves,si,console.log,true,50);}
  catch(e){(report.stockErrors??=[]).push({store:name,error:e.message});}
 }
 for(const leaf of leaves){
  const row=found.get(leaf.id),names=[],seen=new Set();let parent=row?.parent;
  while(parent!=null&&!seen.has(String(parent))&&folders.has(String(parent))){
   seen.add(String(parent));const f=folders.get(String(parent));names.unshift(f.name);parent=f.parent;
  }
  const item={id:leaf.id,found:!!row,name:row?.name??null,price:row?.cost??null,folderPath:names,folder:row?.parent??null,method:row?.method??null,stocks:Object.fromEntries(STORE_ORDER.map((s,i)=>[s,leaf.stock[i]]))};
  report.items.push(item);console.log('Excluded ID detail: '+JSON.stringify(item));
 }
 report.visited=visited.size;report.remainingFolders=queue.length;report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();save();
 console.log('Excluded ID result: '+JSON.stringify({found:found.size,total:TARGETS.length,failedFolders:report.failedFolders.length,remainingFolders:report.remainingFolders,seconds:report.seconds,requests:report.requests}));
}
if(require.main===module){
 (process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Excluded ID audit stopped: '+e.message);process.exitCode=1;});
}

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
const targets=['14396','8501','14391','9503','14392','11646','11042','9186','14494','8509','10315','8496'];
async function main(){
 await selftest();
 const prev=JSON.parse(fs.readFileSync('data.json','utf8'));
 assert.deepEqual(prev.stores,STORE_ORDER);
 const wanted=new Map();
 for(const c of prev.categories)for(const g of c.items)for(const f of g.flavors){
  if(targets.includes(String(f.id)))wanted.set(String(f.id),{f,folder:g.folderId});
 }
 assert.equal(wanted.size,targets.length);
 const api=client(process.env);
 await api.login();
 const started=Date.now(),report={items:[]};
 for(const [k,{f,folder}] of wanted){
  const source=String(f.sourceName||'').trim();
  const entry={id:k,source,savedPrice:f.price,base:[],stores:[],errors:[]};
  report.items.push(entry);
  const variants=[...new Set([source,source.replace(/[()]/g,'').replace(/\s+/g,' '),source.split(' - ')[0],String(f.name).replace(/ — /g,' ')])].filter(s=>s.length>=4);
  const find=async(params,label,out)=>{
   try{
    const result=await cursor(api,params,50,12);
    const row=result.found.get('P:'+k);
    if(row)out.push({method:label,price:price(row.cost),folder:row.hierarchicalParent??null});
   }catch(e){entry.errors.push({method:label,error:e.message});}
  };
  for(const s of variants){
   await find({searchString:s},'search:'+s,entry.base);
   if(entry.base.some(x=>x.price!==null))break;
  }
  if(folder!=null&&!entry.base.some(x=>x.price!==null))await find({folder},'folder:'+folder,entry.base);
  const confirmed=entry.base.filter(x=>x.price!==null);
  const folders=[...new Set([folder,...confirmed.map(x=>x.folder)].filter(v=>v!=null).map(String))];
  // Verify a discovered parent through the traditional endpoint; no inference from a different SKU.
  for(const parent of folders){
   try{
    const rows=await paged(api,{folder:parent,withBalance:false},100);
    const row=rows.find(x=>!x.isParent&&String(x.id)===k);
    if(row)entry.base.push({method:'control-folder:'+parent,price:price(row.cost)});
   }catch(e){entry.errors.push({method:'control-folder:'+parent,error:e.message});}
  }
  for(const i of [...new Set([2,...(f.stores||[])])]){
   if(api.count()>650)break;
   const name=STORE_ORDER[i],pointId=WAREHOUSES.get(name).pointId;
   const hits=[];
   for(const s of variants.slice(0,2)){
    await find({pointId,searchString:s},name+':search:'+s,hits);
    if(hits.some(x=>x.price!==null))break;
   }
   if(!hits.some(x=>x.price!==null)){
    for(const parent of folders.slice(0,2)){
     try{
      const rows=await paged(api,{pointId,folder:parent,withBalance:true},100);
      const row=rows.find(x=>!x.isParent&&String(x.id)===k);
      if(row)hits.push({method:'control-folder:'+parent,price:price(row.cost)});
     }catch(e){entry.errors.push({method:name+':folder:'+parent,error:e.message});}
    }
   }
   entry.stores.push({name,hits});
  }
  const prices=[...new Set(entry.base.map(x=>x.price).filter(x=>x!==null))];
  entry.baseStatus=prices.length===1?'confirmed':prices.length>1?'conflict':'unconfirmed';
  entry.basePrice=prices.length===1?prices[0]:null;
  console.log('Target price: '+JSON.stringify(entry));
  fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 }
 report.confirmed=report.items.filter(x=>x.baseStatus==='confirmed').length;
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();
 fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 console.log('Target price result: '+JSON.stringify({confirmed:report.confirmed,total:targets.length,unconfirmed:report.items.filter(x=>x.baseStatus!=='confirmed').map(x=>x.id),seconds:report.seconds,requests:report.requests}));
}
if(require.main===module){
 (process.argv[2]==='--self-test'?selftest():main()).catch(e=>{console.error('Target diagnostic stopped: '+e.message);process.exitCode=1;});
}
module.exports={cursor};

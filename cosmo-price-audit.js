'use strict';
const fs=require('node:fs');
const {client,paged,STORE_ORDER,WAREHOUSES}=require('./update-script');
const {cursor,price}=require('./fast-catalog-discovery');
const targets=[{id:'12542',folder:'12545'},{id:'12523',folder:'12520'}];
async function main(){
 const api=client(process.env);await api.login();
 const prev=JSON.parse(fs.readFileSync('data.json','utf8')),report={items:[],startedAt:new Date().toISOString()};
 const started=Date.now();
 for(const target of targets){
  const found=prev.categories.flatMap(c=>c.items.flatMap(g=>g.flavors)).find(f=>String(f.id)===target.id);
  if(!found)throw Error('Missing local ID '+target.id);
  const item={...target,source:found.sourceName,savedPrice:found.price,checks:[]};
  report.items.push(item);
  const check=async(label,scope,read)=>{
   try{const rows=await read();const match=rows.filter(x=>!x.isParent&&String(x.id)===target.id).map(x=>({id:String(x.id),name:x.name,cost:x.cost??null,price:price(x.cost),parent:x.hierarchicalParent??null}));
    item.checks.push({label,scope,rows:rows.length,match});return match.some(x=>x.price!==null);
   }catch(e){item.checks.push({label,scope,error:e.message});return false;}
  };
  for(const size of [100,25,5,1]){
   if(await check('folder paged '+size,'global',()=>paged(api,{folder:target.folder,withBalance:false},size)))break;
  }
  for(const size of [25,5]){
   if(await check('folder cursor '+size,'global',async()=>[...(await cursor(api,{folder:target.folder},size,60)).found.values()]))break;
  }
  for(const s of [...new Set([found.sourceName,'Яблоко Клубника','Яблоко',String(found.sourceName).split(' - ')[0]])]){
   if(await check('search paged '+s,'global',()=>paged(api,{searchString:s,withBalance:false},25)))break;
   if(await check('search cursor '+s,'global',async()=>[...(await cursor(api,{searchString:s},25,20)).found.values()]))break;
  }
  for(const i of [...new Set([2,...(found.stores||[]),0,1])]){
   if(Date.now()-started>12*60000||api.count()>450)break;
   const name=STORE_ORDER[i],pointId=WAREHOUSES.get(name).pointId;
   await check('store folder',name,()=>paged(api,{pointId,folder:target.folder,withBalance:true},25));
  }
  const global=[...new Set(item.checks.filter(x=>x.scope==='global').flatMap(x=>(x.match||[]).map(r=>r.price)).filter(x=>x!==null))];
  const store=[...new Set(item.checks.filter(x=>x.scope!=='global').flatMap(x=>(x.match||[]).map(r=>r.price)).filter(x=>x!==null))];
  item.globalPrices=global;item.storePrices=store;item.status=global.length===1&&store.every(p=>p===global[0])?'confirmed':global.length>1||store.length>1||global.length&&store.some(p=>p!==global[0])?'conflict':'unconfirmed';
  console.log('COSMO price detail: '+JSON.stringify(item));
  fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 }
 report.seconds=Math.round((Date.now()-started)/1000);report.requests=api.count();fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));
 console.log('COSMO price result: '+JSON.stringify({seconds:report.seconds,requests:report.requests,items:report.items.map(x=>({id:x.id,status:x.status,globalPrices:x.globalPrices,storePrices:x.storePrices,savedPrice:x.savedPrice}))}));
}
if(require.main===module)main().catch(e=>{console.error('COSMO diagnosis stopped: '+e.message);process.exitCode=1;});

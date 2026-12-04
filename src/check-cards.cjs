'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {openWithLease}=require('./db-lease.cjs');
const {load}=require('./db.cjs');
const {client}=require('./saby-client.cjs');
const {lookup}=require('../engine/price-recovery.js');
async function main(){
  const file=path.resolve(process.env.SQLITE_PATH||'var/catalog.sqlite');
  const db=openWithLease(file,{readOnly:true});
  let snapshot,recent;
  try{
    snapshot=load(db).data;
    recent=db.prepare("SELECT detail FROM catalog_sync_log WHERE mode='full' AND outcome='success' ORDER BY id DESC LIMIT 1").get();
  }finally{db.close();}
  const detail=JSON.parse(recent?.detail||'{}');
  const ids=new Set([...(detail.price?.recovery?.results||[]),...(detail.price?.retained||[])].map(x=>String(x.id)));
  if(!ids.size){console.log('No missing-price targets in the latest full report.');return;}
  const items=new Map(snapshot.categories.flatMap(c=>c.items.flatMap(g=>g.flavors.map(f=>[String(f.id),f]))));
  const api=client(process.env),results=[];
  for(const id of [...ids].slice(0,3)){
    const item=items.get(id);
    if(!item)continue;
    try{
      const r=await lookup(api,item,{probe:true});
      results.push({id,name:item.name,...r,savedPrice:item.price,agreesWithSearch:r.status==='card' && r.searchPrice!=null?r.searchPrice===r.cost:null});
    }catch(error){
      if(error.status!==500)throw error;
      results.push({id,status:'search_http_500'});
    }
  }
  const output=path.join(path.dirname(file),'card-check.json');
  fs.writeFileSync(output,JSON.stringify({results,requests:api.count()},null,2));
  console.log(JSON.stringify(results,null,2));console.log(output);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

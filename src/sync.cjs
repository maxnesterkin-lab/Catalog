'use strict';
const path=require('node:path');
const {locked,load,saveFull}=require('./db.cjs');
const {flatten,stockOnly}=require('./model.cjs');
function validateFull(old,next,report){
  if(report.readyForReview!==true)throw Error('Full candidate rejected');
  require('node:assert/strict').deepEqual(old.stores,next.stores,'Store order changed');
  const before=flatten(old).products,after=new Set(flatten(next).products.map(p=>p.id));
  if(before.some(p=>!after.has(p.id)) || after.size!==before.length+(report.assortment?.added?.length??-1))
    throw Error('Unexpected assortment changes');
}
// Prepare an older snapshot in memory. Publish the new store only after all warehouses succeed.
function withNetworkStore(data){
  const legacy=['Баумана','ГУМ','Гаджиева','КТМ','Крупской','Книповича','Кольский','Ленина','Мир','ПЗ','Североморск'];
  if(JSON.stringify(data.stores)!==JSON.stringify(legacy))return data;
  const next=structuredClone(data);
  next.stores.push('SI Орликовой');
  for(const category of next.categories)for(const group of category.items)for(const f of group.flavors){
    f.stockStatus.push('zero');
    if(f.stockQuantities)f.stockQuantities.push(0);
  }
  return next;
}
async function synchronize(file,mode,engine){
  if(!['stock','full'].includes(mode))throw Error('Unknown mode');
  return locked(file,async db=>{
    const id=db.prepare("INSERT INTO catalog_sync_log(mode,outcome) VALUES(?,'running')").run(mode).lastInsertRowid;
    const finish=db.prepare('UPDATE catalog_sync_log SET ended_at=CURRENT_TIMESTAMP,outcome=?,detail=? WHERE id=?');
    const start=Date.now();
    let api;
    try{
      const {data:stored}=load(db);
      const old=withNetworkStore(stored);
      let next,detail;
      if(mode==='stock'){
        const {client}=require(path.join(engine,'update-script.js'));
        const {benchmark}=require(path.join(engine,'fast-stock-test.js'));
        api=client(process.env);
        const {candidate,stats}=await benchmark(api,old,500);
        next={...candidate,stockUpdated:new Date().toISOString()};
        stockOnly(old,next);
        detail={stats,metrics:api.metrics()};
      }else{
        const {buildCatalog}=require(path.join(engine,'fast-integrated-test.js'));
        const full=await buildCatalog(old);
        next=full.candidate;
        detail=full.report;
        validateFull(old,next,detail);
      }
      const writeStart=Date.now();
      const written=saveFull(db,next,stored);
      const result={...detail,...written,writeMs:Date.now()-writeStart,elapsedMs:Date.now()-start,mode};
      finish.run('success',JSON.stringify(result),id);
      const counts=detail.price;
      console.log(JSON.stringify({mode,elapsedMs:result.elapsedMs,requests:detail.metrics?.requests??detail.requests,
        ...written,writeMs:result.writeMs,price:counts && {confirmed:counts.confirmed,retained:counts.retained.length,
        manual:counts.manual.length,discoveryRequests:counts.discoveryRequests,folderRequests:counts.folderRequests,recoveryRequests:counts.recovery.requests,
        errors:counts.errors.length,seconds:counts.seconds},stockSeconds:detail.stock?.seconds},null,2));
      return result;
    }catch(error){
      const failure={error:error.message.slice(0,500),elapsedMs:Date.now()-start,metrics:api?.metrics()};
      finish.run('failed',JSON.stringify(failure),id);
      throw error;
    }
  });
}
module.exports={synchronize,validateFull};

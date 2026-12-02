'use strict';
const path=require('node:path');
const {locked,load,saveFull}=require('./db.cjs');
const {flatten,stockOnly}=require('./model.cjs');
const {requestErrors}=require('../engine/full-recovery');
const {withoutRetiredWarehouse}=require('./warehouses.cjs');
function validateFull(old,next,report){
  if(report.readyForReview!==true)throw Error('Full candidate rejected');
  require('node:assert/strict').deepEqual(old.stores,next.stores,'Store order changed');
  const before=flatten(old).products,after=new Set(flatten(next).products.map(p=>p.id));
  if(before.some(p=>!after.has(p.id)) || after.size!==before.length+(report.assortment?.added?.length??-1))
    throw Error('Unexpected assortment changes');
}
async function synchronize(file,mode,engine){
  if(!['stock','full'].includes(mode))throw Error('Unknown mode');
  return locked(file,async db=>{
    const id=db.prepare("INSERT INTO catalog_sync_log(mode,outcome) VALUES(?,'running')").run(mode).lastInsertRowid;
    const finish=db.prepare('UPDATE catalog_sync_log SET ended_at=CURRENT_TIMESTAMP,outcome=?,detail=? WHERE id=?');
    const start=Date.now();
    let api;
    const detail={};
    function measurement(){
      const metrics=api?.metrics();
      if(!metrics)return {};
      const recovery=detail.price?.recovery;
      const errors=requestErrors(metrics);
      return {metrics,requests:metrics.requests,requestErrors:errors,
        mainRequests:metrics.requests-(recovery?.requests??0),mainRequestErrors:errors-(recovery?.errors??0)};
    }
    try{
      const {data:stored}=load(db);
      const old=withoutRetiredWarehouse(stored);
      let next;
      const {client}=require(path.join(engine,'update-script.js'));
      api=client(process.env);
      if(mode==='stock'){
        const {benchmark}=require(path.join(engine,'fast-stock-test.js'));
        const {candidate,stats}=await benchmark(api,old,500);
        next={...candidate,stockUpdated:new Date().toISOString()};
        stockOnly(old,next);
        detail.stats=stats;
      }else{
        const {buildCatalog}=require(path.join(engine,'fast-integrated-test.js'));
        const full=await buildCatalog(old,api,detail);
        next=full.candidate;
        validateFull(old,next,detail);
      }
      const writeStart=Date.now();
      const written=saveFull(db,next,stored);
      const result={...detail,...measurement(),...written,writeMs:Date.now()-writeStart,elapsedMs:Date.now()-start,mode};
      finish.run('success',JSON.stringify(result),id);
      const counts=detail.price;
      console.log(JSON.stringify({mode,elapsedMs:result.elapsedMs,requests:result.requests,
        ...written,writeMs:result.writeMs,price:counts && {confirmed:counts.confirmed,retained:counts.retained.length,
        manual:counts.manual.length,discoveryRequests:counts.discoveryRequests,folderRequests:counts.folderRequests,recoveryRequests:counts.recovery.requests,
        errors:counts.errors.length,seconds:counts.seconds},stockSeconds:detail.stock?.seconds},null,2));
      return result;
    }catch(error){
      const failure={...detail,...measurement(),error:error.message.slice(0,500),elapsedMs:Date.now()-start};
      finish.run('failed',JSON.stringify(failure),id);
      throw error;
    }
  });
}
module.exports={synchronize,validateFull};

'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const FULL_CRON='20 5,13,21 * * *';
const STOCK_CRONS=['5,35,50 * * * *','20 0-4,6-12,14-20,22-23 * * *'];
function selectMode(event,schedule,requested){
 if(event==='schedule'){
  if(schedule===FULL_CRON)return 'full';
  if(STOCK_CRONS.includes(schedule))return 'stock';
  throw Error('Unrecognized schedule');
 }
 if(event==='workflow_dispatch'&&['full','stock'].includes(requested))return requested;
 throw Error('Invalid sync mode/event');
}
function execute(script,args=[],timeoutMs){
 const r=spawnSync(process.execPath,[script,...args],{stdio:'inherit',timeout:timeoutMs,killSignal:'SIGKILL'});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(script+' exited '+(r.status??r.signal));
}
function validateCandidate(file,strict){
 const d=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!Array.isArray(d.stores)||![11,12].includes(d.stores.length)||!Array.isArray(d.categories)||!d.categories.length)throw Error('Invalid candidate catalog');
 const seen=new Set();
 let count=0;
 for(const c of d.categories)for(const g of c.items)for(const f of g.flavors){
  const id=String(f.id??'').trim();
  if(!id||seen.has(id))throw Error('Missing/duplicate candidate ID');
  seen.add(id);
  if(!Array.isArray(f.stores)||f.stores.some(i=>!Number.isInteger(i)||i<0||i>=d.stores.length))throw Error('Invalid store index');
  if(strict&&(!Array.isArray(f.stockStatus)||f.stockStatus.length!==d.stores.length||f.stockStatus.some(s=>!['available','zero','negative'].includes(s))))throw Error('Unconfirmed candidate stock');
  count++;
 }
 if(!count)throw Error('Empty candidate catalog');
 return d;
}
function runSync({event,schedule,requested,publish,candidate,dataPath='data.json',exec=execute,log=console.log}){
 const mode=selectMode(event,schedule,requested);
 const scheduled=event==='schedule';
 if(path.resolve(candidate)===path.resolve(dataPath))throw Error('Candidate must be separate');
 if(scheduled&&!publish)throw Error('Scheduled run must use production validation');
 const original=fs.readFileSync(dataPath);
 validateCandidate(dataPath,false);
 const restore=()=>fs.writeFileSync(dataPath,original);
 const clear=()=>{fs.rmSync(candidate,{force:true});fs.rmSync(candidate+'.report.json',{force:true});};
 const stock=()=>{
  clear();
  exec('fast-stock-test.js',[candidate,'200'],40*60*1000);
  validateCandidate(candidate,true);
 };
 let actual=mode,fallback=false;
 log('Selected sync mode: '+mode);
 try{
  clear();
  if(mode==='stock')stock();
  else{
   try{
    exec('fast-integrated-test.js',[candidate,dataPath],55*60*1000);
    const result=validateCandidate(candidate,true);
    const report=JSON.parse(fs.readFileSync(candidate+'.report.json','utf8'));
    if(report.readyForReview!==true)throw Error('Full candidate did not pass price/stock validation');
    const old=JSON.parse(original),oldIds=new Set(old.categories.flatMap(c=>c.items.flatMap(g=>g.flavors.map(f=>String(f.id)))));
    const newIds=new Set(result.categories.flatMap(c=>c.items.flatMap(g=>g.flavors.map(f=>String(f.id)))));
    if([...oldIds].some(k=>!newIds.has(k))||newIds.size!==oldIds.size+(report.assortment?.added?.length??-1))throw Error('Full candidate assortment count mismatch');
    if(JSON.stringify(old.stores)!==JSON.stringify(result.stores))throw Error('Full candidate store order changed');
   }catch(e){
    restore();clear();
    if(!scheduled)throw e;
    log('::warning::Full sync failed: '+e.message+'; trying stock-only fallback');
    actual='stock';fallback=true;stock();
   }
  }
  if(publish)fs.copyFileSync(candidate,dataPath);
  else restore();
  log('Effective sync mode: '+actual+'; fallback='+fallback);
  return {mode:actual,fallback};
 }catch(e){restore();clear();throw e;}
}
if(require.main===module){
 try{
  const result=runSync({event:process.env.GITHUB_EVENT_NAME,schedule:process.env.SCHEDULE_CRON,requested:process.env.REQUESTED_MODE||'full',publish:process.env.PUBLISH==='true',candidate:process.argv[2]});
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'### Saby sync\nEffective mode: '+result.mode+'; full failure fallback: '+result.fallback+'\n');
 }catch(e){console.error('Sync runner stopped: '+e.message);process.exitCode=1;}
}
module.exports={FULL_CRON,STOCK_CRONS,selectMode,execute,validateCandidate,runSync};

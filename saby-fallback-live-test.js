'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {runSync,execute,FULL_CRON}=require('./saby-sync-runner');
const original=fs.readFileSync('data.json');
const before=JSON.parse(original);
const candidate=process.argv[2];
try{
 const result=runSync({event:'schedule',schedule:FULL_CRON,publish:true,candidate,exec(script,args,timeout){
  if(script==='update-script.js')throw Error('SIMULATED HTTP 500 for fallback test');
  execute(script,args,timeout);
 }});
 assert.deepEqual(result,{mode:'stock',fallback:true});
 const after=JSON.parse(fs.readFileSync(candidate));
 assert.equal(after.updated,before.updated);
 assert.ok(Date.parse(after.stockUpdated)>0);
 const strip=d=>({...d,stockUpdated:undefined,categories:d.categories.map(c=>({...c,items:c.items.map(g=>({...g,flavors:g.flavors.map(({stores,stockStatus,negativeBalances,...f})=>f)}))}))});
 assert.deepEqual(strip(after),strip(before));
 console.log('Live fallback verified: old prices and assortment unchanged; fresh stock candidate validated; NO PUBLICATION');
}finally{fs.writeFileSync('data.json',original);}

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {FULL_CRON,STOCK_CRONS,selectMode,runSync}=require('./saby-sync-runner');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'saby-runner-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const dataPath=path.join(dir,'data.json'),candidate=path.join(dir,'candidate.json');
 const original={updated:'2026-11-28T00:00:00Z',stores:Array.from({length:11},(_,i)=>'store'+i),categories:[{items:[{flavors:[{id:'1',price:100,stores:[],stockStatus:Array(11).fill('zero')}]}]}]};
 fs.writeFileSync(dataPath,JSON.stringify(original));
 const fresh=structuredClone(original);fresh.stockUpdated='2026-11-29T00:00:00Z';fresh.categories[0].items[0].flavors[0].stores=[0];fresh.categories[0].items[0].flavors[0].stockStatus[0]='available';
 return {dataPath,candidate,original,fresh};
}
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const fullCandidate=(p,d,ready=true)=>{fs.writeFileSync(p,JSON.stringify(d));fs.writeFileSync(p+'.report.json',JSON.stringify({readyForReview:ready,assortment:{added:[]}}));};
test('one slot every 15 minutes; full only three times a day',()=>{
 const fullHours=[5,13,21],hits=[];
 for(let h=0;h<24;h++)for(const m of [5,20,35,50]){
  const cron=m===20?(fullHours.includes(h)?FULL_CRON:STOCK_CRONS[1]):STOCK_CRONS[0];
  if(selectMode('schedule',cron,'full')==='full')hits.push([h,m]);
 }
 assert.deepEqual(hits,[[5,20],[13,20],[21,20]]);
 assert.equal(selectMode('workflow_dispatch','','stock'),'stock');
 assert.throws(()=>selectMode('schedule','bad','stock'));
});
test('failed full restores original and publishes only stock fallback',t=>{
 const f=fixture(t),calls=[];
 const result=runSync({...f,event:'schedule',schedule:FULL_CRON,publish:true,log:()=>{},exec(script,args){
  calls.push(script);
  if(script==='fast-integrated-test.js'){fs.writeFileSync(f.dataPath,'broken candidate');throw Error('HTTP 500');}
  assert.deepEqual(read(f.dataPath),f.original);
  fs.writeFileSync(args[0],JSON.stringify(f.fresh));
 }});
 assert.deepEqual(calls,['fast-integrated-test.js','fast-stock-test.js']);
 assert.deepEqual(result,{mode:'stock',fallback:true});
 assert.deepEqual(read(f.dataPath),f.fresh);
});
test('invalid full output falls back; successful full does not',t=>{
 const f=fixture(t),calls=[];
 runSync({...f,event:'schedule',schedule:FULL_CRON,publish:true,log:()=>{},exec(script,args){calls.push(script);if(script==='fast-integrated-test.js')fs.writeFileSync(args[0],'{}');else fs.writeFileSync(args[0],JSON.stringify(f.fresh));}});
 assert.deepEqual(calls,['fast-integrated-test.js','fast-stock-test.js']);
 calls.length=0;
 const result=runSync({...f,event:'schedule',schedule:FULL_CRON,publish:true,log:()=>{},exec(script,args){calls.push(script);assert.equal(args[1],f.dataPath);fullCandidate(args[0],f.original);}});
 assert.deepEqual(calls,['fast-integrated-test.js']);assert.equal(result.fallback,false);
});
test('both fail: restore data and remove candidate',t=>{
 const f=fixture(t);
 assert.throws(()=>runSync({...f,event:'schedule',schedule:FULL_CRON,publish:true,log:()=>{},exec(script,args){if(script==='fast-integrated-test.js')fs.writeFileSync(f.dataPath,'bad');else fs.writeFileSync(args[0],'bad');throw Error('network');}}),/network/);
 assert.deepEqual(read(f.dataPath),f.original);assert.equal(fs.existsSync(f.candidate),false);
});
test('manual full failure does not silently switch mode',t=>{
 const f=fixture(t),calls=[];
 assert.throws(()=>runSync({...f,event:'workflow_dispatch',requested:'full',publish:true,log:()=>{},exec(script){calls.push(script);throw Error('HTTP 500');}}));
 assert.deepEqual(calls,['fast-integrated-test.js']);assert.deepEqual(read(f.dataPath),f.original);
});
test('manual stock preview does not edit data.json',t=>{
 const f=fixture(t);
 runSync({...f,event:'workflow_dispatch',requested:'stock',publish:false,log:()=>{},exec(script,args){fs.writeFileSync(args[0],JSON.stringify(f.fresh));}});
 assert.deepEqual(read(f.dataPath),f.original);assert.deepEqual(read(f.candidate),f.fresh);
});

test('valid-looking full candidate with failed report never publishes',t=>{
 const f=fixture(t),calls=[];
 const result=runSync({...f,event:'schedule',schedule:FULL_CRON,publish:true,log:()=>{},exec(script,args){
  calls.push(script);
  if(script==='fast-integrated-test.js')fullCandidate(args[0],f.original,false);
  else fs.writeFileSync(args[0],JSON.stringify(f.fresh));
 }});
 assert.deepEqual(calls,['fast-integrated-test.js','fast-stock-test.js']);
 assert.equal(result.fallback,true);assert.deepEqual(read(f.dataPath),f.fresh);
});
test('manual full preview uses separate input and never writes original',t=>{
 const f=fixture(t);
 runSync({...f,event:'workflow_dispatch',requested:'full',publish:false,log:()=>{},exec(script,args){
  assert.equal(script,'fast-integrated-test.js');assert.equal(args[1],f.dataPath);fullCandidate(args[0],f.fresh);
 }});
 assert.deepEqual(read(f.dataPath),f.original);assert.deepEqual(read(f.candidate),f.fresh);
});
test('full candidate cannot lose an old ID or change store order',t=>{
 const f=fixture(t);
 for(const variant of ['id','stores']){
  const bad=structuredClone(f.original);
  if(variant==='id')bad.categories[0].items[0].flavors[0].id='2';
  else bad.stores.reverse();
  assert.throws(()=>runSync({...f,event:'workflow_dispatch',requested:'full',publish:true,log:()=>{},exec(script,args){fullCandidate(args[0],bad);}}),/assortment count mismatch|store order changed/);
  assert.deepEqual(read(f.dataPath),f.original);
 }
});

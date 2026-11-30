'use strict';
// Read-only internal API diagnostics. No publication or database writes.
const fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {client}=require('./saby-client.cjs');
const {balances,differences,sweep}=require('./diagnose.cjs');
const NAME='Телеграмм Бот';
const norm=x=>String(x??'').normalize('NFC').trim().toLowerCase().replace(/\s+/gu,' ');
const id=x=>{const s=String(x??'');if(!/^\d+$/.test(s)||s==='0')throw Error('Invalid ID');return s;};
function responseShape(d){
 const describe=v=>v===null?{type:'null'}:Array.isArray(v)?{type:'array',length:v.length,firstKeys:Object.keys(v[0]??{})}:typeof v==='object'?{type:'object',length:Object.keys(v).length,keys:Object.keys(v).slice(0,8),firstKeys:Object.keys(Object.values(v)[0]??{})}:{type:typeof v};
 return {root:describe(d),priceLists:describe(d?.priceLists),outcome:describe(d?.outcome)};
}
function priceRows(d){
 const valid=x=>x&&typeof x==='object'&&'id' in x&&typeof x.name==='string';
 const fail=()=>{throw Error('Unrecognized price-list response; shape: '+JSON.stringify(responseShape(d)));};
 if(d&&Object.hasOwn(d,'priceLists')){
  const v=d.priceLists;
  if(Array.isArray(v))return v.every(valid)?v:fail();
  if(valid(v))return [v];
  if(v&&typeof v==='object'){
   const entries=Object.entries(v);
   if(!entries.length)return [];
   if(entries.every(([,x])=>valid(x)))return entries.map(([,x])=>x);
   if(entries.every(([k,x])=>/^\d+$/.test(k)&&x&&typeof x==='object'&&!Object.hasOwn(x,'id')&&typeof x.name==='string'))return entries.map(([k,x])=>({...x,id:k}));
  }
  // null is not documented as an empty collection; preserve uncertainty.
  return fail();
 }
 if(Array.isArray(d)&&d.every(valid))return d;
 if(valid(d))return [d];
 return fail();
}
function more(d){const raw=d?.outcome;const v=Array.isArray(raw)&&raw.length===1?raw[0]?.hasMore:raw?.hasMore;if(v===true||v===false)return v;if(v==null)return null;throw Error('Invalid hasMore');}
async function discover(api,stores,date,name=NAME,log=console.log){
 const checks=[];
 for(const store of stores){
  const found=new Set();let status='complete',error=null,shape=null,rowsSeen=0;
  try{for(let page=0;page<20;page++){
   const d=await api.get('nomenclature/price-list',{pointId:store.pointId,actualDate:date,searchString:name,page,pageSize:25});
   shape=responseShape(d);const rows=priceRows(d);rowsSeen+=rows.length;for(const r of rows)if(norm(r.name)===norm(name))found.add(id(r.id));
   const next=more(d);if(next===false||next===null&&rows.length<25)break;
   if(!rows.length||page===19)throw Error('Incomplete price-list pagination');
  }}catch(e){status='error';error=e.message;}
  const result={store:store.name,pointId:store.pointId,ids:[...found],status,rowsSeen,shape,...(error?{error}:{})};checks.push(result);log(JSON.stringify(result));
 }
 return checks;
}
async function inspectCatalog(api,cursor,pointId,priceListId,log=console.log){
 const before=api.count(),start=performance.now();
 const {found,pages}=await cursor(api,{pointId,priceListId},200);
 const products=new Map([...found].filter(([k])=>k.startsWith('P:')).map(([k,v])=>[id(k.slice(2)),v]));
 const result={pages,requests:api.count()-before,ms:Math.round(performance.now()-start),products:products.size,folders:found.size-products.size,priced:[...products.values()].filter(r=>r.cost!=null&&String(r.cost).trim()!==''&&Number.isFinite(Number(r.cost))&&Number(r.cost)>0).length};
 log('Catalog '+JSON.stringify(result));return {products,result};
}
async function inspectBalances(api,store,priceListId,ids){
 if(!ids.length)throw Error('Empty catalog; comparison skipped');
 const before=api.count(),start=performance.now();
 const response=await api.get('nomenclature/balances',{priceListIds:[priceListId],warehouses:[store.warehouseId],companies:[store.companyId]});
 const candidate=balances(response,ids);
 const bulk={requests:api.count()-before,ms:Math.round(performance.now()-start),returned:candidate.returned};
 const baseline=await sweep(api,store,ids,200);
 const diff=differences(baseline.values,candidate.values);
 return {bulk,baseline:baseline.summary,...diff,match:!diff.missing&&!diff.extra&&!diff.changed,note:'Omitted IDs compared as zero; sequential snapshots may differ due to actual movements.'};
}
function localDate(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
async function main(){
 const name=process.argv[2]||NAME,date=process.env.SABY_PRICE_DATE||localDate();
 const {WAREHOUSES}=require(path.resolve('engine/update-script.js'));
 const {cursor}=require(path.resolve('engine/fast-catalog-discovery.js'));
 const stores=[...WAREHOUSES].map(([name,s])=>({name,...s}));
 const api=client(process.env);const report={name,date,discovery:[],catalogs:[],balanceCheck:null,metrics:null};
 try{
  await api.login();console.log('Read-only price-list discovery: '+name+' / '+date);
  report.discovery=await discover(api,stores,date,name);
  // One representative point per distinct price-list identifier; only unambiguous exact matches.
  const seen=new Set();for(const check of report.discovery){if(check.status!=='complete'||check.ids.length!==1||seen.has(check.ids[0]))continue;const priceListId=check.ids[0];seen.add(priceListId);try{const {result,products}=await inspectCatalog(api,cursor,check.pointId,priceListId);report.catalogs.push({store:check.store,pointId:check.pointId,priceListId,...result});
 if(report.balanceCheck===null){try{report.balanceCheck={store:check.store,priceListId,...await inspectBalances(api,stores.find(s=>s.pointId===check.pointId),priceListId,[...products.keys()])};}catch(e){report.balanceCheck={store:check.store,priceListId,error:e.message,status:e.status??null};}console.log('Balance comparison '+JSON.stringify(report.balanceCheck));}}catch(e){report.catalogs.push({store:check.store,pointId:check.pointId,priceListId,error:e.message,status:e.status??null});}}
 }catch(e){report.error=e.message;process.exitCode=1;}
 finally{report.metrics=api.metrics();fs.mkdirSync('var',{recursive:true});const out=path.join('var','diagnose-pricelist.json');fs.writeFileSync(out,JSON.stringify(report,null,2));console.log('Report: '+out);console.log('No catalog data modified.');}
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={priceRows,responseShape,discover,inspectCatalog,inspectBalances};

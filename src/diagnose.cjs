'use strict';
// Read-only diagnostics; do not modify local catalog, Saby or GitHub.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {performance}=require('node:perf_hooks'),{openWithLease}=require('./db-lease.cjs');
const {WAREHOUSES,STORE_ORDER,withoutRetiredWarehouse}=require('./warehouses.cjs');
const {load}=require('./db.cjs'),{flatten}=require('./model.cjs'),{client}=require('./saby-client.cjs');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function numeric(v){if(typeof v!=='number'&&(typeof v!=='string'||!v.trim()))throw Error('Missing/invalid numeric balance');const x=Number(v);if(!Number.isFinite(x))throw Error('Nonfinite balance');return x;}
function balances(response,ids){
 if(response?.outcome?.hasMore!==undefined&&response.outcome.hasMore!==false)throw Error('Incomplete balance response');
 const result=Array.isArray(response)?response:response?.[['balances','nomenclatures','items','data','result'].find(k=>response?.[k]!=null)];
 const rows=Array.isArray(result)?result:result&&typeof result==='object'?('nomenclature' in result?[result]:Object.values(result)):null;
 if(!rows)throw Error('Missing balance rows');const wanted=new Set(ids),seen=new Map();
 for(const row of rows){const id=String(row?.nomenclature??'');if(!wanted.has(id)||seen.has(id))throw Error('Unexpected or duplicate balance ID');seen.set(id,numeric(row.balance));}
 // Matches current validated upstream convention: omitted requested ID represents zero.
 return {values:new Map(ids.map(id=>[id,seen.get(id)??0])),returned:seen.size};
}
function differences(a,b){let missing=0,extra=0,changed=0;const sample=[];for(const [id,v] of a){if(!b.has(id))missing++;else if(!Object.is(v,b.get(id))&&v!==b.get(id)){changed++;if(sample.length<10)sample.push({id,base:v,candidate:b.get(id)});}}for(const id of b.keys())if(!a.has(id))extra++;return {missing,extra,changed,sample};}
async function sweep(api,store,ids,size){const start=performance.now(),before=api.count();const values=new Map();let returned=0;for(let i=0;i<ids.length;i+=size){const batch=ids.slice(i,i+size);const response=await api.get('nomenclature/balances',{nomenclatures:batch,warehouses:[store.warehouseId],companies:[store.companyId]});const b=balances(response,batch);returned+=b.returned;for(const [id,v] of b.values)values.set(id,v);}return {values,summary:{size,requests:api.count()-before,ms:Math.round(performance.now()-start),returned,nonzero:[...values.values()].filter(x=>x!==0).length}};}
async function stockDiagnostic(api,store,ids,sizes=[300,500],log=console.log){assert.ok(ids.length&&new Set(ids).size===ids.length);const baseline=await sweep(api,store,ids,200);log('Baseline '+JSON.stringify(baseline.summary));const tests=[];for(const size of sizes){try{const result=await sweep(api,store,ids,size);const diff=differences(baseline.values,result.values);const test={...result.summary,...diff,match:!diff.missing&&!diff.extra&&!diff.changed};tests.push(test);log('Candidate '+JSON.stringify(test));}catch(e){const test={size,error:e.message,status:e.status??null};tests.push(test);log('Candidate failed '+JSON.stringify(test));if(![400,414,422].includes(e.status))break;}}return {baseline:baseline.summary,tests,metrics:api.metrics()};}
function catalogValues(found){return new Map([...found].map(([key,row])=>[key,JSON.stringify([row.cost??null,row.name??null,row.hierarchicalParent??null,row.externalId??null])]));}
function productRows(found){return new Map([...found].filter(([key])=>key.startsWith('P:')).map(([key,row])=>[key.slice(2),row]));}
async function catalogDiagnostic(api,cursor,known,sizes=[500,1000],log=console.log){
 const read=async size=>{const before=api.count(),t=performance.now();const {found,pages}=await cursor(api,{},size);const p=productRows(found);const coverage=known.filter(id=>p.has(id)).length;return {found,p,summary:{size,pages,requests:api.count()-before,ms:Math.round(performance.now()-t),products:p.size,folders:found.size-p.size,knownFound:coverage,knownMissing:known.length-coverage,knownPriced:known.filter(id=>Number(p.get(id)?.cost)>0).length}};};
 const base=await read(200);log('Baseline '+JSON.stringify(base.summary));const candidates=[];for(const size of sizes){try{const r=await read(size);const diff=differences(catalogValues(base.found),catalogValues(r.found));const result={...r.summary,...diff,match:!diff.missing&&!diff.extra&&!diff.changed};candidates.push(result);log('Candidate '+JSON.stringify(result));}catch(e){const result={size,error:e.message,status:e.status??null};candidates.push(result);log('Candidate failed '+JSON.stringify(result));if(![400,414,422].includes(e.status))break;}}
 // Limit direct UUID checks: known cursor rows with UUID and a saved local UUID if present.
 const missing=known.filter(id=>!(Number(base.p.get(id)?.cost)>0))
 return {baseline:base.summary,candidates,missingPriceCount:missing.length,metrics:api.metrics(),note:'UUID lookup is tested separately; missing cursor IDs without saved UUID cannot be looked up directly.'};
}
// Verify every store separately; no publication and no change to the working batch size.
async function stockNetworkDiagnostic(api,stores,ids,log=console.log){
 const results=[];
 for(const store of stores){
  log('Read-only test of '+store.name);
  try{const r=await stockDiagnostic(api,store,ids,[500],log);results.push({store:store.name,baseline:r.baseline,candidate:r.tests[0]});if(r.tests[0]?.status===429)break;}
  catch(e){results.push({store:store.name,error:e.message,status:e.status??null});if(e.status===429||e.status===401||e.status===403)break;}
 }
 return {stores:results,allMatch:results.length===stores.length&&results.every(r=>r.candidate?.match===true),metrics:api.metrics()};
}
function extractRows(d){const v=d?.nomenclatures;if(Array.isArray(v))return v;if(v&&typeof v==='object')return 'id' in v||'hierarchicalId' in v?[v]:Object.values(v);throw Error('Missing nomenclatures');}
async function uuidDiagnostic(api,products,groups,log=console.log){
 const byId=new Map(products.map(p=>[p.id,p])),selected=new Map(),discovery=[];const targetIds=['14396','12542','12523'];
 const byGroup=new Map(groups.map(g=>[`${g.category_ord}:${g.ord}`,g.payload]));
 const price=v=>v!=null&&Number.isFinite(Number(v))&&Number(v)>0?Number(v):null;
 function add(p,row,source){const ext=row?.externalId??p?.payload?.externalId;if(!p||!uuid.test(ext||'')||selected.has(p.id))return;selected.set(p.id,{id:p.id,externalId:ext,expected:price(row?.cost),source});}
 for(const id of targetIds){const p=byId.get(id);if(p)add(p,null,'saved UUID');}
 // The first successful folder/root page is sufficient to obtain control UUIDs.
 // Do not require a complete cursor traversal just to test the direct endpoint.
 const folders=new Set();for(const id of targetIds){const p=byId.get(id);const f=p&&byGroup.get(`${p.category_ord}:${p.group_ord}`)?.folderId;if(f!=null)folders.add(String(f));}
 const plans=[...folders].map(folder=>({folder,withBalance:false,page:0,pageSize:100}));
 plans.push({withBalance:false,order:'after',pageSize:200});
 for(const q of plans){try{const rows=extractRows(await api.get('v2/nomenclature/list',q));discovery.push({folder:q.folder??null,rows:rows.length});for(const row of rows){const id=String(row.id??'');if(!row.isParent&&targetIds.includes(id))add(byId.get(id),row,'target folder');}for(const row of rows){if(selected.size>=8)break;const id=String(row.id??'');if(!row.isParent&&price(row.cost)!==null)add(byId.get(id),row,'control page');}}catch(e){discovery.push({folder:q.folder??null,error:e.message,status:e.status??null});if(e.status===429||e.status===401||e.status===403)break;}}
 for(const p of products){if(selected.size>=10)break;add(p,null,'saved UUID');}
 const results=[];for(const x of selected.values()){try{const r=await api.get('nomenclature/'+x.externalId,{});if(String(r?.id)!==x.id)throw Error('UUID response ID mismatch');const cost=price(r.cost);results.push({id:x.id,cost,expected:x.expected,source:x.source,match:x.expected===null?null:cost===x.expected});}catch(e){results.push({id:x.id,source:x.source,error:e.message,status:e.status??null});if(e.status===429||e.status===401||e.status===403)break;}}
 const report={discovery,results,missingTargetUUIDs:targetIds.filter(id=>!selected.has(id)),metrics:api.metrics()};log('UUID controls '+JSON.stringify(report));return report;
}
async function main(){const mode=process.argv[2];if(!['stock','stock-all','catalog','uuid'].includes(mode))throw Error('Expected stock, stock-all, catalog or uuid');const file=path.resolve(process.env.SQLITE_PATH||'var/catalog.sqlite');const db=openWithLease(file,{readOnly:true});let d;try{d=load(db).data;}finally{db.close();}const {products,groups}=flatten(d),ids=products.map(x=>x.id),engine=path.resolve('engine');const api=client(process.env);await api.login();let result;if(mode==='stock'||mode==='stock-all'){const i=Number(process.argv[3]??0);if(!Number.isInteger(i)||i<0||i>=STORE_ORDER.length)throw Error('Invalid store index');const name=STORE_ORDER[i];assert.deepEqual(withoutRetiredWarehouse(d).stores,STORE_ORDER);if(mode==='stock-all'){result=await stockNetworkDiagnostic(api,STORE_ORDER.map(name=>({name,...WAREHOUSES.get(name)})),ids);}else{console.log('Read-only test of '+name);result=await stockDiagnostic(api,WAREHOUSES.get(name),ids);result.store=name;}}else{const {cursor}=require(path.join(engine,'fast-catalog-discovery.js'));result=mode==='catalog'?await catalogDiagnostic(api,cursor,ids):await uuidDiagnostic(api,products,groups);}fs.mkdirSync('var',{recursive:true});const out=path.join('var','diagnose-'+mode+'.json');fs.writeFileSync(out,JSON.stringify(result,null,2));console.log('Report: '+out);console.log('No catalog data modified.');}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={balances,differences,sweep,stockDiagnostic,catalogDiagnostic,uuidDiagnostic,stockNetworkDiagnostic};

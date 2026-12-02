'use strict';
const {classify,trace,price}=require('./fast-catalog-discovery');
const {uuid}=require('./price-recovery');
const norm=x=>String(x??'').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const contains=(text,part)=>(' '+norm(text)+' ').includes(' '+norm(part)+' ');
const excluded=new Set(['13756','3805','14326','14306']);
function stageNew(prev,folders,roots,products){
 const next=structuredClone(prev),audit=classify(prev,folders,roots,products),added=[],deferred=[];
 const known=new Map(),locations=new Map();
 for(const c of next.categories)for(const g of c.items){
  if(g.folderId!=null){
   const k=String(g.folderId);if(!locations.has(k))locations.set(k,new Set());locations.get(k).add(g);
  }
  for(const f of g.flavors){
   const k=String(f.id);if(known.has(k))throw Error('Duplicate existing ID '+k);known.set(k,{c,g});
   const parent=products.get(k)?.hierarchicalParent;
   if(parent!=null){const p=String(parent);if(!locations.has(p))locations.set(p,new Set());locations.get(p).add(g);}
  }
 }
 const candidates=new Map(audit.additions.map(a=>[a.id,a]));
 for(const [k,row] of products){
  if(known.has(k)||excluded.has(k))continue;
  const parent=String(row.hierarchicalParent??''),p=trace(parent,folders,roots);
  if(p.status!=='allowed'||/бустер/i.test(String(row.name)))continue;
  const a=candidates.get(k);if(!a){deferred.push({id:k,reason:'no_mapping'});continue;}
  const c=next.categories.find(x=>x.name===a.category),cost=price(row.cost),name=String(row.name??'').trim();
  const fail=reason=>deferred.push({id:k,reason});
  if(!/^[1-9]\d*$/.test(k)){fail('invalid_product_id');continue;}
  if(!c||!name||cost===null){fail('missing_name_category_or_price');continue;}
  const linked=[...(locations.get(parent)||[])];
  let g;
  if(a.existingGroup){
   const matches=c.items.filter(x=>x.name===a.group);
   if(matches.length!==1){fail('ambiguous_group');continue;}
   g=matches[0];
   if(linked.length!==1||linked[0]!==g){fail('ambiguous_folder');continue;}
   if(c.name==='Системы и устройства'){
    const [brand,series]=g.name.split(' — ');
    if(!series||!brand.split(' / ').some(b=>contains(name,b))||!contains(name,series)){fail('ambiguous_device_model');continue;}
   }
  }else{
   if(linked.length>1||norm(c.name)!==norm(p.department)||p.names.length<2){fail('ambiguous_new_group');continue;}
   const sourceFolder=String(folders.get(parent)?.name??'').trim();
   if(!sourceFolder){fail('empty_folder');continue;}
   let groupName=sourceFolder;
   if(c.name==='Системы и устройства'){
    const brands=[...new Set(c.items.map(g=>g.name.split(' — ')[0]).flatMap(b=>b.split(' / ')))].filter(b=>norm(sourceFolder).startsWith(norm(b)+' '));
    if(brands.length!==1||!contains(name,sourceFolder)){fail('ambiguous_new_device');continue;}
    const brand=brands[0],model=sourceFolder.slice(brand.length).trim();
    if(!model){fail('ambiguous_new_device');continue;}
    // Existing series with overlapping names may need manual grouping.
    if(c.items.some(g=>{if(added.some(x=>x.folder===parent&&x.group===g.name))return false;const [b,m]=g.name.split(' — ');return m&&b.split(' / ').includes(brand)&&(contains(model,m)||contains(m,model));})){fail('overlapping_device_series');continue;}
    groupName=brand+' — '+model;
   }
   const matches=c.items.filter(x=>norm(x.name)===norm(groupName));
   if(matches.length){
    if(matches.length!==1||linked.length!==1||linked[0]!==matches[0]||!added.some(x=>x.folder===parent&&x.group===matches[0].name)){fail('group_name_collision');continue;}
    g=matches[0];
   }else{
    if(linked.length){fail('ambiguous_new_group');continue;}
    g={folderId:parent,name:groupName,meta:'',color:c.items[0]?.color||'#9fd8ff',flavors:[]};
   }
   // Create only once a candidate has passed all checks below.
  }
  const peers=g.flavors;
  const groupPrefix=norm(g.name);
  const keyName=s=>{const n=norm(s);return n.startsWith(groupPrefix+' ')?n.slice(groupPrefix.length+1):n;};
  if(peers.some(f=>[f.name,f.sourceName].some(s=>s&&keyName(s)===keyName(name)))){fail('possible_duplicate_name');continue;}
  if(!c.items.includes(g)){c.items.push(g);locations.set(parent,new Set([g]));}
  g.flavors.push({id:k,name,sourceName:name,price:cost,priceStatus:'confirmed',stores:[],stockStatus:Array(prev.stores.length).fill('missing')});
  known.set(k,{c,g});
  const prices=g.flavors.map(f=>price(f.price)).filter(p=>p!==null);
  g.price=Math.min(...prices);g.minKnownPrice=g.price;g.maxKnownPrice=Math.max(...prices);
  added.push({id:k,category:c.name,group:g.name,price:cost,folder:parent});
 }
 return {next,added,deferred,audit};
}
async function verifyAndStage(prev,folders,roots,products,readFolder,recoverFolders){
 const initial=stageNew(prev,folders,roots,products);

 const known=new Set(prev.categories.flatMap(c=>c.items.flatMap(g=>g.flavors.map(f=>String(f.id)))));
 const verified=new Map(),checks=new Map(),deferred=[...initial.deferred];
 const pending=[];
 function confirm(a,rows){
  const matches=rows.filter(r=>!r.isParent&&String(r.id)===a.id);
  if(matches.length!==1)return false;
  const x=matches[0],source=products.get(a.id);
  const sourceUuid=uuid(source.externalId),folderUuid=uuid(x.externalId);
  if((source.externalId!=null && !sourceUuid) || (x.externalId!=null && !folderUuid)
    || (sourceUuid && folderUuid && sourceUuid!==folderUuid))return false;
  if(String(x.hierarchicalParent??'')!==a.folder || String(x.name??'').trim()!==String(source.name??'').trim()
    || price(x.cost)!==a.price)return false;
  verified.set(a.id,x);
  return true;
 }
 for(const a of initial.added){
  if(!checks.has(a.folder))checks.set(a.folder,await readFolder(a.folder));
  if(!confirm(a,checks.get(a.folder)))pending.push(a);
 }
 const retried=recoverFolders ? await recoverFolders(pending) : new Map();
 const recoveredNew=[];
 for(const a of pending){
  if(retried.has(a.folder) && confirm(a,retried.get(a.folder)))recoveredNew.push(a.id);
  else deferred.push({id:a.id,reason:'independent_folder_confirmation_failed'});
 }
 if(!initial.added.length)return {...initial,recoveredNew};
 // Rebuild using only existing IDs and independently confirmed new IDs.
 const accepted=new Map([...products].filter(([k])=>known.has(k)));
 for(const [k,x] of verified)accepted.set(k,x);
 const result=stageNew(prev,folders,roots,accepted);
 for(const a of result.added)if(!verified.has(a.id))throw Error('New ID was not independently verified');
 return {next:result.next,added:result.added,deferred:[...deferred,...result.deferred],audit:initial.audit,recoveredNew:recoveredNew.filter(id=>result.added.some(a=>a.id===id))};
}
module.exports={stageNew,verifyAndStage};

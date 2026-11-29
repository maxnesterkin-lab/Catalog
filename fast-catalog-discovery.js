'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {client,paged,STORE_ORDER,WAREHOUSES}=require('./update-script');
const price=v=>typeof v==='number'||typeof v==='string'&&v.trim() ? (Number.isFinite(Number(v))&&Number(v)>0?Number(v):null):null;
const id=v=>{if(v==null||!String(v).trim())throw Error('Missing identifier');return String(v);};
function rows(d){
 const x=d?.nomenclatures;
 if(Array.isArray(x))return x;
 if(x&&typeof x==='object')return 'id' in x||'hierarchicalId' in x?[x]:Object.values(x);
 throw Error('Missing nomenclatures');
}
async function cursor(api,params,size,limit=450){
 const found=new Map(),positions=new Set();
 let position;
 for(let page=0;page<limit;page++){
  const d=await api.get('v2/nomenclature/list',{...params,withBalance:false,pageSize:size,order:'after',...(position==null?{}:{position})});
  const part=rows(d);
  for(const x of part){
   const k=x.isParent?'F:'+id(x.hierarchicalId??x.id):'P:'+id(x.id);
   if(found.has(k))throw Error('Duplicate cursor row on page '+page);
   found.set(k,x);
  }
  if(d?.outcome?.hasMore===false)return {found,pages:page+1};
  if(d?.outcome?.hasMore!==true||!part.length)throw Error('Incomplete cursor pagination');
  const next=id(part.at(-1).hierarchicalId);
  if(!/^\d+$/.test(next)||positions.has(next))throw Error('Invalid/repeated cursor position');
  positions.add(next);position=next;
 }
 throw Error('Cursor page limit exceeded');
}
async function selftest(){
 const p=(n)=>({id:n,hierarchicalId:n,isParent:false,cost:10});
 let calls=0;
 const mock={get:async(_,q)=>{calls++;if(calls===1){assert.equal(q.position,undefined);return {nomenclatures:[p(1),p(2)],outcome:{hasMore:true}};}assert.equal(q.position,'2');return {nomenclatures:[p(3)],outcome:{hasMore:false}};}};
 assert.equal((await cursor(mock,{},200)).found.size,3);
 await assert.rejects(()=>cursor({get:async()=>({nomenclatures:[p(1)],outcome:{hasMore:true}})}, {},200),/Duplicate/);
 await assert.rejects(()=>cursor({get:async()=>({nomenclatures:[],outcome:{hasMore:true}})}, {},200),/Incomplete/);
 await assert.rejects(()=>cursor({get:async()=>({nomenclatures:[{id:1}],outcome:{hasMore:true}})}, {},200),/Missing identifier/);
 assert.equal(price('0'),null);assert.equal(price('2800'),2800);
 console.log('Cursor unit checks passed');
}
const {excludedFolder,planAssortment}=require('./catalog-assortment');
const norm=s=>String(s??'').toLowerCase().replace(/ё/g,'е').trim();
const isBooster=s=>/бустер/i.test(norm(s));
function folderId(row){return id(row.hierarchicalId??row.id);}
function trace(folder,folders,roots){
 const names=[],seen=new Set();let k=String(folder);
 while(!seen.has(k)&&folders.has(k)){
  seen.add(k);
  const x=folders.get(k);names.unshift(String(x.name??'').trim());
  if(!names[0])return {status:'unresolved',names};
  if(roots.has(k)){
   return {status:names.some((n,i)=>excludedFolder(n,i===0)||isBooster(n))?'excluded':'allowed',names,department:names[0]};
  }
  if(x.hierarchicalParent==null)break;
  k=String(x.hierarchicalParent);
 }
 return {status:'unresolved',names};
}
function classify(prev,folders,roots,products){
 const known=new Set(prev.categories.flatMap(c=>c.items.flatMap(g=>g.flavors.map(f=>String(f.id)))));
 const groups=new Map(),unresolved=[],excluded=[];
 for(const x of products.values()){
  const k=id(x.id),parent=x.hierarchicalParent==null?null:String(x.hierarchicalParent);
  const path=parent==null?{status:'unresolved',names:[]}:trace(parent,folders,roots);
  if(path.status!=='allowed'||isBooster(x.name)){
   if(!known.has(k))(path.status==='excluded'||isBooster(x.name)?excluded:unresolved).push({id:k,folder:parent,path:path.names});
   continue;
  }
  if(!groups.has(parent))groups.set(parent,{hid:parent,name:String(folders.get(parent).name),department:path.department,leaves:[]});
  groups.get(parent).leaves.push({id:k,name:String(x.name??''),cost:price(x.cost),pointCosts:[],stock:[]});
 }
 const categories=structuredClone(prev.categories);
 const additions=planAssortment(categories,[...groups.values()]).map(a=>({
  id:a.leaf.id,source:a.leaf.name,folder:a.folder.hid,category:a.category.name,group:a.group?.name??a.groupName,
  existingGroup:Boolean(a.group),confirmedPrice:a.leaf.cost,
  review:!a.leaf.cost?'missing_price':!a.group?'new_or_ambiguous_group':'mapping_review'
 }));
 const additionIds=new Set(additions.map(a=>a.id));
 const allowedUnknown=[...groups.values()].flatMap(g=>g.leaves.filter(l=>!known.has(l.id)).map(l=>l.id));
 return {known:known.size,unknown:[...products.keys()].filter(k=>!known.has(k)).length,additions,excluded,unresolved,
  allowedButNotMapped:[...products.keys()].filter(k=>!known.has(k)&&!additionIds.has(k)&&!excluded.some(x=>x.id===k)&&!unresolved.some(x=>x.id===k)),
  mappedCount:additions.length,eligibleExistingGroup:additions.filter(a=>a.existingGroup&&a.confirmedPrice!==null).length};
}
async function tests(){
 await selftest();
 const root={id:1,hierarchicalId:1,name:'Раздел'},sub={id:2,hierarchicalId:2,hierarchicalParent:1,name:'Группа'},bad={id:3,hierarchicalId:3,hierarchicalParent:1,name:'Вывод из ассортимента'},cycle={id:4,hierarchicalId:4,hierarchicalParent:4,name:'Цикл'};
 const folders=new Map([root,sub,bad,cycle].map(x=>[String(x.id),x])),roots=new Set(['1']);
 assert.equal(trace('2',folders,roots).status,'allowed');assert.equal(trace('3',folders,roots).status,'excluded');assert.equal(trace('4',folders,roots).status,'unresolved');assert.equal(trace('9',folders,roots).status,'unresolved');
 const prev={categories:[{name:'Раздел',items:[{name:'Группа',folderId:'2',flavors:[{id:'10'}]}]}]};
 const products=new Map([['10',{id:10,hierarchicalParent:2,name:'Старый',cost:10}],['11',{id:11,hierarchicalParent:2,name:'Новый',cost:20}],['12',{id:12,hierarchicalParent:3,name:'Исключённый',cost:20}],['13',{id:13,hierarchicalParent:4,name:'Неясный',cost:20}],['14',{id:14,hierarchicalParent:2,name:'Бустер',cost:20}]]);
 const result=classify(prev,folders,roots,products);
 assert.deepEqual(result.additions.map(x=>x.id),['11']);assert.equal(result.excluded.length,2);assert.equal(result.unresolved.length,1);assert.equal(prev.categories[0].items[0].flavors.length,1);
 console.log('Assortment mapping self-tests passed');
}

module.exports={cursor,tests,classify,trace,price,id,folderId};

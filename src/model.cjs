'use strict';
const assert=require('node:assert/strict');
function flatten(d){
  assert.ok(d && Array.isArray(d.stores)&&d.stores.length&&Array.isArray(d.categories),'Invalid catalog');
  const {stores,categories,...meta}=d, result={meta,stores:stores.map((payload,ord)=>({ord,payload})),categories:[],groups:[],products:[],stocks:[]};
  const ids=new Set(), storeNames=new Set();
  for(const s of stores){const n=typeof s==='string'?s:s?.name;assert.ok(typeof n==='string'&&n.trim()&&!storeNames.has(n),'Invalid/duplicate store');storeNames.add(n);}
  for(const [ci,c] of categories.entries()){
    const {items,...payload}=c;assert.ok(Array.isArray(items));result.categories.push({ord:ci,payload});
    for(const [gi,g] of items.entries()){
      const {flavors,...payload}=g;assert.ok(Array.isArray(flavors));result.groups.push({category_ord:ci,ord:gi,payload});
      for(const [ord,f] of flavors.entries()){
        const {stores:available,stockStatus,negativeBalances,...payload}=f;const id=String(f.id??'').trim();assert.ok(id&&!ids.has(id),'Missing/duplicate ID: '+id);ids.add(id);
        assert.ok(Array.isArray(stockStatus)&&stockStatus.length===stores.length,'Incomplete stock: '+id);
        assert.deepEqual(available,stockStatus.flatMap((s,i)=>s==='available'?[i]:[]),'Inconsistent availability: '+id);
        if(f.stockQuantities!==undefined){
          assert.ok(Array.isArray(f.stockQuantities)&&f.stockQuantities.length===stores.length);
          stockStatus.forEach((s,i)=>{
            const q=f.stockQuantities[i];
            assert.ok(Number.isFinite(q)&&q>=0&&((q>0)===(s==='available')),'Invalid quantity: '+id);
          });
        }
        const neg=negativeBalances??{};assert.ok(neg&&typeof neg==='object'&&!Array.isArray(neg));
        for(const [i,s] of stockStatus.entries()){
          assert.ok(['available','zero','negative'].includes(s),'Unknown balance: '+id);
          const negative=s==='negative'?neg[i]:null;
          assert.ok(s==='negative'?typeof negative==='number'&&Number.isFinite(negative)&&negative<0:!Object.hasOwn(neg,i),'Invalid negative balance: '+id);
          result.stocks.push({product_id:id,store_ord:i,status:s,negative});
        }
        assert.ok(Object.keys(neg).every(k=>String(Number(k))===k&&stockStatus[Number(k)]==='negative'),'Unexpected negative balance key');
        result.products.push({id,category_ord:ci,group_ord:gi,ord,payload});
      }
    }
  }
  assert.ok(ids.size,'Empty catalog');return result;
}
function inflate(r){
  const categories=[], groups=new Map(),products=new Map();
  for(const c of r.categories)categories[c.ord]={...c.payload,items:[]};
  for(const g of r.groups){const obj={...g.payload,flavors:[]};categories[g.category_ord].items[g.ord]=obj;groups.set(`${g.category_ord}:${g.ord}`,obj);}
  for(const p of r.products){const obj={...p.payload,stores:[],stockStatus:[]};groups.get(`${p.category_ord}:${p.group_ord}`).flavors[p.ord]=obj;products.set(p.id,obj);}
  for(const s of r.stocks){const p=products.get(s.product_id);p.stockStatus[s.store_ord]=s.status;if(s.status==='available')p.stores.push(s.store_ord);if(s.status==='negative')(p.negativeBalances??={})[s.store_ord]=Number(s.negative);}
  for(const p of products.values())p.stores.sort((a,b)=>a-b);
  return {...r.meta,stores:r.stores.map(s=>s.payload),categories};
}
function stockOnly(old,next){
  const a=flatten(old),b=flatten(next);
  const withoutQuantities=product=>{
    const {stockQuantities,...payload}=product.payload;
    return {...product,payload};
  };
  assert.deepEqual(a.products.map(withoutQuantities),b.products.map(withoutQuantities),'Stock sync modified products');
  for(const k of ['stores','categories','groups'])assert.deepEqual(a[k],b[k],'Stock sync modified '+k);
  const {stockUpdated:at,...prior}=a.meta,{stockUpdated:bt,...fresh}=b.meta;assert.deepEqual(prior,fresh,'Stock sync modified metadata');assert.ok(typeof bt==='string'&&Number.isFinite(Date.parse(bt)),'Missing stock timestamp');return b;
}
module.exports={flatten,inflate,stockOnly};

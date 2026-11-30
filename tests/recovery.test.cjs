'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lookup,recoverPrices}=require('../engine/price-recovery');
const externalId='aaaaaaaa-bbbb-cccc-dddd-000000000001', item={id:42,name:'Example'};
const apiFor=(...answers)=>({get:async()=>{assert.ok(answers.length,'unexpected API call');return answers.shift();}});
test('search accepts only the exact SKU and uses its cost without a card request',async()=>{
  const reply={nomenclatures:[{id:41,cost:100},{id:42,externalId,cost:35}]};
  assert.deepEqual(await lookup(apiFor(reply),item),{status:'search',externalId,cost:35});
  assert.equal((await lookup(apiFor({nomenclatures:[{id:41,externalId,cost:100}]}),item)).status,'no_uuid');
});
test('new UUID can recover a missing price, card identity mismatch cannot change price',async()=>{
  const search={nomenclatures:[{id:42,externalId}]};
  assert.equal((await lookup(apiFor(search,{id:42,externalId,cost:25}),item)).cost,25);
  const saved={...item,externalId};
  for(const wrong of [{id:43,externalId,cost:25},{id:42,externalId:'bad',cost:25}]){
    assert.equal((await lookup(apiFor(wrong),saved)).status,'identity_mismatch');
  }
});
test('pilot compares independent live prices for the same SKU',async()=>{
  const r=await lookup(apiFor({nomenclatures:[{id:42,externalId,cost:20}]},{id:42,externalId,cost:21}),item,{probe:true});
  assert.equal(r.searchPrice,20);assert.equal(r.cost,21);
});
test('bounded discovery progresses to untouched items on the next run; fresh UUIDs wait',async()=>{
  const now=Date.now(),items=Array.from({length:10},(_,id)=>({id,name:'test'}));
  items.push({...item,externalId,priceStatus:'confirmed'});
  const snapshot={updated:new Date(now).toISOString(),categories:[{items:[{flavors:items}]}]};
  const api={get:async()=>({nomenclatures:[]})};
  assert.equal((await recoverPrices(api,snapshot,new Map(),now)).results.length,8);
  assert.deepEqual((await recoverPrices(api,snapshot,new Map(),now+1000)).results.map(x=>x.id),['8','9']);
  assert.equal((await recoverPrices(api,snapshot,new Map(),now+2000)).due,0);
});

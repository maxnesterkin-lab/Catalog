'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {applyPrices}=require('../engine/fast-integrated-test');
test('retained price keeps its original date across syncs; a fresh observation clears the retained status',()=>{
  const snapshot={updated:'2026-11-27T00:00:00Z',categories:[{items:[{flavors:[{id:'20',price:100,priceStatus:'confirmed'}]}]}]};
  const first=applyPrices(snapshot,new Map());
  first.next.updated='2026-11-30T00:00:00Z';
  const second=applyPrices(first.next,new Map());
  assert.deepEqual(second.retained,[{id:'20',price:100,lastConfirmedAt:snapshot.updated}]);
  const fresh=applyPrices(second.next,new Map([['20',{cost:90}]]));
  const item=fresh.next.categories[0].items[0].flavors[0];
  assert.equal(item.price,90);
  assert.equal(item.priceStatus,'confirmed');
  assert.equal(item.priceConfirmedAt,undefined);
});

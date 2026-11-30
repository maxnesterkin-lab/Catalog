'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('./preview/catalog-labels');
test('flavors, reverse translation, suffixes, exceptions',()=>{
 for(const [raw,g,want] of [
 ['Cappuccino (Капучино) (М+)','YOVO ULTRA','Капучино'],
 ['Cherry (Вишня) (M+)','YOVO','Вишня'],
 ['Baba Banana (Груша с бананом)','MONSTERVAPOR','Груша с бананом'],
 ['Амурное Зелье (Фреш с фейхоа, лаймом и мятой)','MEW','Фреш с фейхоа, лаймом и мятой'],
 ['Ананас Малина (Pineapple Raspberry)','CATSWILL','Ананас Малина'],
 ['Blackberry Ice','ELFBAR','Ежевика со льдом'],
 ['Апельсиновый холс · HALLS','MOLECULA','Апельсиновый холс'],
 ['Апельсиновый холс · HOLLS','MOLECULA','Апельсиновый холс'],
 ['Клубника · x LEGO','MOLECULA','Клубника'],
 ['Кислая Фанта Черника · Salt','CATSWILL','Кислая Фанта Черника'],
 ['Классический табак · Hard','CAMEL 30ML','Классический табак · Hard'],
 ['Celestial','DOCTOR GRIMES 27ML','Celestial'],
 ['Anarchist','ХУЛИГАН 30ML','Anarchist'],
 ['Prince Nebulon (Watermelon Raspberry)','RICK AND MORTY','Арбуз и малина'],
 ['ДЫМНЫЙ ПОТЕР (ПОДАРОЧНЫЙ БОКС) 5x10ML','Жидкости','ДЫМНЫЙ ПОТЕР (ПОДАРОЧНЫЙ БОКС) 5x10ML']
 ])assert.equal(L.display(raw,g),want);
});
test('hide promo, keep IDs and source names, recalculate visible prices',()=>{
 const a=[{name:'Жидкости',items:[{name:'MONSTERVAPOR',flavors:[{id:'11045',name:'Промо',price:450},{id:'a',name:'Baba Banana (Груша с бананом)',price:615,stores:[1]}]}]}];
 L.apply(a);const g=a[0].items[0];assert.equal(g.flavors.length,1);assert.equal(g.price,615);assert.equal(g.flavors[0].id,'a');assert.equal(g.flavors[0].name,'Baba Banana (Груша с бананом)');assert.equal(g.flavors[0].displayName,'Груша с бананом');assert.deepEqual(g.flavors[0].stores,[1]);
 assert.ok(L.hidden({id:'11156',name:'(Образец 2025)'}));
 assert.ok(L.hidden({id:'new',name:'Промо MONSTERVAPOR'}));
});
test('swap two categories without disturbing other order',()=>{
 const a=['Батарейки','Глицерин','Кальяны и аксессуары для них'].map((name,i)=>[i,{name,items:[1]}]);
 assert.deepEqual(L.order(a).map(x=>x[1].name),['Кальяны и аксессуары для них','Глицерин','Батарейки']);
});

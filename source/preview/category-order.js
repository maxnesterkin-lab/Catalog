(function(){
'use strict';
function order(entries){
 const a=entries.slice().sort(([,x],[,y])=>y.items.length-x.items.length||x.name.localeCompare(y.name,'ru'));
 const b=a.findIndex(([,x])=>x.name==='Батарейки'),h=a.findIndex(([,x])=>x.name==='Кальяны и аксессуары для них');
 if(b>=0&&h>=0&&h>b)[a[b],a[h]]=[a[h],a[b]];
 return a;
}
if(typeof module!=='undefined' && module.exports)module.exports=order;
else globalThis.catalogOrder=order;
})();

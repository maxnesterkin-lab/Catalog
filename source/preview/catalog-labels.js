'use strict';
(function(root){
const translations = {
  "7 up": "7 Ап",
  "love iz": "Лав Из",
  "marl boro": "Мальборо",
  "parla mint": "Парла мята",
  "mystery": "Мистери",
  "apple cream soda": "Яблочная крем-сода",
  "banana colada": "Банановая колада",
  "citrus cactus": "Цитрусы и кактус",
  "coconut melon": "Кокос и дыня",
  "cuba libre": "Куба Либре",
  "forest berries": "Лесные ягоды",
  "gummy bears": "Мармеладные мишки",
  "mango iced": "Манго со льдом",
  "strawberry cream, banana": "Клубничный крем и банан",
  "strawberry watermelon": "Клубника и арбуз",
  "20mg": "Вкус не указан",
  "watermelon raspberry": "Арбуз и малина",
  "bird cherry grape": "Черёмуха и виноград",
  "fanta blueberry": "Черничная фанта",
  "fanta grape": "Виноградная фанта",
  "orange ice cream": "Апельсиновое мороженое",
  "aloe & mint": "Алоэ и мята",
  "black currant": "Чёрная смородина",
  "blueberry & mint": "Черника и мята",
  "cola cherry": "Вишнёвая кола",
  "dragon fruit": "Драгонфрут",
  "energy drink m-150": "Энергетик М-150",
  "grape bubblegum": "Виноградная жвачка",
  "guava & watermelon": "Гуава и арбуз",
  "lemon yoghurt": "Лимонный йогурт",
  "melon raspberry": "Дыня и малина",
  "passion fruit banana": "Маракуйя и банан",
  "pomegranate": "Гранат",
  "raspberry lemonade": "Малиновый лимонад",
  "raspberry schweppes": "Малиновый швепс",
  "strawberry & lime": "Клубника и лайм",
  "strawberry banana milk": "Клубника, банан и молоко",
  "sweet cherry": "Черешня",
  "watermelon black currant": "Арбуз и чёрная смородина",
  "xbor raspberry": "ХБОР малина",
  "aloe mint": "Алоэ и мята",
  "blueberry mint": "Черника и мята",
  "guava watermelon": "Гуава и арбуз",
  "strawberry lime": "Клубника и лайм",
  "blackberry ice": "Ежевика со льдом",
  "blue razz ice": "Голубая малина со льдом",
  "cherry peach lemonade": "Вишнёво-персиковый лимонад",
  "forest mint": "Лесная мята",
  "grape ice": "Виноград со льдом",
  "iced black tea": "Чёрный чай со льдом",
  "kiwi passion fruit guava": "Киви, маракуйя и гуава",
  "lemon lime": "Лимон и лайм",
  "mango twist": "Манго твист",
  "orange pomegranate cranberry": "Апельсин, гранат и клюква",
  "peach plus": "Персик плюс",
  "pear cranberry lemon": "Груша, клюква и лимон",
  "peppermint": "Перечная мята",
  "pineapple ice": "Ананас со льдом",
  "sour apple watermelon": "Кислое яблоко и арбуз",
  "sour blackberry blueberry": "Кислая ежевика и черника",
  "strawberry kiwi": "Клубника и киви",
  "watermelon ice": "Арбуз со льдом",
  "watermelon sour peach": "Арбуз и кислый персик",
  "wild berries crawler": "Лесные ягоды Краулер",
  "apple / juice peach": "Яблоко / персиковый сок",
  "blackcurrant raspberry / grape": "Чёрная смородина и малина / виноград",
  "blueberry sour raspberry / cherry": "Черника и кислая малина / вишня",
  "grape mary / drink": "Виноград Мэри / напиток",
  "green apple / double apple shisha": "Зелёное яблоко / двойное яблоко (кальян)",
  "green grape / grape": "Зелёный виноград / виноград",
  "lime / pineapple": "Лайм / ананас",
  "peach mango / watermelon": "Персик и манго / арбуз",
  "pink lemonade / grapefruit": "Розовый лимонад / грейпфрут",
  "watermelon / strawberry": "Арбуз / клубника",
  "blackberry cranberry": "Ежевика и клюква",
  "blueberry ice": "Черника со льдом",
  "blueberry razz lemon": "Черника, малина и лимон",
  "double apple": "Двойное яблоко",
  "grape raspberry": "Виноград и малина",
  "kiwi pineapple ice": "Киви и ананас со льдом",
  "orange watermelon": "Апельсин и арбуз",
  "peach berry": "Персик и ягоды",
  "peach ice": "Персик со льдом",
  "pomegranate coconut": "Гранат и кокос",
  "strawberry grape": "Клубника и виноград",
  "watermelon bubble gum": "Арбузная жвачка",
  "watermelon lemon": "Арбуз и лимон",
  "baja splash": "Баха Сплэш",
  "cherry lime": "Вишня и лайм",
  "cranberry orange baja splash": "Клюква и апельсин Баха Сплэш",
  "double peach lime": "Двойной персик и лайм",
  "grape": "Виноград",
  "grapefruit green tea": "Грейпфрут и зелёный чай",
  "jasmine raspberry": "Жасмин и малина",
  "pineapple pasion fruit baja": "Ананас и маракуйя Баха",
  "pineapple watermelon": "Ананас и арбуз",
  "strawberry peach plus": "Клубника и персик плюс",
  "watermelon": "Арбуз",
  "watermelon cherry": "Арбуз и вишня",
  "white peach baja splash": "Белый персик Баха Сплэш",
  "sea breeze mint": "Морской бриз и мята",
  "tropical rainbow blast": "Тропический радужный микс",
  "blueberry raspberry lemonade": "Чернично-малиновый лимонад",
  "california cherry": "Калифорнийская вишня",
  "coco strawberry": "Кокос и клубника",
  "lemon lime ice": "Лимон и лайм со льдом",
  "peach mango watermelon": "Персик, манго и арбуз",
  "pineapple coconut ice": "Ананас и кокос со льдом",
  "sakura grape": "Сакура и виноград",
  "watermelon splash": "Арбузный всплеск",
  "yummy bear": "Ямми Бэр",
  "chill menthol": "Ледяной ментол",
  "apple / juicy peach": "Яблоко / сочный персик",
  "grape / mary drink": "Виноград / напиток Мэри",
  "blue baja splash": "Блю Баха Сплэш",
  "dragon drink": "Драгон Дринк",
  "lime grapefruit": "Лайм и грейпфрут",
  "miami mint": "Мята Майами",
  "rainbow sherbet": "Радужный шербет",
  "rocket popsicle": "Фруктовый лёд Ракета",
  "sour apple ice": "Кислое яблоко со льдом",
  "strawberry ice": "Клубника со льдом",
  "tropical punch": "Тропический пунш"
};
const categories = new Set(['Жидкости','Ароматизаторы','Одноразовые сигареты','Табак и смеси для кальяна']);
const excludedIds = new Set(['11045','11046','11156']);
const exception = name => /^(?:ХУЛИГАН|DOCTOR\s+(?:GRIMES|GAMES)|ДОКТОР\s+ГР[ИА]Й?М[СЗ]?|CAMEL)(?:\s|$)/iu.test(name);
const ru = s => /[а-яё]/iu.test(s);
const en = s => /[a-z]/i.test(s);
const key = s => String(s).trim().replace(/\s+/g,' ').toLowerCase();
function hidden(f){
 return excludedIds.has(String(f.id)) || [f.name,f.sourceName].some(n=>/^(?:\s*\(?\s*(?:промо|образец\s+2025)(?=$|[\s)–—-]))/iu.test(n||''));
}
function clean(s,group){
 let v=String(s||'').replace(/\s*\(\s*[МM]\+\s*\)/giu,'').replace(/\s*·\s*salt\s*$/iu,'').trim();
 if(/MOLECULA/iu.test(group))v=v.replace(/\s*·\s*(?:H[AO]LLS|x\s*LEGO)\s*$/iu,'').trim();
 return v;
}
function translate(s){
 const v=String(s).trim();
 if(translations[key(v)])return translations[key(v)];
 return v;
}
function display(s,group){
 const v=clean(s,group);
 if(!v)return s;
 if(exception(group))return s;
 // Keep suffixes that may distinguish variants (e.g. strength or edition).
 const m=v.match(/^(.+?)\s*\(([^()]+)\)(\s*·\s*.+)?$/u);
 if(m){
   const left=m[1].trim(),inside=m[2].trim(),tail=m[3]||'';
   if(ru(inside) && !/^(?:подарочный бокс|образец\s+\d+|север)$/iu.test(inside))return inside+tail;
   if(ru(left)&&en(inside)&&!ru(inside))return left+tail;
   if(!ru(left)&&!ru(inside)&&translations[key(inside)])return translate(inside)+tail;
 }
 if(!ru(v)&&en(v))return translate(v);
 const q=v.match(/^(.+?)(\s*·\s*.+)$/u);
 if(q&&!ru(q[1])&&translations[key(q[1])])return translate(q[1])+q[2];
 return v;
}
function apply(cats,shortName){
 for(const c of cats){
  if(!categories.has(c.name))continue;
  for(const g of c.items){
   g.originalName=g.originalName||g.name;
   const originalGroup=g.originalName;
   g.name=g.name.replace(/\s*\(\s*север\s*\)\s*$/iu,'').trim()||g.name;
   g.flavors=g.flavors.filter(f=>!hidden(f));
   for(const f of g.flavors){
    f.searchName=f.displayName||f.name;
    if(exception(originalGroup))continue;
    let v=f.displayName||f.name;
    // The old duplicate guard can restore the full source name. Shorten it again.
    if(v===f.name&&typeof shortName==='function')v=shortName(originalGroup,v);
    f.displayName=display(v,originalGroup)||f.searchName||f.name;
   }
   const prices=g.flavors.map(f=>Number(f.price)).filter(p=>Number.isFinite(p)&&p>0);
   g.minKnownPrice=prices.length?Math.min(...prices):null;
   g.maxKnownPrice=prices.length?Math.max(...prices):null;
   g.price=g.minKnownPrice;
  }
  c.items=c.items.filter(g=>g.flavors.length);
 }
}
function order(entries){
 const a=entries.slice().sort(([,x],[,y])=>y.items.length-x.items.length||x.name.localeCompare(y.name,'ru'));
 const b=a.findIndex(([,x])=>x.name==='Батарейки'),h=a.findIndex(([,x])=>x.name==='Кальяны и аксессуары для них');
 if(b>=0&&h>=0&&h>b)[a[b],a[h]]=[a[h],a[b]];
 return a;
}
const api={apply,display,hidden,order,exception,translations,visible:(category,variant)=>!categories.has(category)||!hidden(variant)};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.CatalogLabels=api;
})(typeof globalThis==='undefined'?this:globalThis);

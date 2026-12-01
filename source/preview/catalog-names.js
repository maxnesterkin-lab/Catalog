(function(root){
'use strict';
const hiddenBoosterIds = new Set(['6220','6217']);
// Confirmed combined old-batch SKU; hide from the public preview, not from Saby.
const hiddenCombinedIds = new Set(['14120']);
function isBooster(name){
  return /^\s*(?:бустер(?:ы)?|boosters?)(?:$|[^а-яёa-z])/i.test(name || '');
}
const visibleCategory = c => !isBooster(c.name) && !['Табачные изделия','Системы нагревания табака'].includes(c.name);
const visibleGroup = g => !isBooster(g.name);
const visibleVariant = f => !hiddenBoosterIds.has(String(f.id)) && !hiddenCombinedIds.has(String(f.id)) && !isBooster(f.baseName || f.name);
const flavorCategories = new Set(['Жидкости','Ароматизаторы','Одноразовые сигареты','Альтернативный табак','Табак и смеси для кальяна']);
function shortVariantName(group, raw) {
  const split = raw.match(/^(.+?)\s+[-–—]\s+(.+)$/u);
  if (!split) {
    const prefix = group.trim()+' ';
    if (!raw.toLowerCase().startsWith(prefix.toLowerCase())) return raw;
    return raw.slice(prefix.length).trim() || raw;
  }
  const [, prefix, flavor] = split;
  const words = value => value.match(/\d+(?:[.,]\d+)?\s*(?:ml|mg|мл|мг|г|g)(?![\p{L}])|[\p{L}\p{N}]+/giu) || [];
  const key = word => word.toLowerCase().replace(/\s/g,'').replace('geeek','geek').replace('мл','ml').replace('мг','mg');
  const parent = new Set(words(group).map(key));
  const parts = words(prefix);
  const qualifiers = [];
  let recognized = false;
  for (const word of parts) {
    const token = key(word);
    if (parent.has(token) || (token==='g' && /^DICH Холодос /i.test(group))) {
      recognized = true;
      continue;
    }
    const unit = token.match(/^\d+(?:[.,]\d+)?(ml|mg|г|g)$/);
    if (unit && parts.length===1 && ![...parent].some(t=>t.endsWith(unit[1]))) {
      recognized = true;
      continue;
    }
    qualifiers.push(word);
  }
  if (!recognized) return raw;
  const title = flavor[0].toLocaleUpperCase('ru')+flavor.slice(1);
  return qualifiers.length ? title+' · '+qualifiers.join(' ') : title;
}
function cleanFlavorLabel(value, isTravaAroma, isQvks) {
  let label=value.replace(/\bby\s+electron\b/gi,'').replace(/\s*[·.]\s*$/u,'').trim();
  if(isTravaAroma) label=label.replace(/^(?:13|17)\s*ML\s*[-–—]\s*/i,'').replace(/\s*·\s*(?:13|17)\s*ML$/i,'').trim();
  if(isQvks && /^20\s*MG$/i.test(label)) label='Вкус не указан';
  return label;
}
function labelVariants(categories, overrides) {
  for (const category of categories) {
    if (!flavorCategories.has(category.name)) continue;
    for (const group of category.items) {
      const isTravaAroma=category.name==='Ароматизаторы' && /^Ароматизатор пищевой TRAVA (?:13|17|13\s*\/\s*17)\s*ML$/i.test(group.name);
      const isQvks=category.name==='Жидкости' && /^QVKS 30ML$/i.test(group.name);
      if(isTravaAroma) group.name='Ароматизатор пищевой TRAVA 13/17ML';
      const counts = new Map();
      for (const item of group.flavors) {
        const entry = overrides[item.id];
        const raw=cleanFlavorLabel(item.name,isTravaAroma,isQvks);
        const label=entry?.original_name === item.name && typeof entry.display_name === 'string' && entry.display_name.trim()
          ? entry.display_name.trim() : shortVariantName(group.name,raw);
        item.displayName=cleanFlavorLabel(label,isTravaAroma,isQvks) || raw || item.name;
        const key = item.displayName.toLocaleLowerCase('ru');
        counts.set(key,(counts.get(key) || 0) + 1);
      }
      for (const item of group.flavors) {
        if (counts.get(item.displayName.toLocaleLowerCase('ru')) > 1) {
          item.displayName=cleanFlavorLabel(item.name,isTravaAroma,isQvks) || item.displayName;
        }
      }
    }
  }
}

// Presentation only; retain source names for matching, stock, and search.
function cleanVolumeLabel(value, isGlycerin=false) {
  let label=value.replace(/\s*\(\s*бустер\s+щелочной\s+в\s+комплекте\s*\)/giu,'').trim();
  if (isGlycerin && /^(?:глицерин\s+)?пищевой\s+(12|16)\s*(?:ml|мл)$/iu.test(label)) {
    return 'Глицерин пищевой '+label.match(/(12|16)\s*(?:ml|мл)$/iu)[1]+'ML';
  }
  if (/\d\s*(?:ml|мл)(?![\p{L}])/iu.test(label)) {
    label=label.replace(/(^|[^\p{L}])пищевой(?=$|[^\p{L}])/giu,'$1').replace(/\s{2,}/g,' ').trim();
  }
  return label || value;
}
function cleanVolumeLabels(categories) {
  for (const category of categories) {
    for (const group of category.items) {
      group.name=cleanVolumeLabel(group.name);
      for (const item of group.flavors) {
        const label=item.displayName || item.name;
        const clean=cleanVolumeLabel(label,category.name==='Глицерин');
        if (clean!==label) item.displayName=clean;
      }
    }
  }
}
const api = { labelVariants, shortVariantName, cleanVolumeLabels, visibleCategory, visibleGroup, visibleVariant };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CatalogNames = api;
})(globalThis);

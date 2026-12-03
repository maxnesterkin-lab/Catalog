'use strict';

const { STORE_ORDER } = require('./warehouses.cjs');
const addresses = require('./client-addresses.json');
const names = require('../source/preview/catalog-names.js');
const labels = require('../source/preview/catalog-labels.js');
const { deviceModel } = require('../source/preview/device-models.js');
const { effectiveCatalog } = require('./admin-catalog.cjs');

const text = value => typeof value === 'string' ? value : undefined;
const price = value => Number.isFinite(value) && value > 0 ? value : null;

function visibleStores(product, ordinals) {
  return ordinals.flatMap((sourceIndex, index) => {
    const available = product.stockStatus?.[sourceIndex] === 'available' &&
      (!product.stockQuantities || product.stockQuantities[sourceIndex] > 0);
    return available ? [index] : [];
  });
}

function clientCatalog(view, rules) {
  const data = effectiveCatalog(view.data, view, true);
  const stores = STORE_ORDER.map(name => {
    const ord = data.stores.findIndex(s => (s.name ?? s) === name);
    const store = data.stores[ord];
    return { name, address:text(store?.address) || text(data.addr?.[name]) || addresses[name], hours:text(store?.hours), ord };
  });
  const ordinals = stores.map(s => s.ord);
  const photos = new Map();
  const categories = data.categories.filter(names.visibleCategory).map(c => ({
    name:c.name, items:c.items.filter(names.visibleGroup).map(g => ({
      name:g.name, meta:text(g.meta), color:/^#[0-9a-f]{3,8}$/i.test(g.color) ? g.color : undefined,
      flavors:g.flavors.filter(f => view.byId.has(String(f.id)) && names.visibleVariant(f) && labels.visible(c.name,f)).map(f => {
        const id = String(f.id);
        const item = view.byId.get(id);
        const group = view.photoCatalog.byProduct.get(id);
        const storePrices = Object.fromEntries(ordinals.flatMap((ord,i) => {
          const value = price(f.storePrices?.[ord]?.price);
          return value ? [[i,value]] : [];
        }));
        let photoUrl;
        if (group?.digest) {
          photos.set(group.id,group.digest);
          photoUrl = '/api/catalog/v1/photos/' + group.id + '?v=' + group.digest;
        }
        const original = text(f.baseName) || f.name;
        return { id,name:original,sourceName:text(f.sourceName),brand:item.brand,line:item.line,
          deviceModel:c.name==='Системы и устройства' ? deviceModel(original) : undefined,
          price:price(f.price),priceStatus:['manual_fallback','retained_confirmed'].includes(f.priceStatus) ? f.priceStatus : undefined,
          priceConfirmedAt:f.priceStatus==='retained_confirmed' ? text(f.priceConfirmedAt) : undefined,
          storePrices:Object.keys(storePrices).length ? storePrices : undefined, stores:visibleStores(f,ordinals),photoUrl };
      })
    })).filter(g => g.flavors.length)
  })).filter(c => c.items.length);
  names.labelVariants(categories,rules);
  labels.apply(categories,names.shortVariantName);
  names.cleanVolumeLabels(categories);
  for (const c of categories) for (const g of c.items) {
    g.originalName ??= g.name;
    g.name = labels.stripServiceMark(g.name);
    for (const f of g.flavors) {
      const edits = view.byId.get(f.id).overrides;
      f.displayName = labels.stripServiceMark(edits.name || f.displayName || f.name);
      if (edits.taste) f.displayName += ' · ' + labels.stripServiceMark(edits.taste);
    }
  }
  return { data:{ stores:stores.map(({ord,...store})=>store), categories,
    updated:text(data.updated),stockUpdated:text(data.stockUpdated),stockReportDate:text(data.stockReportDate) }, photos };
}

module.exports = { clientCatalog, visibleStores };

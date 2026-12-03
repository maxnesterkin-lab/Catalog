'use strict';

const labels = require('../source/preview/catalog-labels.js');
const { photoUrl } = require('./admin-photos.cjs');
const names = require('../source/preview/catalog-names.js');

function automaticNames(categories, overrides) {
  const cleaned = structuredClone(categories.filter(names.visibleCategory));
  for (const category of cleaned) {
    category.items = category.items.filter(names.visibleGroup);
    for (const group of category.items) group.flavors = group.flavors.filter(f => names.visibleVariant(f) && labels.visible(category.name,f));
  }
  names.labelVariants(cleaned, overrides);
  labels.apply(cleaned, names.shortVariantName);
  names.cleanVolumeLabels(cleaned);
  return new Map(cleaned.flatMap(category => category.items).flatMap(group => group.flavors)
    .map(item => [String(item.id), labels.stripServiceMark(item.displayName || item.name)]));
}

function effectiveCatalog(data, view, publicPhotos = false) {
  if (!view.hasOverrides) return { ...data, groupPhotosManaged: true };
  const byCategory = new Map(data.categories.map(category => [category.name, {
    output: { ...category, items: [] }, groups: new Map(),
  }]));
  for (const category of data.categories) {
    if (!names.visibleCategory(category)) continue;
    for (const group of category.items) {
      if (!names.visibleGroup(group)) continue;
      for (const product of group.flavors) {
        const item = view.byId.get(String(product.id));
        if (!item || item.hidden || !names.visibleVariant(product) || !labels.visible(category.name, product)) continue;
        const changes = item.overrides;
        const destination = byCategory.get(item.category);
        const renamed = Object.hasOwn(changes, 'brand') || Object.hasOwn(changes, 'line');
        const name = renamed ? [item.brand, item.line].filter(Boolean).join(' — ') : group.name;
        const key = renamed ? 'manual:' + name : group;
        if (!destination.groups.has(key)) {
          const output = { ...group, name, flavors: [] };
          destination.groups.set(key, output);
          destination.output.items.push(output);
        }
        const outputProduct = { ...product };
        const photoGroup = view.photoCatalog.byProduct.get(item.id);
        if (photoGroup?.digest) outputProduct.photoUrl = publicPhotos
          ? '/catalog/group-photos/' + photoGroup.id + '?v=' + photoGroup.digest
          : photoUrl(photoGroup.id, photoGroup.digest);
        if (changes.name) {
          outputProduct.baseName = product.name;
          outputProduct.name = changes.name;
        }
        if (changes.taste) outputProduct.adminTaste = changes.taste;
        destination.groups.get(key).flavors.push(outputProduct);
      }
    }
  }
  const categories = [...byCategory.values()].map(({ output }) => output).filter(category => category.items.length);
  for (const category of categories) {
    for (const group of category.items) {
      const prices = group.flavors.map(product => product.price).filter(price => Number.isFinite(price) && price > 0);
      group.minKnownPrice = prices.length ? Math.min(...prices) : null;
      group.maxKnownPrice = prices.length ? Math.max(...prices) : null;
      group.price = group.minKnownPrice;
    }
  }
  return { ...data, categories, groupPhotosManaged: true };
}

module.exports = { automaticNames, effectiveCatalog };

'use strict';

const { isDeepStrictEqual } = require('node:util');

const WAREHOUSES = new Map([
  ['Баумана', { pointId: 14401, warehouseId: 14403, companyId: 249 }],
  ['ГУМ', { pointId: 433, warehouseId: 303, companyId: 249 }],
  ['Гаджиева', { pointId: 14406, warehouseId: 14408, companyId: 249 }],
  ['КТМ', { pointId: 14179, warehouseId: 14000, companyId: 249 }],
  ['Крупской', { pointId: 16974, warehouseId: 16976, companyId: 249 }],
  ['Книповича', { pointId: 14412, warehouseId: 14414, companyId: 249 }],
  ['Кольский', { pointId: 446, warehouseId: 293, companyId: 249 }],
  ['Ленина', { pointId: 409, warehouseId: 305, companyId: 249 }],
  ['Мир', { pointId: 11101, warehouseId: 11103, companyId: 11091 }],
  ['ПЗ', { pointId: 452, warehouseId: 309, companyId: 249 }],
  ['Североморск', { pointId: 18093, warehouseId: 18095, companyId: 17792 }],
]);
const STORE_ORDER = Object.freeze([...WAREHOUSES.keys()]);
const stores = [...WAREHOUSES.values()].map(Object.freeze);
const companyByWarehouse = new Map(stores.map(store => [String(store.warehouseId), String(store.companyId)]));
const pointIds = new Set(stores.map(store => String(store.pointId)));
const previousOrder = [...STORE_ORDER, 'SI Орликовой'];

function parameterValues(query, name) {
  return query.getAll(name).flatMap(value => {
    if (!value.trimStart().startsWith('[')) return [value];
    try {
      const items = JSON.parse(value);
      if (Array.isArray(items) && items.every(item => typeof item === 'number' || typeof item === 'string')) {
        return items.map(String);
      }
    } catch {}
    throw Error('Invalid Saby scope parameter: ' + name);
  });
}

function validateRequestScope(url) {
  const query = url.searchParams;
  if (/\/nomenclature\/balances\/*$/i.test(url.pathname)) {
    const warehouses = parameterValues(query, 'warehouses');
    const companies = parameterValues(query, 'companies');
    if (warehouses.length !== 1 || companies.length !== 1 || companyByWarehouse.get(warehouses[0]) !== companies[0]) {
      throw Error('Saby balance request must target one allowed warehouse and its company');
    }
  }
  if (query.getAll('pointId').some(id => !pointIds.has(id))) {
    throw Error('Saby request targets a point outside the allowed stores');
  }
}

function withoutRetiredWarehouse(data) {
  if (!isDeepStrictEqual(data.stores, previousOrder)) return data;
  // The retired warehouse was appended to the snapshot. All retained ordinals stay the same.
  const retiredIndex = STORE_ORDER.length;
  const next = structuredClone(data);
  next.stores.pop();
  for (const category of next.categories) {
    for (const group of category.items) {
      for (const product of group.flavors) {
        product.stores = product.stores.filter(index => index !== retiredIndex);
        product.stockStatus.pop();
        product.stockQuantities?.pop();
        for (const key of ['negativeBalances', 'storePrices']) {
          if (product[key] && Object.hasOwn(product[key], retiredIndex)) {
            delete product[key][retiredIndex];
            if (!Object.keys(product[key]).length) delete product[key];
          }
        }
      }
    }
  }
  return next;
}

module.exports = { WAREHOUSES, STORE_ORDER, validateRequestScope, withoutRetiredWarehouse };

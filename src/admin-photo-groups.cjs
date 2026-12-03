'use strict';

const { createHash } = require('node:crypto');
const { deviceModel, devicePhotoFile } = require('../source/preview/device-models.js');
const { groupTaxonomy } = require('./admin-taxonomy.cjs');

function photoGroups(data, state = {}, visible) {
  const anchors = state.members ?? new Map();
  const saved = state.groups ?? new Map();
  const groups = [];
  const byProduct = new Map();
  const matches = new Map();
  for (const category of data.categories) {
    for (const source of category.items) {
      const taxonomy = groupTaxonomy(category.name, source.name);
      const isDevice = category.name === 'Системы и устройства' && taxonomy.brand;
      const models = new Map();
      for (const item of source.flavors) {
        const model = isDevice ? deviceModel(item.name) : null;
        if (!models.has(model)) models.set(model, []);
        models.get(model).push(item);
      }
      for (const [model, items] of models) {
        const ids = items.map(item => String(item.id)).sort();
        const owners = new Set(ids.map(id => anchors.get(id)).filter(Boolean));
        const group = {
          ids, owners, category: category.name,
          name: model ? taxonomy.brand + ' — ' + model : source.name,
          brand: source.brand ?? taxonomy.brand, line: source.series ?? source.line ?? taxonomy.line,
          legacyFile: model ? devicePhotoFile(taxonomy.brand, model) : null,
        };
        groups.push(group);
        for (const owner of owners) matches.set(owner, (matches.get(owner) ?? 0) + 1);
      }
    }
  }

  const byId = new Map();
  for (const group of groups) {
    const [owner] = group.owners;
    group.identityConflict = group.owners.size > 1 || (owner !== undefined && matches.get(owner) > 1);
    // Membership anchors survive display-name edits and catalog replacement. Ambiguous splits/merges are left for review.
    const seed = group.identityConflict ? group.ids.join(',') : group.ids[0];
    const candidate = 'g' + createHash('sha256').update(seed).digest('hex');
    group.id = owner && !group.identityConflict ? owner : candidate;
    if (group.identityConflict || saved.has(candidate) && owner !== candidate && group.id === candidate) {
      group.id = 'c' + createHash('sha256').update(JSON.stringify(group.ids)).digest('hex');
      group.identityConflict = true;
    }
    group.digest = group.identityConflict ? null : saved.get(group.id) ?? null;
    // Derive identity from the full source membership before limiting management access.
    if (visible) group.ids = group.ids.filter(id=>visible.has(id));
    if (!group.ids.length) continue;
    for (const id of group.ids) byProduct.set(id,group);
    byId.set(group.id, group);
  }
  return { groups:[...byId.values()], byId, byProduct };
}

function photoState(db) {
  return {
    groups: new Map(db.prepare('SELECT id, digest FROM admin_photo_group').all().map(row => [row.id, row.digest])),
    members: new Map(db.prepare('SELECT product_id, group_id FROM admin_photo_group_member').all()
      .map(row => [row.product_id, row.group_id])),
  };
}

module.exports = { photoGroups, photoState };

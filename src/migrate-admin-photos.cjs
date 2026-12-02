'use strict';

const { createHash } = require('node:crypto');
const { load, revision, transaction } = require('./db.cjs');
const { photoGroups, photoState } = require('./admin-photo-groups.cjs');

function migrateIndividualPhotos(db) {
  const marker = db.prepare('SELECT report FROM admin_photo_migration WHERE singleton=1');
  if (marker.get()) return;
  const legacy = db.prepare('SELECT product_id,digest,contents FROM admin_product_photo');
  const snapshot = db.prepare('SELECT 1 FROM admin_product_photo LIMIT 1').get() ? load(db) : null;
  transaction(db, () => {
    if (marker.get()) return;
    const rows = legacy.all();
    const report = { movedGroups: 0, movedProducts: 0, conflicts: [] };
    if (rows.length) {
      if (!snapshot || snapshot.revision !== revision(db)) throw Error('Catalog changed during photo migration; retry startup');
      const { byProduct } = photoGroups(snapshot.data, photoState(db));
      const matches = new Map();
      for (const row of rows) {
        const group = byProduct.get(row.product_id);
        if (!group || group.identityConflict) {
          report.conflicts.push({ productIds: [row.product_id], reason: 'unresolved-group' });
          continue;
        }
        if (!matches.has(group)) matches.set(group, []);
        matches.get(group).push(row);
      }
      const blob = db.prepare('INSERT OR IGNORE INTO admin_photo_blob(digest,contents) VALUES (?,?)');
      const add = db.prepare('INSERT INTO admin_photo_group(id,digest) VALUES (?,?)');
      const anchor = db.prepare('INSERT INTO admin_photo_group_member(group_id,product_id) VALUES (?,?)');
      const exists = db.prepare('SELECT 1 FROM admin_photo_group WHERE id=?');
      const remove = db.prepare('DELETE FROM admin_product_photo WHERE product_id=?');
      for (const [group, entries] of matches) {
        const productIds = entries.map(row => row.product_id);
        const validImage = row => {
          const image = Buffer.from(row.contents);
          return image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP'
            && createHash('sha256').update(image).digest('hex') === row.digest;
        };
        if (exists.get(group.id) || new Set(entries.map(row => row.digest)).size !== 1 || !entries.every(validImage)) {
          report.conflicts.push({ groupId: group.id, groupName: group.name, productIds, reason: 'different-or-invalid-photos' });
          continue;
        }
        const { digest, contents } = entries[0];
        blob.run(digest, contents);
        add.run(group.id, digest);
        for (const id of group.ids) anchor.run(group.id, id);
        for (const id of productIds) remove.run(id);
        report.movedGroups++;
        report.movedProducts += productIds.length;
      }
    }
    db.prepare('INSERT INTO admin_photo_migration(singleton,report) VALUES (1,?)').run(JSON.stringify(report));
    if (report.movedGroups) db.exec('UPDATE admin_state SET revision=revision+1 WHERE singleton=1');
  });
}

module.exports = { migrateIndividualPhotos };

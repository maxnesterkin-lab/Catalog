'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { open, load } = require('./db.cjs');
const { migrateAdmin, adminRevision } = require('./admin-overrides.cjs');
const { preparePhoto, applyPhotos, inputLimit } = require('./admin-photos.cjs');
const { migrateAccess } = require('./admin-access.cjs');
const { photoGroups, photoState } = require('./admin-photo-groups.cjs');

async function main() {
  const file = process.env.SQLITE_PATH;
  const manifest = process.argv[2];
  if (!file || !manifest) throw Error('Укажите SQLITE_PATH и файл привязок JSON или --bundled.');
  await fs.access(file);
  const bundled = manifest === '--bundled';
  const links = bundled ? null : JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (!bundled && (!links || typeof links !== 'object' || Array.isArray(links) || !Object.keys(links).length)) {
    throw Error('Файл должен содержать объект ID → имя файла WebP.');
  }

  const db = open(file);
  try {
    migrateAdmin(db);
    migrateAccess(db);
    const { data, revision } = load(db);
    const version = revision + ':' + adminRevision(db);
    const state = photoState(db);
    const catalog = photoGroups(data, state);
    const root = await fs.realpath(path.join(process.env.SOURCE_DIR || 'source', 'assets/device-photos'));
    const references = bundled ? catalog.groups.filter(group => group.legacyFile).map(group => [group, group.legacyFile])
      : Object.entries(links).map(([id, name]) => {
        const group = catalog.byProduct.get(id);
        if (!group) throw Error('Неизвестный ID товара ' + id);
        return [group, name];
      });
    const filesByGroup = new Map();
    for (const [group, name] of references) {
      if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]+\.webp$/.test(name)) {
        throw Error('Недопустимое имя файла для группы ' + group.name);
      }
      if (!filesByGroup.has(group)) filesByGroup.set(group, new Set());
      filesByGroup.get(group).add(name);
    }

    const entries = [];
    const images = new Map();
    const imported = [];
    const skipped = [];
    const migration = JSON.parse(db.prepare('SELECT report FROM admin_photo_migration WHERE singleton=1').get().report);
    const disputed = new Set(migration.conflicts.flatMap(conflict => conflict.productIds));
    const diskFiles = new Set((await fs.readdir(root)).filter(name => name.endsWith('.webp')));
    for (const [group, names] of filesByGroup) {
      const [name] = names;
      const link = { group: group.name, groupId: group.id, files: [...names], products: group.ids.length };
      const reason = group.identityConflict ? 'unresolved-group' : names.size !== 1 ? 'different-files'
        : state.groups.has(group.id) ? 'existing-group-decision'
        : bundled && group.ids.some(id => disputed.has(id)) ? 'legacy-conflict'
        : bundled && !diskFiles.has(name) ? 'file-missing' : null;
      if (reason) {
        skipped.push({ ...link, reason });
        continue;
      }
      if (!images.has(name)) {
        const imagePath = await fs.realpath(path.join(root, name));
        if (path.dirname(imagePath) !== root || (await fs.stat(imagePath)).size > inputLimit) {
          throw Error('Файл недоступен для импорта ' + name);
        }
        images.set(name, await preparePhoto(await fs.readFile(imagePath), 'image/webp'));
      }
      entries.push({ group, photo: images.get(name) });
      imported.push(link);
    }
    const referenced = new Set(references.map(([, name]) => name));
    const unused = bundled ? [...diskFiles].filter(name => !referenced.has(name)).sort() : [];

    console.log(JSON.stringify({ ...applyPhotos(db, version, entries, true, { id: null, displayName: 'Локальная CLI' }), imported, skipped, unused, migration }));
  } finally { db.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

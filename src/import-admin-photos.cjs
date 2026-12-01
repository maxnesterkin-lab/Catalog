'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { open, load } = require('./db.cjs');
const { migrateAdmin, adminRevision } = require('./admin-overrides.cjs');
const { preparePhoto, applyPhotos, inputLimit } = require('./admin-photos.cjs');

async function main() {
  const file = process.env.SQLITE_PATH;
  const manifest = process.argv[2];
  if (!file || !manifest) throw Error('Укажите SQLITE_PATH и файл привязок JSON.');
  await fs.access(file);
  const links = JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (!links || typeof links !== 'object' || Array.isArray(links) || !Object.keys(links).length) {
    throw Error('Файл должен содержать объект ID → имя файла WebP.');
  }
  const db = open(file);
  try {
    migrateAdmin(db);
    const { data, revision } = load(db);
    const version = revision + ':' + adminRevision(db);
    const items = new Map(data.categories.flatMap(c => c.items).flatMap(g => g.flavors).map(p => [String(p.id), p]));
    const root = await fs.realpath(path.join(process.env.SOURCE_DIR || 'source', 'assets/device-photos'));
    const entries = [];
    const images = new Map();
    for (const [id, name] of Object.entries(links)) {
      if (!items.has(id)) throw Error('Неизвестный ID товара ' + id);
      if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]+\.webp$/.test(name)) {
        throw Error('Недопустимое имя файла для товара ' + id);
      }
      if (!images.has(name)) {
        const imagePath = await fs.realpath(path.join(root, name));
        if (path.dirname(imagePath) !== root || (await fs.stat(imagePath)).size > inputLimit) {
          throw Error('Файл недоступен для импорта ' + name);
        }
        images.set(name, await preparePhoto(await fs.readFile(imagePath), 'image/webp'));
      }
      entries.push({ id, name: items.get(id).name, photo: images.get(name) });
    }
    console.log(JSON.stringify(applyPhotos(db, version, entries, true)));
  } finally { db.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

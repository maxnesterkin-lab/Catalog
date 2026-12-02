'use strict';

const { createHash } = require('node:crypto');
const { adminOperation, AdminWriteError } = require('./admin-overrides.cjs');

const inputLimit = 8 * 1024 * 1024;
const formats = new Map([['image/jpeg', 'jpeg'], ['image/png', 'png'], ['image/webp', 'webp']]);

function matchesFormat(contents, format) {
  if (format === 'jpeg') return contents.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (format === 'png') return contents.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return contents.toString('ascii', 0, 4) === 'RIFF' && contents.toString('ascii', 8, 12) === 'WEBP';
}

async function preparePhoto(contents, contentType) {
  if (contents.length > inputLimit) throw new AdminWriteError(413, 'Максимальный размер файла — 8 МБ.');
  const format = formats.get(contentType);
  if (!format) throw new AdminWriteError(415, 'Выберите JPEG, PNG или WebP.');
  if (!matchesFormat(contents, format)) throw new AdminWriteError(400, 'Содержимое файла не соответствует формату изображения.');
  const sharp = require('sharp');
  try {
    const image = sharp(contents, { failOn: 'warning', limitInputPixels: 30_000_000 });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) !== 1) throw Error('Unsupported image');
    const output = await image.autoOrient().resize(900, 900, {
      fit: 'contain', position: 'centre', withoutEnlargement: true, background: '#00000000',
    }).webp({ quality: 82 }).toBuffer();
    return { contents: output, digest: createHash('sha256').update(output).digest('hex') };
  } catch {
    throw new AdminWriteError(400, 'Не удалось обработать фото. Проверьте файл и его размеры.');
  }
}

function photoUrl(id, digest) {
  return '/api/admin/v1/photo-groups/' + encodeURIComponent(id) + '/photo?v=' + digest;
}

function applyPhotos(db, expected, entries, onlyMissing = false, actor) {
  return adminOperation(db, expected, () => {
    const get = db.prepare('SELECT digest FROM admin_photo_group WHERE id=?');
    const blob = db.prepare('INSERT OR IGNORE INTO admin_photo_blob(digest,contents) VALUES (?,?)');
    const upsert = db.prepare(`INSERT INTO admin_photo_group(id,digest) VALUES (?,?)
      ON CONFLICT(id) DO UPDATE SET digest=excluded.digest`);
    const anchor = db.prepare(`INSERT INTO admin_photo_group_member(group_id,product_id) VALUES (?,?)
      ON CONFLICT(product_id) DO NOTHING`);
    const changes = [];
    for (const { group, photo } of entries) {
      if (group.identityConflict) throw new AdminWriteError(409, 'Состав группы неоднозначен. Требуется сверка привязок.');
      const current = get.get(group.id);
      if (onlyMissing && current) continue;
      const before = current?.digest ?? null;
      const after = photo?.digest ?? null;
      if (before === after) continue;
      if (photo) blob.run(photo.digest, photo.contents);
      upsert.run(group.id, after);
      for (const id of group.ids) anchor.run(group.id, id);
      changes.push({ groupId: group.id, groupName: group.name, field: 'photo', before, after, productIds: group.ids });
    }
    if (changes.length) db.exec(`DELETE FROM admin_photo_blob WHERE NOT EXISTS (
      SELECT 1 FROM admin_photo_group WHERE admin_photo_group.digest=admin_photo_blob.digest)`);
    return { kind: 'photo', changes };
  }, actor);
}

function readPhoto(db, id) {
  return db.prepare(`SELECT contents FROM admin_photo_group JOIN admin_photo_blob USING(digest)
    WHERE id=?`).get(id)?.contents;
}

module.exports = { inputLimit, preparePhoto, photoUrl, applyPhotos, readPhoto };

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
  return '/api/admin/v1/products/' + encodeURIComponent(id) + '/photo?v=' + digest;
}

function applyPhotos(db, expected, entries, onlyMissing = false) {
  return adminOperation(db, expected, () => {
    const get = db.prepare('SELECT digest FROM admin_product_photo WHERE product_id=?');
    const upsert = db.prepare(`INSERT INTO admin_product_photo(product_id,digest,contents) VALUES (?,?,?)
      ON CONFLICT(product_id) DO UPDATE SET digest=excluded.digest, contents=excluded.contents`);
    const remove = db.prepare('DELETE FROM admin_product_photo WHERE product_id=?');
    const changes = [];
    for (const { id, name, photo } of entries) {
      const before = get.get(id)?.digest ?? null;
      const after = photo?.digest ?? null;
      if (before === after || onlyMissing && before) continue;
      if (photo) upsert.run(id, photo.digest, photo.contents);
      else remove.run(id);
      changes.push({ productId: id, productName: name, field: 'photo', before, after });
    }
    return { kind: 'photo', changes };
  });
}

function readPhoto(db, id) {
  return db.prepare('SELECT contents FROM admin_product_photo WHERE product_id=?').get(id)?.contents;
}

module.exports = { inputLimit, preparePhoto, photoUrl, applyPhotos, readPhoto };

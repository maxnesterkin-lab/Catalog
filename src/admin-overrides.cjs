'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { revision, transaction } = require('./db.cjs');
const { photoState } = require('./admin-photo-groups.cjs');
const { migrateIndividualPhotos } = require('./migrate-admin-photos.cjs');

const editable = ['name', 'category', 'brand', 'line', 'taste'];
const own = (value, key) => Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
class AdminWriteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function requireValue(value, message) {
  if (!value) throw new AdminWriteError(400, message);
}

function migrateAdmin(db) {
  transaction(db, () => {
    revision(db);
    for (const migration of ['002-admin.sql', '003-admin-photo.sql', '004-admin-group-photo.sql']) {
      db.exec(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'));
    }
  });
  migrateIndividualPhotos(db);
}

function adminRevision(db) {
  return db.prepare('SELECT revision FROM admin_state WHERE singleton=1').get().revision;
}

function readOverrides(db) {
  return transaction(db, () => ({
    revision: adminRevision(db),
    products: new Map(db.prepare('SELECT product_id, fields FROM admin_product_override').all()
      .map(row => [row.product_id, JSON.parse(row.fields)])),
    photoState: photoState(db),
    categories: new Set(db.prepare('SELECT category FROM admin_category_hidden').all().map(row => row.category)),
  }), true);
}

function tokens(value, maxLength) {
  requireValue(Array.isArray(value) && value.length > 0 && value.length <= 1000, 'Укажите от 1 до 1000 элементов');
  requireValue(value.every(item => typeof item === 'string' && item.length > 0 && item.length <= maxLength), 'Недопустимый элемент списка');
  return [...new Set(value)];
}

function setProduct(db, id, fields) {
  if (Object.keys(fields).length) {
    db.prepare(`INSERT INTO admin_product_override(product_id,fields) VALUES (?,?)
      ON CONFLICT(product_id) DO UPDATE SET fields=excluded.fields`).run(id, JSON.stringify(fields));
  } else {
    db.prepare('DELETE FROM admin_product_override WHERE product_id=?').run(id);
  }
}

function editProduct(db, view, id, input) {
  const item = view.byId.get(id);
  if (!item) throw new AdminWriteError(404, 'Товар не найден');
  const changes = own(input, 'changes') ? input.changes : {};
  requireValue(object(changes) && Object.keys(changes).every(key => editable.includes(key)), 'Некорректные поля товара');
  const reset = input.reset === 'all' ? editable : own(input, 'reset') ? tokens(input.reset, 16) : [];
  requireValue(reset.every(key => editable.includes(key) && !own(changes, key)), 'Некорректный сброс параметров');
  const fields = { ...item.overrides };
  for (const [key, value] of Object.entries(changes)) {
    requireValue(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 250 &&
      !/[\x00-\x1f\x7f]/.test(value), 'Недопустимое значение поля ' + key);
    const text = value.trim();
    if (key === 'category') requireValue(view.facets.categories.includes(text), 'Категория не найдена');
    fields[key] = text;
  }
  for (const key of reset) delete fields[key];
  const differences = editable.filter(key => fields[key] !== item.overrides[key]).map(key => ({
    productId: id, productName: item.name, field: key,
    before: item[key], after: own(fields, key) ? fields[key] : item.base[key],
    beforeManual: own(item.overrides, key), afterManual: own(fields, key),
  }));
  if (differences.length) setProduct(db, id, fields);
  return differences;
}

function visibility(db, view, input) {
  requireValue(typeof input.hidden === 'boolean', 'Укажите состояние видимости');
  requireValue(['products','categories'].includes(input.target), 'Недопустимый тип списка');
  const ids = tokens(input.ids, 250);
  const changes = [];
  if (input.target === 'products') {
    for (const id of ids) {
      const item = view.byId.get(id);
      if (!item) throw new AdminWriteError(404, 'Товар не найден');
      if (item.individuallyHidden === input.hidden) continue;
      const fields = { ...item.overrides };
      if (input.hidden) fields.hidden = true;
      else delete fields.hidden;
      setProduct(db, id, fields);
      changes.push({ productId: id, productName: item.name, field: 'hidden', before: item.individuallyHidden, after: input.hidden });
    }
  } else {
    const hide = db.prepare('INSERT INTO admin_category_hidden(category) VALUES (?)');
    const restore = db.prepare('DELETE FROM admin_category_hidden WHERE category=?');
    for (const category of ids) {
      requireValue(view.facets.categories.includes(category), 'Категория не найдена');
      const before = view.hiddenCategories.includes(category);
      if (before === input.hidden) continue;
      (input.hidden ? hide : restore).run(category);
      const affectedProducts = view.products?.filter(item => item.category === category && !item.individuallyHidden)
        .map(item => ({ productId: item.id, productName: item.name })) ?? [];
      changes.push({ category, field: 'categoryHidden', before, after: input.hidden, affectedProducts });
    }
  }
  return changes;
}

function recordOperation(db, kind, changes, actor) {
  const operation = db.prepare('INSERT INTO admin_operation(happened_at,kind,changes) VALUES (?,?,?)')
    .run(new Date().toISOString(), kind, JSON.stringify(changes));
  const id = Number(operation.lastInsertRowid);
  if (actor) db.prepare('INSERT INTO admin_operation_actor(operation_id,user_id,display_name) VALUES (?,?,?)')
    .run(id, actor.id, actor.displayName);
  return id;
}

function adminOperation(db, expected, work, actor) {
  requireValue(typeof expected === 'string', 'Укажите версию данных');
  return transaction(db, () => {
    const version = revision(db) + ':' + adminRevision(db);
    if (version !== expected) {
      throw new AdminWriteError(409, 'Данные изменились. Обновите карточку или список перед сохранением.');
    }
    const { kind, changes } = work();
    if (!changes.length) return { changed: 0, operationId: null, version };
    const operationId = recordOperation(db, kind, changes, actor);
    db.prepare('UPDATE admin_state SET revision=revision+1 WHERE singleton=1').run();
    return { changed: changes.length, operationId, version: revision(db) + ':' + adminRevision(db) };
  });
}

function saveOperation(db, view, kind, input, id, actor) {
  requireValue(object(input), 'Некорректные данные операции');
  if (typeof input.version === 'string' && input.version !== view.version) {
    throw new AdminWriteError(409, 'Данные изменились. Обновите карточку или список перед сохранением.');
  }
  return adminOperation(db, input.version, () => ({
    kind,
    changes: kind === 'product' ? editProduct(db, view, id, input) : visibility(db, view, input),
  }), actor);
}

function history(db, { page, limit, offset }, { since, until }, includeActors = false) {
  const where = ' WHERE happened_at >= ? AND happened_at < ?';
  const selection = includeActors
    ? 'SELECT id,happened_at,kind,changes,user_id,display_name FROM admin_operation LEFT JOIN admin_operation_actor ON operation_id=id'
    : 'SELECT id,happened_at,kind,changes FROM admin_operation';
  return transaction(db, () => ({
    page, limit,
    total: db.prepare('SELECT count(*) n FROM admin_operation' + where).get(since, until).n,
    items: db.prepare(selection + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(since, until, limit, offset).map(row => ({ id: row.id, happenedAt: row.happened_at, kind: row.kind, changes: JSON.parse(row.changes),
        ...(includeActors && { actor: { id: row.user_id ?? null, displayName: row.display_name ?? 'Локальное управление' } }) })),
  }), true);
}

module.exports = { AdminWriteError, editable, migrateAdmin, adminRevision, readOverrides, adminOperation, recordOperation, saveOperation, history };

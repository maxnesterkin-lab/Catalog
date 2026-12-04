'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function databasePath(file) {
  const full = path.resolve(file);
  if (fs.existsSync(full)) {
    const real = fs.realpathSync(full);
    if (fs.statSync(real).nlink !== 1) throw Error('SQLite hard links are not supported');
    return real;
  }
  return path.join(fs.realpathSync(path.dirname(full)),path.basename(full));
}

// A rollback-journal reader holds a shared lock until the actual catalog connection closes.
function lease(file, exclusive = false, suffix = '.access-lock.sqlite') {
  const lock = new DatabaseSync(file + suffix);
  try {
    lock.exec('PRAGMA busy_timeout=1000');
    // Read the schema before attempting initialization, so existing readers can coexist.
    if (!lock.prepare("SELECT 1 FROM sqlite_schema WHERE name='lease'").get()) {
      lock.exec('CREATE TABLE IF NOT EXISTS lease (id INTEGER PRIMARY KEY)');
    }
    if (lock.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') throw Error('SQLite access lock must use DELETE journal mode');
    lock.exec(exclusive ? 'BEGIN EXCLUSIVE' : 'BEGIN');
    lock.prepare('SELECT count(*) FROM lease').get();
    return lock;
  } catch (error) {
    lock.close();
    if (/busy|locked/i.test(error.message)) throw Error('Database operation is busy. Stop catalog processes for restore or wait for maintenance.');
    throw error;
  }
}

function openWithLease(file, options = {}) {
  if (file === ':memory:' || Buffer.isBuffer(file)) return new DatabaseSync(file,options);
  const target = databasePath(file);
  const lock = lease(target);
  let db;
  try {
    db = new DatabaseSync(target,options);
    const close = db.close.bind(db);
    db.close = () => {
      close();
      if (lock.isOpen !== false) lock.close();
    };
    return db;
  } catch (error) {
    lock.close();
    throw error;
  }
}
module.exports = { databasePath, lease, openWithLease };

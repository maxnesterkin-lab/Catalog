'use strict';

const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { DatabaseSync, backup } = require('node:sqlite');
const { databasePath, lease } = require('./db-lease.cjs');

const reserve = 16n * 1024n * 1024n;
const bundleName = /^(daily|safety)-(\d{8}T\d{9}Z)-[a-f0-9]{12}$/;
const migrations = ['001.sql','002-admin.sql','003-admin-photo.sql','004-admin-group-photo.sql','005-admin-access.sql','006-admin-login-lockout.sql'];
const format = 1;

function privateDirectory(dir, create = false) {
  if (create) fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077))))
    throw Error('Backup directory must be private and owned by the service user');
  return fs.realpathSync(dir);
}

function requirePrivateFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077))))
    throw Error('Expected a private regular backup file');
  return stat;
}

function checkSpace(dir, bytes, statfs = fs.statfsSync) {
  const { bavail,bsize } = statfs(dir,{bigint:true});
  if (bavail * bsize < bytes + reserve) throw Error('Insufficient free space for SQLite backup or restore');
}

function checkIntegrity(db) {
  if (db.prepare('PRAGMA integrity_check(1)').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) throw Error('SQLite integrity or foreign key check failed');
}

function schema(db) {
  const tables = db.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND type IN ('table','view','trigger') ORDER BY name").all();
  return Object.fromEntries(tables.map(({name,type})=>[
    name,[type,
      db.prepare('SELECT name,type,"notnull",pk,hidden FROM pragma_table_xinfo(?) ORDER BY name').all(name),
      db.prepare('SELECT * FROM pragma_foreign_key_list(?) ORDER BY id,seq').all(name)]
  ]));
}

let supported;
function schemas() {
  if (supported) return supported;
  const db = new DatabaseSync(':memory:');
  try {
    const apply = name => db.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
    apply(migrations[0]);
    const core = JSON.stringify(schema(db));
    for (const migration of migrations.slice(1)) apply(migration);
    db.exec('ALTER TABLE admin_user ADD COLUMN login_generation INTEGER NOT NULL DEFAULT 0; ALTER TABLE admin_login_lockout ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0');
    return supported = {core,full:JSON.stringify(schema(db))};
  } finally { db.close(); }
}

function inspect(db) {
  const shape = JSON.stringify(schema(db));
  const known = schemas();
  const profile = Object.keys(known).find(key=>known[key]===shape);
  if (!profile || db.prepare('PRAGMA user_version').get().user_version !== 0 ||
      !db.prepare('SELECT 1 FROM catalog_meta WHERE singleton=1').get() ||
      !db.prepare('SELECT 1 FROM catalog_product LIMIT 1').get() ||
      (profile==='full' && !db.prepare('SELECT 1 FROM admin_state WHERE singleton=1').get()))
    throw Error('Incompatible or uninitialized SEVER VAPE SQLite database');
  checkIntegrity(db);
  return profile;
}

function syncFile(file) {
  const fd = fs.openSync(file,'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function syncDirectory(dir) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(dir,'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

async function hashFile(file) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file),hash);
  return hash.digest('hex');
}

function withDatabase(file, options, work) {
  const db = new DatabaseSync(file,options);
  return (async()=>{
    try {
      db.exec('PRAGMA busy_timeout=1000');
      return await work(db);
    } finally { db.close(); }
  })();
}

function sizeOf(db) {
  return BigInt(db.prepare('PRAGMA page_size').get().page_size) *
    BigInt(db.prepare('PRAGMA page_count').get().page_count);
}

function normalize(db) {
  if (db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete')
    throw Error('Could not clear SQLite WAL mode safely');
}

function noJournals(file) {
  if (['-wal','-shm','-journal'].some(suffix=>fs.existsSync(file+suffix)))
    throw Error('SQLite journal files are still in use or require recovery');
}

async function writeBundle(db, root, kind, now, options = {}) {
  const name = kind+'-'+now.toISOString().replace(/[-:.]/g,'')+'-'+randomBytes(6).toString('hex');
  const temp = fs.mkdtempSync(path.join(root,'.pending-'));
  const dest = path.join(root,name);
  const target = path.join(temp,'catalog.sqlite');
  try {
    checkSpace(root,sizeOf(db),options.statfs);
    fs.closeSync(fs.openSync(target,'wx',0o600));
    await backup(db,target,{rate:128,progress:options.progress});
    const profile = await withDatabase(target,{},copy=>{
      normalize(copy);
      return inspect(copy);
    });
    noJournals(target);
    const info = {format, kind, created:now.toISOString(), profile, bytes:fs.statSync(target).size, sha256:await hashFile(target)};
    const manifest = path.join(temp,'manifest.json');
    fs.writeFileSync(manifest,JSON.stringify(info,null,2)+'\n',{mode:0o600,flag:'wx'});
    syncFile(manifest);
    syncFile(target);
    syncDirectory(temp);
    fs.renameSync(temp,dest);
    syncDirectory(root);
    return {folder:dest,...info};
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}

function readManifest(folder) {
  const manifest = path.join(folder,'manifest.json');
  if (requirePrivateFile(manifest).size > 4096) throw Error('Invalid backup manifest');
  const info = JSON.parse(fs.readFileSync(manifest,'utf8'));
  if (!info || info.format!==format || !['daily','safety'].includes(info.kind) ||
      !['core','full'].includes(info.profile) || !/^[a-f0-9]{64}$/.test(info.sha256) ||
      !Number.isSafeInteger(info.bytes) || info.bytes < 512 ||
      !Number.isFinite(Date.parse(info.created)) || new Date(info.created).toISOString()!==info.created)
    throw Error('Invalid backup manifest');
  return info;
}

function isoWeek(date) {
  const d = new Date(date.slice(0,10)+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay() || 7));
  return d.getUTCFullYear()+'-'+Math.ceil(((d - Date.UTC(d.getUTCFullYear(),0,1))/86400000+1)/7);
}

async function prune(root, fresh, daily, weekly) {
  const bundles = [];
  for (const entry of fs.readdirSync(root,{withFileTypes:true})) {
    if (!entry.isDirectory() || !bundleName.test(entry.name) || !entry.name.startsWith('daily-')) continue;
    const folder = path.join(root,entry.name);
    try {
      const info = readManifest(privateDirectory(folder));
      if (info.kind==='daily' && entry.name.split('-')[1]===info.created.replace(/[-:.]/g,'') &&
          requirePrivateFile(path.join(folder,'catalog.sqlite')).size===info.bytes &&
          !fs.readdirSync(folder).some(name=>!['catalog.sqlite','manifest.json'].includes(name)))
        bundles.push({folder,date:info.created,sha256:info.sha256});
    } catch { /* Leave unrecognized or incomplete bundles for the operator. */ }
  }
  bundles.sort((a,b)=>b.date.localeCompare(a.date) || (a.folder===fresh ? -1 : b.folder===fresh ? 1 : a.folder.localeCompare(b.folder)));
  const days = new Set(), weeks = new Set();
  for (const {folder,date,sha256} of bundles) {
    const day = date.slice(0,10), week = isoWeek(date);
    const useDay = days.size < daily && !days.has(day);
    const useWeek = weeks.size < weekly && !weeks.has(week);
    if ((useDay || useWeek) && folder!==fresh && await hashFile(path.join(folder,'catalog.sqlite'))!==sha256) continue;
    if (useDay) days.add(day);
    if (useWeek) weeks.add(week);
    if (!useDay && !useWeek && folder!==fresh) fs.rmSync(folder,{recursive:true});
  }
  syncDirectory(root);
}

function retention(value,max) {
  if (!Number.isInteger(value) || value<1 || value>max) throw Error('Invalid daily or weekly retention count');
}

function existingDatabase(file) {
  if (!fs.statSync(file).isFile()) throw Error('Expected an existing catalog database');
  return databasePath(file);
}

async function createBackup({file, directory, daily=7, weekly=4, now=new Date(), ...options}) {
  retention(daily,366);
  retention(weekly,104);
  const target = existingDatabase(file);
  const root = privateDirectory(directory,true);
  const mutex = lease(path.join(root,'.backup'),true);
  try {
    const access = lease(target);
    try {
      const result = await withDatabase(target,{readOnly:true},db=>writeBundle(db,root,'daily',now,options));
      await prune(root,result.folder,daily,weekly);
      return result;
    } finally { access.close(); }
  } finally { mutex.close(); }
}

async function validateBundle(dir, work) {
  const folder = privateDirectory(dir);
  const info = readManifest(folder);
  const file = path.join(folder,'catalog.sqlite');
  noJournals(file);
  if (requirePrivateFile(file).size!==info.bytes || await hashFile(file)!==info.sha256)
    throw Error('Backup SHA-256 or size does not match');
  return withDatabase(file,{readOnly:true},async db=>{
    if (inspect(db)!==info.profile) throw Error('Backup profile does not match manifest');
    return work(db,info);
  });
}

async function restore({file, directory, bundle, confirm, now=new Date(), ...options}) {
  if (confirm!==true) throw Error('Restore requires explicit confirmation');
  const target = existingDatabase(file);
  const root = privateDirectory(directory,true);
  const mutex = lease(path.join(root,'.backup'),true);
  try {
    const access = lease(target,true);
    try {
      if (path.join(fs.realpathSync(bundle),'catalog.sqlite')===target) throw Error('Backup and target must be different files');
      return await validateBundle(bundle,async (source,info)=>{
        const parent = path.dirname(target);
        checkSpace(parent,BigInt(info.bytes)*2n,options.statfs);
        const temp = fs.mkdtempSync(path.join(parent,'.restore-'));
        const staged = path.join(temp,'catalog.sqlite');
        try {
          fs.closeSync(fs.openSync(staged,'wx',0o600));
          await backup(source,staged,{rate:128});
          await withDatabase(staged,{},db=>{
            normalize(db);
            if (info.profile==='full') db.exec('DELETE FROM admin_session');
            inspect(db);
          });
          noJournals(staged);
          syncFile(staged);
          const safety = await withDatabase(target,{},async current=>{
            const profile = inspect(current);
            if (profile!==info.profile) throw Error('Backup and target database profiles are different');
            // Switching WAL to rollback mode requires other native connections to close, and checkpoints WAL.
            normalize(current);
            current.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;');
            return writeBundle(current,root,'safety',now,options);
          });
          noJournals(target);
          // The old database remains at the destination until this one atomic replacement.
          (options.rename || fs.renameSync)(staged,target);
          let durabilityWarning = false;
          try { syncDirectory(parent); } catch { durabilityWarning = true; }
          return {safety:safety.folder,revoked:info.profile==='full',durabilityWarning};
        } finally { fs.rmSync(temp,{recursive:true,force:true}); }
      });
    } finally { access.close(); }
  } finally { mutex.close(); }
}

module.exports = { createBackup, restore, validateBundle, checkSpace };

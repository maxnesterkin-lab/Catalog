'use strict';

const path = require('node:path');
const { createInterface } = require('node:readline/promises');
const { createBackup, restore, validateBundle } = require('./backup.cjs');

async function confirmRestore() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Run restore in an interactive terminal');
  console.log('Stop catalog, admin, synchronization and other SQLite clients before continuing.');
  console.log('Restoring may bring back older passwords and access rights. All restored sessions will be revoked.');
  const input = createInterface({input:process.stdin,output:process.stdout});
  try { return (await input.question('Type RESTORE to replace the current SQLite database: '))==='RESTORE'; }
  finally { input.close(); }
}

async function main() {
  if (typeof require('node:sqlite').backup !== 'function') throw Error('Backup CLI requires Node.js 22.16 or newer');
  const [command,bundle,...extra] = process.argv.slice(2);
  if (extra.length || command==='create' && bundle || !['create','verify','restore'].includes(command) ||
      command!=='create' && !bundle) throw Error('Usage: backup-cli.cjs create | verify BUNDLE | restore BUNDLE');
  if (command==='verify') return validateBundle(bundle,(_,info)=>({sha256:info.sha256,profile:info.profile}));
  if (!process.env.SQLITE_PATH || !process.env.SEVER_BACKUP_DIR)
    throw Error('Set SQLITE_PATH and SEVER_BACKUP_DIR explicitly');
  const file = path.resolve(process.env.SQLITE_PATH);
  const directory = path.resolve(process.env.SEVER_BACKUP_DIR);
  if (command==='create') return createBackup({file,directory,
    daily:Number(process.env.SEVER_BACKUP_DAILY ?? 7),weekly:Number(process.env.SEVER_BACKUP_WEEKLY ?? 4)});
  return restore({file,directory,bundle,confirm:await confirmRestore()});
}

const operation = process.argv[2];
main().then(result=>{
  // Log IDs and verification outcomes, never database contents or environment values.
  const {folder,safety,sha256,profile,revoked,durabilityWarning} = result;
  console.log(JSON.stringify({operation,status:'ok',copy:folder && path.basename(folder),
    safety:safety && path.basename(safety),sha256,profile,revoked,durabilityWarning}));
  if (durabilityWarning) process.exitCode = 2;
}).catch(error=>{
  const messages = /^(?:Usage:|Set SQLITE_PATH|Run restore|Restore requires|Backup CLI requires|Backup (?:SHA|profile|and target|directory)|Incompatible|Insufficient|Invalid |SQLite (?:integrity|journal)|Database operation is busy)/;
  const message = messages.test(error.message) ? error.message :
    (/locked|busy/i.test(error.message) ? 'Database is busy. Stop all SQLite clients before restoring.' :
      'Operation failed. Check file permissions, free space and the SQLite connection.');
  console.error(JSON.stringify({operation:['create','verify','restore'].includes(operation)?operation:'unknown',status:'error',message}));
  process.exitCode = 1;
});

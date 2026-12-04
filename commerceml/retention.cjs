'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const idPattern = /^[a-f0-9]{32}$/;
const MiB = 1024 * 1024;
const hour = 3600000;
const closed = new Set(['complete','rotated-after-import','superseded','expired','open']);
const indexName = '.integrity.json';
const integer = (value,min,max) => Number.isSafeInteger(value) && value>=min && value<=max;

function retentionSettings(env) {
  function setting(name,fallback,max) {
    const raw = env[name];
    if (raw === undefined) return fallback;
    if (!/^[1-9][0-9]{0,4}$/.test(raw) || !integer(Number(raw),1,max)) throw Error('Invalid '+name);
    return Number(raw);
  }
  return {
    hotMs:setting('CML_HOT_HOURS',24,8760)*hour,
    archiveMs:setting('CML_ARCHIVE_DAYS',7,365)*24*hour,
    intervalMs:setting('CML_ROTATION_MINUTES',15,1440)*60000,
    minFreeBytes:setting('CML_MIN_FREE_MIB',64,4096)*MiB,
  };
}

function archiveRoot(root,create=false) {
  const dir = path.join(root,'.archive');
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir,{mode:0o700});
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.dev!==fs.statSync(root).dev ||
      (process.getuid && (stat.uid!==process.getuid() || (stat.mode & 0o077)))) throw Error('unsafe-archive');
  return dir;
}

function readSmall(file,limit) {
  const stat=fs.lstatSync(file);
  if (!stat.isFile() || stat.size>limit) throw Error('invalid-metadata');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}

function manifest(dir) {
  const info=readSmall(path.join(dir,'manifest.json'),512*1024);
  if (info.id!==path.basename(dir) || !closed.has(info.state) || !Array.isArray(info.files) || info.files.length>256)
    throw Error('invalid-manifest');
  return info;
}

function tree(dir,reportDepth=0) {
  if (!fs.lstatSync(dir).isDirectory()) throw Error('unsafe-directory');
  const list=[];
  for(const entry of fs.readdirSync(dir).sort()){
    if (!reportDepth && [indexName,indexName+'.next'].includes(entry)) {
      if (!fs.lstatSync(path.join(dir,entry)).isFile()) throw Error('unsafe-integrity-index');
      continue;
    }
    const file=path.join(dir,entry);
    const stat=fs.lstatSync(file);
    if(stat.isDirectory() && ((!reportDepth && ['files','reports'].includes(entry)) || reportDepth>1 && reportDepth<5)){
      for(const row of tree(file,reportDepth || (entry==='files'?1:2))) list.push({...row,name:entry+'/'+row.name});
    } else if(stat.isFile() && stat.nlink===1) list.push({name:entry,size:stat.size});
    else throw Error('unsafe-session-entry');
    if(list.length>2048) throw Error('session-tree-limit');
  }
  return list;
}

function contents(dir,info) {
  const rows=tree(dir);
  const payload=new Map(rows.filter(r=>r.name.startsWith('files/')).map(r=>[r.name.slice(6),r.size]));
  for(const file of info.files){
    if (!/^[a-f0-9]{64}$/.test(file.key) || !Number.isSafeInteger(file.size) || payload.get(file.key)!==file.size)
      throw Error('incomplete-session-files');
    payload.delete(file.key);
  }
  if(payload.size) throw Error('untracked-session-files');
  if (!fs.lstatSync(path.join(dir,'files')).isDirectory()) throw Error('missing-files-directory');
  return rows;
}

async function hashRows(dir,rows) {
  const hashes=[];
  for(const row of rows){
    const hash=createHash('sha256');
    for await(const chunk of fs.createReadStream(path.join(dir,row.name))) hash.update(chunk);
    hashes.push({...row,sha256:hash.digest('hex')});
  }
  return hashes;
}

function syncDirectory(dir) {
  if(process.platform==='win32') return;
  const fd=fs.openSync(dir,'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

async function verify(dir,index) {
  if(index.version!==1 || !Number.isFinite(index.archivedAt) || !Array.isArray(index.files)) throw Error('invalid-integrity-index');
  const info=manifest(dir);
  const actual=await hashRows(dir,contents(dir,info));
  if(JSON.stringify(actual)!==JSON.stringify(index.files)) throw Error('archive-integrity-failure');
  return {info,actual};
}

function emptySession(dir,info,rows) {
  return info.files.length===0 && rows.every(row=>row.name==='manifest.json') &&
    fs.readdirSync(dir).every(name=>['files','manifest.json',indexName,indexName+'.next'].includes(name));
}

function storedSessions(root) {
  return fs.readdirSync(root).filter(name=>idPattern.test(name));
}

function measureArchive(dir) {
  let bytes=0;
  const ids=storedSessions(dir);
  for (const id of ids) {
    const folder=path.join(dir,id);
    bytes+=tree(folder).reduce((sum,file)=>sum+file.size,0)+fs.lstatSync(path.join(folder,indexName)).size;
  }
  return {count:ids.length,bytes};
}

function removeEmptyStage(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw Error('unsafe-empty-stage');
  const list=fs.readdirSync(dir);
  if(list.some(name=>!['files','manifest.json',indexName].includes(name))) throw Error('unexpected-empty-stage-contents');
  if(list.includes('files')) fs.rmdirSync(path.join(dir,'files'));
  for(const name of ['manifest.json',indexName]) if(list.includes(name)) fs.unlinkSync(path.join(dir,name));
  fs.rmdirSync(dir);
}

async function rotate(root,dir,{activeId,now,hotMs,archiveMs,cap,room=()=>true,move=fs.renameSync,onMove=()=>{}}) {
  const result={archived:0,emptyRemoved:0,retainedPastDue:0,failed:0,skippedForCapacity:0};
  let archived=measureArchive(dir);
  // Only an empty, already verified archive ever enters the removal staging name.
  for (const name of fs.readdirSync(dir).filter(name=>/^\.empty-[a-f0-9]{32}$/.test(name))) {
    try { removeEmptyStage(path.join(dir,name)); } catch { result.failed++; }
  }
  for(const id of storedSessions(dir)){
    try {
      const folder=path.join(dir,id);
      const index=readSmall(path.join(folder,indexName),1024*1024);
      if(!Number.isFinite(index.archivedAt) || now-index.archivedAt<archiveMs) continue;
      const info=manifest(folder);
      const rows=contents(folder,info);
      if(!emptySession(folder,info,rows)) { result.retainedPastDue++; continue; }
      await verify(folder,index);
      const bytes=rows.reduce((sum,row)=>sum+row.size,0)+fs.lstatSync(path.join(folder,indexName)).size;
      const trash=path.join(dir,'.empty-'+id);
      fs.renameSync(folder,trash);
      syncDirectory(dir);
      removeEmptyStage(trash);
      archived.bytes-=bytes;
      result.emptyRemoved++;
    } catch { result.failed++; }
  }
  for(const id of storedSessions(root)){
    if(id===activeId()) continue;
    try {
      const origin=path.join(root,id);
      const info=manifest(origin);
      const ended=Date.parse(info.ended);
      const closingTime=Number.isFinite(ended)?ended:fs.statSync(path.join(origin,'manifest.json')).mtimeMs;
      if(now-closingTime<hotMs) continue;
      const rows=contents(origin,info);
      const index={version:1,archivedAt:now,classification:emptySession(origin,info,rows)?'empty':
        ['expired','open'].includes(info.state)?'interrupted':'closed',files:await hashRows(origin,rows)};
      const content=JSON.stringify(index);
      const bytes=rows.reduce((sum,row)=>sum+row.size,0)+Buffer.byteLength(content);
      if(archived.bytes+bytes>cap || !room(Buffer.byteLength(content)+4096)){ result.skippedForCapacity++; continue; }
      const integrity=path.join(origin,indexName);
      const temporary=integrity+'.next';
      // The receiver never writes closed sessions. Staging is recoverable after a crash.
      if(fs.existsSync(temporary)) fs.unlinkSync(temporary);
      fs.writeFileSync(temporary,content,{mode:0o600,flag:'wx'});
      fs.renameSync(temporary,integrity);
      const fd=fs.openSync(integrity,'r+');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      await verify(origin,index);
      for(const row of rows){
        const fd=fs.openSync(path.join(origin,row.name),'r+');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      }
      for(const name of ['files','reports']){
        const folder=path.join(origin,name);
        if(fs.existsSync(folder)) syncDirectory(folder);
      }
      syncDirectory(origin);
      const dest=path.join(dir,id);
      if (fs.existsSync(dest)) throw Error('archive-already-exists');
      if(id===activeId()) continue;
      move(origin,dest);
      onMove();
      result.archived++;
      archived.bytes+=bytes;
      syncDirectory(dir);
      syncDirectory(root);
    } catch { result.failed++; }
  }
  return {...result,archive:measureArchive(dir)};
}

async function restore(root,id,output) {
  if(!idPattern.test(id) || !path.isAbsolute(output)) throw Error('invalid-restore-arguments');
  const storage=fs.realpathSync(root);
  const base=path.join(fs.realpathSync(path.dirname(output)),path.basename(output));
  const relative=path.relative(storage,base);
  if(!relative || (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep)) || fs.existsSync(base))
    throw Error('restore-requires-new-external-directory');
  if(process.getuid){
    const stat=fs.statSync(path.dirname(base));
    if(stat.uid!==process.getuid() || (stat.mode & 0o077)) throw Error('restore-parent-must-be-private');
  }
  const storageStat=fs.lstatSync(storage);
  if(!storageStat.isDirectory() || (process.getuid && (storageStat.uid!==process.getuid() || (storageStat.mode & 0o077))) ||
      fs.readFileSync(path.join(storage,'.sever-commerceml'),'utf8')!=='CommerceML v1\n') throw Error('unsafe-storage');
  const lock=path.join(storage,'.running');
  fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  try {
    const folder=path.join(archiveRoot(storage),id);
    const index=readSmall(path.join(folder,indexName),1024*1024);
    await verify(folder,index);
    const space=fs.statfsSync(path.dirname(base));
    if(space.bavail*space.bsize<index.files.reduce((sum,row)=>sum+row.size,0)+16*MiB) throw Error('restore-disk-space');
    const stage=fs.mkdtempSync(path.join(path.dirname(base),'.restore-'));
    try {
      const target=path.join(stage,id);
      fs.cpSync(folder,target,{recursive:true,errorOnExist:true,force:false});
      await verify(target,index);
      if(fs.existsSync(base)) throw Error('restore-output-exists');
      fs.renameSync(stage,base);
      return path.join(base,id);
    } finally { fs.rmSync(stage,{recursive:true,force:true}); }
  } finally { fs.unlinkSync(lock); }
}

module.exports={archiveRoot,measureArchive,retentionSettings,rotate,restore,storedSessions};
if(require.main===module){
  const [command,root,id,output]=process.argv.slice(2);
  if(command!=='restore' || !root || !id || !output || process.argv.length!==6){
    console.error('Usage: node retention.cjs restore STORAGE SESSION_ID NEW_OUTPUT_DIRECTORY');
    process.exitCode=1;
  } else restore(root,id,output).then(()=>console.log('Archive verified and restored for analysis')).catch(()=>{
    console.error('Restore refused. Check integrity, the private output directory and that the receiver is stopped.');
    process.exitCode=1;
  });
}

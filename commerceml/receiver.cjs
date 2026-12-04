'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { archiveRoot, measureArchive, retentionSettings, rotate, storedSessions } = require('./retention.cjs');
const { validate, FILE_LIMIT } = require('./xml.cjs');

const defaults = { chunk: 1024 * 1024, file: FILE_LIMIT, session: 64 * 1024 * 1024,
  archive: 256 * 1024 * 1024, files: 256, sessions: 64, chunks: 4096, idle: 15 * 60 * 1000 };
const route = '/exchange';
const cookie = 'CMLSESSION';
const modes = new Set(['checkauth','init','file','import','complete']);
const digest = value => crypto.createHash('sha256').update(value).digest();
class ProtocolError extends Error {
  constructor(reason,status) {
    super(reason);
    this.status = status;
  }
}
const reject = (reason,status = 400) => { throw new ProtocolError(reason,status); };
const validName = name => typeof name === 'string' && name.length <= 192 &&
  name.split('/').every(part => /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,79}$/u.test(part)) &&
  /\.(xml|jpg|jpeg|png|webp)$/i.test(name);
function importedBatch(session) {
  const files = session.manifest.files;
  const xml = files.filter(file => /\.xml$/i.test(file.name));
  return session.pendingUploads.size === 0 && xml.length > 0 &&
    xml.every(file => file.imported) && !files.some(file => file.ambiguous);
}
function privateStorage(dir) {
  if (!path.isAbsolute(dir)) throw Error('absolute storage path required');
  fs.mkdirSync(dir, { recursive:true, mode:0o700 });
  const stat = fs.lstatSync(dir);
  const root = fs.realpathSync(dir);
  const parent = path.resolve(__dirname,'..');
  const project = fs.realpathSync(fs.existsSync(path.join(parent,'src','db.cjs')) ? parent : __dirname);
  if (!stat.isDirectory() || root === project || root.startsWith(project + path.sep) ||
    process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o077))) throw Error('private external storage required');
  const marker = path.join(root, '.sever-commerceml');
  if (!fs.existsSync(marker)) {
    if (fs.readdirSync(root).length) throw Error('new storage must be empty');
    fs.writeFileSync(marker, 'CommerceML v1\n', { flag:'wx', mode:0o600 });
  } else if (fs.readFileSync(marker, 'utf8') !== 'CommerceML v1\n') throw Error('storage marker invalid');
  return root;
}
async function body(req, limit, diagnostic) {
  const size = req.headers['content-length'];
  if (size !== undefined && Number(size) > limit) reject('chunk-limit', 413);
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn:false })) {
    diagnostic.bytes += chunk.length;
    if (diagnostic.bytes > limit) reject('chunk-limit', 413);
    chunks.push(chunk);
  }
  if (!req.complete || !diagnostic.bytes) reject('incomplete-chunk');
  return Buffer.concat(chunks, diagnostic.bytes);
}
const maxSessions = 512;
class SessionLimitError extends Error {
  constructor() {
    super('CML_MAX_SESSIONS must be a decimal integer from 1 to ' + maxSessions);
  }
}
function sessionLimitFromEnv(value) {
  if (value === undefined) return defaults.sessions;
  if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > maxSessions) throw new SessionLimitError();
  return Number(value);
}
function createReceiver({ storage, user, password, limits = {}, retention = null, now = Date.now, log = () => {}, statfs = fs.statfsSync }) {
  if (!user || /[:\r\n]/.test(user) || !password || password.length < 16) throw Error('technical credentials required');
  const cfg = { ...defaults, ...limits };
  if (!Number.isInteger(cfg.sessions) || cfg.sessions < 1 || cfg.sessions > maxSessions) throw new SessionLimitError();
  const root = privateStorage(storage);
  const lock = path.join(root, '.running');
  fs.writeFileSync(lock, String(process.pid), { flag:'wx', mode:0o600 });
  const expected = digest('Basic ' + Buffer.from(user + ':' + password).toString('base64'));
  let active, total = 0, count = 0, failures = [];
  let archive, archiveStats = {count:0,bytes:0};
  try {
    if (retention || fs.existsSync(path.join(root,'.archive'))) {
      archive = archiveRoot(root,Boolean(retention));
      archiveStats = measureArchive(archive);
    }
    const hot = storedSessions(root);
    for (const dir of fs.readdirSync(root)) {
      if (!dir.startsWith('.') && !hot.includes(dir)) throw Error('unexpected storage entry');
    }
    count = hot.length;
    for (const [location,ids] of [[root,hot],...(archive ? [[archive,storedSessions(archive)]] : [])]) {
      for (const id of ids) {
        const files = path.join(location,id,'files');
        if(!fs.lstatSync(path.dirname(files)).isDirectory() || !fs.lstatSync(files).isDirectory()) throw Error('unsafe session directory');
        for (const f of fs.readdirSync(files)) total += fs.lstatSync(path.join(files,f)).size;
      }
    }
  } catch (e) { fs.unlinkSync(lock); throw e; }
  const free = () => {
    const {bavail,bsize} = statfs(root);
    return bavail*bsize;
  };
  const requireSpace = bytes => {
    if (retention && free() < retention.minFreeBytes + bytes) reject('disk-space-limit',507);
  };
  const save = s => {
    const tmp = path.join(s.dir,'manifest.next');
    fs.writeFileSync(tmp, JSON.stringify(s.manifest), { mode:0o600 });
    fs.renameSync(tmp, path.join(s.dir,'manifest.json'));
  };
  const expire = () => {
    if (!active || active.busy || now()-active.last<cfg.idle) return;
    if (active.manifest.state==='open') {
      save({ ...active, manifest:{ ...active.manifest, state:'expired', ended:new Date(now()).toISOString() } });
    }
    active = null;
  };
  let rotation;
  function rotateStorage() {
    if (rotation || !retention) return rotation;
    rotation = (async()=>{
      try {
        expire();
        const result = await rotate(root,archive,{activeId:()=>active?.manifest.id,now:now(),
          hotMs:retention.hotMs,archiveMs:retention.archiveMs,cap:cfg.archive,
          room:bytes=>free()>=retention.minFreeBytes+bytes,onMove:()=>count--});
        archiveStats = result.archive;
        const freeBytes = free();
        log({type:'rotation',time:new Date(now()).toISOString(),active:active?.manifest.state==='open'?1:0,
          hot:count,closed:count-(active?.manifest.state==='open'?1:0),archived:archiveStats.count,
          payloadBytes:total,archiveBytes:archiveStats.bytes,freeBytes,result,
          warning:result.failed>0 || result.skippedForCapacity>0 || count>=cfg.sessions*0.8 ||
            total>=cfg.archive*0.8 || archiveStats.bytes>=cfg.archive*0.8 || freeBytes<retention.minFreeBytes*2});
      } catch {
        log({type:'rotation',time:new Date(now()).toISOString(),error:'rotation-failed'});
      }
    })().finally(()=>{ rotation=undefined; });
    return rotation;
  }
  const newSession = (replaced, state) => {
    requireSpace(4096);
    if (count >= cfg.sessions || total >= cfg.archive || archiveStats.bytes >= cfg.archive) reject('archive-limit',507);
    const id = crypto.randomBytes(16).toString('hex');
    const dir = path.join(root,id);
    fs.mkdirSync(dir, { mode:0o700 });
    try {
      fs.mkdirSync(path.join(dir,'files'), { mode:0o700 });
      const time = now();
      const session = { dir, token:crypto.randomBytes(32).toString('hex'), last:time, busy:false, bytes:0, chunks:0, seenChunks:new Map(),
        readyForNext:false, pendingUploads:new Set(),
        manifest:{ id, created:new Date(time).toISOString(), state:'open', initialized:false, files:[] } };
      save(session);
      if (replaced) {
        save({ ...replaced, manifest:{ ...replaced.manifest, state, ended:new Date(time).toISOString() } });
      }
      count++;
      return session;
    } catch (error) {
      fs.rmSync(dir,{recursive:true,force:true});
      throw error;
    }
  };
  const server = http.createServer({ maxHeaderSize:8192, requestTimeout:45000, headersTimeout:10000, connectionsCheckingInterval:5000 }, async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const answer = (code, msg) => { res.writeHead(code); res.end(msg + '\n'); };
    const diagnostic = { mode:'unknown', reason:null, bytes:0 };
    res.once('close', () => log({
      time:new Date(now()).toISOString(),
      mode:diagnostic.mode,
      status:res.headersSent ? res.statusCode : null,
      reason:res.writableFinished ? diagnostic.reason : 'connection-closed',
      bytes:diagnostic.bytes,
    }));
    let held;
    try {
      const url = new URL(req.url,'http://localhost');
      const mode = url.searchParams.get('mode');
      if (modes.has(mode)) diagnostic.mode = mode;
      if (url.pathname !== route || url.searchParams.get('type') !== 'catalog') reject('catalog-only',404);
      if (req.method !== (mode === 'file' ? 'POST' : 'GET')) reject('method',405);
      expire();
      if (mode === 'checkauth') {
        failures = failures.filter(t => t > now() - 60000);
        if (failures.length >= 10) { res.setHeader('Retry-After','60'); reject('try-later',429); }
        if (!crypto.timingSafeEqual(digest(req.headers.authorization || ''),expected)) {
          failures.push(now());
          res.setHeader('WWW-Authenticate','Basic realm="CommerceML"');
          reject('authentication',401);
        }
        if (active?.busy) reject('exchange-active',409);
        const replaced = active?.manifest.state === 'open' ? active : null;
        let state;
        if (replaced) {
          if (replaced.readyForNext && importedBatch(replaced)) {
            state = 'rotated-after-import';
          } else if (!replaced.manifest.files.length && !replaced.bytes && !replaced.pendingUploads.size) {
            state = 'superseded';
          } else {
            reject('exchange-active',409);
          }
        }
        active = newSession(replaced,state);
        if (state) diagnostic.reason = state === 'superseded' ? 'empty-session-replaced' : 'imported-session-closed';
        return answer(200,'success\n' + cookie + '\n' + active.token);
      }
      const ticket = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(cookie + '='))?.slice(cookie.length + 1);
      if (!active || !ticket || !crypto.timingSafeEqual(digest(ticket),digest(active.token))) reject('authentication',401);
      if (active.busy) reject('request-active',409);
      held = active;
      held.busy = true;
      const m = held.manifest;
      if (m.state === 'complete' && mode !== 'complete') reject('already-complete',409);
      if (mode === 'init') {
        m.initialized = true;
        save(held);
        return answer(200,'zip=no\nfile_limit=' + cfg.chunk);
      }
      if (!m.initialized) reject('init-required',409);
      if (mode === 'complete') {
        if (!importedBatch(held)) reject('pending-xml',409);
        m.state = 'complete';
        m.ended = new Date(now()).toISOString();
        save(held);
        return answer(200,'success');
      }
      if (!['file','import'].includes(mode)) reject('unsupported-mode',400);
      const name = url.searchParams.get('filename');
      if (!validName(name)) reject('invalid-filename');
      const key = digest(name).toString('hex');
      const target = path.join(held.dir,'files',key);
      let file = m.files.find(f => f.name === name);
      if (mode === 'import') {
        if (!file || !/\.xml$/i.test(name) || file.ambiguous || held.pendingUploads.has(name)) reject('xml-not-ready');
        if (!file.imported) {
          if (file.failedAtBytes === file.size || !await validate(target)) {
            file.failedAtBytes = file.size;
            save(held);
            reject('xml-invalid-or-limit',422);
          }
          delete file.failedAtBytes;
          file.imported = true;
          save(held);
        }
        held.readyForNext = importedBatch(held);
        return answer(200,'success');
      }
      if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') reject('no-compression',415);
      if (held.chunks >= cfg.chunks ||
          new Set([...held.pendingUploads, ...m.files.map(f => f.name), name]).size > cfg.files) reject('exchange-limit',413);
      // A broken POST may be the start of the next file even if it committed no bytes.
      if (!file?.imported) held.pendingUploads.add(name);
      const acceptChunk = () => {
        held.pendingUploads.delete(name);
        return answer(200,'success');
      };
      const data = await body(req,cfg.chunk,diagnostic);
      const hash = digest(data).toString('hex');
      if (file?.imported) {
        if (file.size === data.length && held.seenChunks.get(key)?.has(hash)) return acceptChunk();
        reject('file-sealed',409);
      }
      if (file?.ambiguous) reject('restart-exchange',409);
      if (held.seenChunks.get(key)?.has(hash)) {
        // Appending a second complete XML document could never form one valid file.
        if (file.size === data.length && /\.xml$/i.test(name)) {
          if (file.wholeDocument === undefined) file.wholeDocument = await validate(target);
          if (file.wholeDocument) return acceptChunk();
        }
        file.ambiguous = true;
        save(held);
        reject('ambiguous-chunk-restart',409);
      }
      if ((file?.size || 0) + data.length > cfg.file || held.bytes + data.length > cfg.session || total + data.length > cfg.archive) reject('size-limit',413);
      requireSpace(data.length + 4096);
      const oldSize = file?.size || 0;
      const fd = fs.openSync(target, file ? 'a' : 'wx', 0o600);
      try {
        fs.writeFileSync(fd,data);
      } catch (e) {
        fs.ftruncateSync(fd,oldSize);
        throw e;
      } finally { fs.closeSync(fd); }
      if (!file) { file = { name, key, size:0, imported:false }; m.files.push(file); }
      if (!held.seenChunks.has(key)) held.seenChunks.set(key,new Set());
      held.seenChunks.get(key).add(hash);
      delete file.wholeDocument;
      file.size += data.length;
      total += data.length;
      held.bytes += data.length;
      held.chunks++;
      held.readyForNext = false;
      save(held);
      acceptChunk();
    } catch (e) {
      diagnostic.reason = e instanceof ProtocolError ? e.message : 'storage-or-service-error';
      if (!res.headersSent && !res.destroyed) {
        res.setHeader('Connection','close');
        answer(e instanceof ProtocolError ? e.status : 500,'failure\n' + diagnostic.reason);
      }
    } finally {
      if (held) { held.last = now(); held.busy = false; }
    }
  });
  server.maxConnections = 12;
  server.setTimeout(45000, socket => socket.destroy());
  server.rotateStorage = rotateStorage;
  const timer = retention ? setInterval(rotateStorage,retention.intervalMs) : null;
  timer?.unref();
  server.once('close', () => {
    clearInterval(timer);
    if (rotation) rotation.finally(()=>fs.unlinkSync(lock));
    else fs.unlinkSync(lock);
  });
  return server;
}
module.exports = { createReceiver, validName, sessionLimitFromEnv };
if (require.main === module) {
  try {
    const sessions = sessionLimitFromEnv(process.env.CML_MAX_SESSIONS);
    const configPath = process.env.CML_CONFIG;
    const stat = fs.lstatSync(configPath);
    if (!stat.isFile() || process.platform !== 'win32' && (stat.mode & 0o077 || stat.uid !== process.getuid())) throw Error();
    const config = JSON.parse(fs.readFileSync(configPath,'utf8'));
    const server = createReceiver({ storage:config.storage, user:config.user, password:config.password, limits:{ sessions }, retention:retentionSettings(process.env), log:event => console.log(JSON.stringify(event)) });
    server.on('error', () => { console.error('Receiver could not listen; check port and storage lock.'); process.exitCode = 1; });
    server.listen(18732,'127.0.0.1',() => console.log('CommerceML listening on 127.0.0.1:18732/exchange (session limit: ' + sessions + ')'));
    for (const sig of ['SIGINT','SIGTERM']) process.once(sig, () => server.close());
  } catch (error) {
    console.error(error instanceof SessionLimitError ? error.message : 'Check private config, credentials, storage permissions and lock.');
    process.exitCode = 1;
  }
}

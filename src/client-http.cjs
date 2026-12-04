'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { load, revision } = require('./db.cjs');
const { readOverrides, adminRevision } = require('./admin-overrides.cjs');
const { validAuth } = require('./admin-auth.cjs');
const { catalogView, readJson } = require('./admin-api.cjs');
const { clientCatalog } = require('./client-catalog.cjs');
const { authorizeRequest } = require('./request-security.cjs');
const { createServer } = require('./server.cjs');

const catalogPath = '/api/catalog/v1/catalog';
const images = /^\/api\/catalog\/v1\/photos\/(g[a-f0-9]{64})$/;
const pages = new Set(['/','/index.html','/preview','/preview/','/preview/index.html']);
const assets = new Set(['/preview/category-order.js','/preview/category-art.css']);

async function createStaffServer({db, auth, source, admin, proxy}) {
  if (!validAuth(auth,db)) throw Error('A staff session provider for this SQLite database is required');
  const rules = JSON.parse(await fs.readFile(path.join(source,'preview/overrides.json'),'utf8'));
  const current = () => revision(db) + ':' + adminRevision(db);
  const loginPage = await fs.readFile(path.join(__dirname,'../source/catalog-login.html'));
  const loginScript = await fs.readFile(path.join(__dirname,'../source/catalog-login.js'));
  const readView = admin?.clientView || (() => catalogView(load(db),readOverrides(db),rules));
  const photo = db.prepare('SELECT contents FROM admin_photo_group JOIN admin_photo_blob USING(digest) WHERE id=? AND digest=?');
  let cached;
  function snapshot() {
    const version = current();
    if (cached?.version === version) return cached;
    const view = readView();
    const { data, photos } = clientCatalog(view,rules);
    const body = Buffer.from(JSON.stringify(data));
    const gz = gzipSync(body,{level:1});
    if (view.version !== version || current() !== version) throw Error('Catalog changed during read');
    cached = {version,body,gz,photos,etag:'W/"' + createHash('sha256').update(body).digest('hex') + '"'};
    return cached;
  }
  async function handle(req,res) {
    const send = (status,body,headers={}) => {
      res.writeHead(status,{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer',...headers});
      res.end(req.method==='HEAD' ? undefined : body);
      return true;
    };
    let url;
    try { url = new URL(req.url,'http://localhost'); } catch { return send(400); }
    const p = url.pathname;
    const context = authorizeRequest(req,proxy);
    if (!context || (req.headers['sec-fetch-site']==='cross-site' &&
        !((pages.has(p) || p==='/catalog/login') && req.headers['sec-fetch-mode']==='navigate'))) return send(403);
    const adminPath = p==='/admin' || p.startsWith('/admin/') || p.startsWith('/api/admin/');
    if (context.surface==='admin') {
      if (p==='/' && req.method==='GET') return send(303,undefined,{Location:'/admin/'});
      return admin && adminPath ? admin(req,res) : send(404);
    }
    if (adminPath) {
      if (context.surface!=='local') return send(404);
      if (p==='/admin/login' && url.searchParams.get('next')==='catalog') return send(303,undefined,{Location:'/catalog/login'});
      return admin ? admin(req,res) : send(404);
    }
    const localFallback = context.surface==='local';
    if (p==='/catalog/login' || p==='/catalog/login.js') {
      if (!['GET','HEAD'].includes(req.method)) return send(405);
      if (p.endsWith('.js')) return send(200,loginScript,{'Content-Type':'text/javascript; charset=utf-8'});
      try {
        auth.requireCatalog(req.headers,localFallback);
        return send(303,undefined,{Location:'/preview/'});
      } catch (e) {
        if (e.status!==401) return send(e.status===403 ? 403 : 503);
      }
      return send(200,loginPage,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'"});
    }
    if (p==='/api/catalog/v1/login' || p==='/api/catalog/v1/logout') {
      if (req.method!=='POST') return send(405,undefined,{Allow:'POST'});
      if (req.headers.origin!==context.origin) return send(403);
      try {
        if (p.endsWith('/logout')) return send(204,undefined,{'Set-Cookie':auth.logout(req,true)});
        const sessionCookie = await auth.login(await readJson(req,2048),req,true);
        return send(204,undefined,{'Set-Cookie':sessionCookie});
      } catch (e) {
        const status = e.status || 503;
        return send(status,JSON.stringify({error:e.status ? e.message : 'Вход временно недоступен.',retryAt:e.retryAt,serverTime:e.serverTime}),
          {'Content-Type':'application/json; charset=utf-8'});
      }
    }
    const image = images.exec(p);
    if (!pages.has(p) && !assets.has(p) && !image && ![catalogPath,'/data.json','/health'].includes(p)) return send(404);
    if (!['GET','HEAD'].includes(req.method)) return send(405,undefined,{Allow:'GET, HEAD'});
    try {
      auth.requireCatalog(req.headers,localFallback);
    } catch (error) {
      if (error.status===401 && pages.has(p)) return send(303,undefined,{Location:'/catalog/login'});
      return send([401,403].includes(error.status) ? error.status : 503);
    }
    if (['/','/preview','/index.html'].includes(p)) return send(302,undefined,{Location:'/preview/'});
    if (pages.has(p) || assets.has(p)) return false; // allowlisted shell and style served by core
    try {
      const c = snapshot();
      if (p==='/health') return send(200,'ok');
      const headers = {'Cache-Control':'private, no-cache, must-revalidate','Vary':'Cookie, Accept-Encoding'};
      if (image) {
        const digest = c.photos.get(image[1]);
        if (!digest || url.searchParams.get('v')!==digest) return send(404);
        headers.ETag = '"' + digest + '"';
        if (req.headers['if-none-match']===headers.ETag) return send(304,undefined,headers);
        const row = photo.get(image[1],digest);
        if (!row || current()!==c.version) return send(404);
        return send(200,row.contents,{...headers,'Content-Type':'image/webp','Content-Length':row.contents.length});
      }
      headers.ETag = c.etag;
      if (req.headers['if-none-match']===c.etag) return send(304,undefined,headers);
      const gzip = /(?:^|,)\s*gzip\s*(?:;\s*q=(?!0(?:\.0*)?(?:\s|,|$))[\d.]+)?\s*(?:,|$)/i.test(req.headers['accept-encoding']||'');
      if (gzip) headers['Content-Encoding']='gzip';
      const body = gzip ? c.gz : c.body;
      return send(200,body,{...headers,'Content-Type':'application/json; charset=utf-8','Content-Length':body.length});
    } catch { return send(503); }
  }
  return createServer({source,admin:handle});
}
module.exports = { createStaffServer };

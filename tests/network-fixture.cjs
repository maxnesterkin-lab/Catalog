'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const { open,migrate,save } = require('../src/db.cjs');
const { migrateAdmin } = require('../src/admin-overrides.cjs');
const { migrateAccess } = require('../src/admin-access.cjs');
const { createAuth,manageLocalAdministrator } = require('../src/admin-auth.cjs');
const { createAdminHandler } = require('../src/admin-api.cjs');
const { createStaffServer } = require('../src/client-http.cjs');
const { proxyPolicy } = require('../src/request-security.cjs');

const source = path.resolve(__dirname,'../source');
const sample = require('./private-fixture.cjs').data;

async function listen(server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}

async function provision(t,{caddy=false,local=false}={}) {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'sever-network-'));
  const serverKey=randomBytes(32).toString('hex');
  const password=randomBytes(20).toString('hex');
  let edge,server,db;
  t.after(async()=>{
    if(edge && edge.exitCode===null && !edge.signalCode){
      const ended=once(edge,'exit');
      edge.kill();
      await ended;
    }
    if(server?.listening){
      const ended=once(server,'close');
      server.close();
      server.closeAllConnections();
      await ended;
    }
    db?.close();
    await fs.rm(temp,{recursive:true,force:true});
  });
  const free = net.createServer();
  const edgePort = await listen(free);
  await new Promise(resolve=>free.close(resolve));
  const catalog='https://catalog.sever.test:'+edgePort;
  const admin='https://admin.sever.test:'+edgePort;
  const env={SEVER_PROXY_MODE:'caddy',SEVER_CATALOG_ORIGIN:catalog,SEVER_ADMIN_ORIGIN:admin,SEVER_PROXY_KEY:serverKey};
  db=open(path.join(temp,'catalog.sqlite'));
  const first = sample.categories[0];
  const group = first.items[0];
  const id = group.flavors[0].id;
  const item = {...group.flavors[0],stockQuantities:[5,...Array(10).fill(0)],stockStatus:['available',...Array(10).fill('zero')],stores:[0]};
  migrate(db);
  save(db,{...sample,categories:[{...first,items:[{...group,flavors:[item]}]}]});
  migrateAdmin(db);
  migrateAccess(db);
  await manageLocalAdministrator(db,'init',{login:'owner',displayName:'Тест',password});
  const auth=createAuth(db);
  const adminHandler=await createAdminHandler({db,source,auth,writable:true,directory:path.resolve(__dirname,'../admin')});
  server=await createStaffServer({db,source,auth,admin:adminHandler,proxy:local ? null : proxyPolicy(env)});
  const backend=await listen(server);
  const direct='http://127.0.0.1:'+backend;
  const trusted = site => ({
    Host:new URL(site).host,'X-Sever-Proxy-Key':serverKey,'X-Sever-Peer':'192.0.2.10',
  });
  let ca;
  if(caddy) {
    const cert=path.join(temp,'cert.pem'), key=path.join(temp,'key.pem');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=catalog.sever.test',
      '-addext','subjectAltName=DNS:catalog.sever.test,DNS:admin.sever.test','-keyout',key,'-out',cert],{stdio:'ignore'});
    ca=await fs.readFile(cert);
    const template=await fs.readFile(path.join(__dirname,'../deploy/caddy/sever-v02.caddy'),'utf8');
    const config='{\n admin off\n auto_https disable_redirects\n}\n'+template.replaceAll('127.0.0.1:8766','127.0.0.1:'+backend)
      .replace(/^(\{\$SEVER_(?:CATALOG|ADMIN)_ORIGIN\} \{)$/gm,'$1\n    bind 127.0.0.1\n    tls '+cert+' '+key);
    const cf=path.join(temp,'Caddyfile');
    await fs.writeFile(cf,config,{mode:0o600});
    const edgeEnv={...process.env,...env,XDG_DATA_HOME:path.join(temp,'data'),XDG_CONFIG_HOME:path.join(temp,'config')};
    edge=spawn(process.env.CADDY_PATH,['run','--config',cf,'--adapter','caddyfile'],{env:edgeEnv,stdio:['ignore','ignore','pipe']});
    await new Promise((resolve,reject)=>{
      edge.once('error',reject);edge.once('exit',code=>reject(Error('Caddy exit '+code)));
      edge.stderr.on('data',data=>{if(String(data).includes('serving initial configuration'))resolve()});
    });
  }
  return {db,catalog,admin,backend,direct,trusted,password,id,ca,temp};
}

function directRequest(f,site,endpoint,{method='GET',headers={},body,via=true}={}) {
  return new Promise((resolve,reject)=>{
    const req=http.request(f.direct+endpoint,{method,headers:{...(via?f.trusted(site):{}),...headers}},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
      res.on('error',reject);
    });
    req.on('error',reject);
    req.end(body);
  });
}

function loginBody(password, login='owner') {
  return JSON.stringify({login,password});
}

function sessionCookie(response,name) {
  assert.equal(response.headers['set-cookie'].length,1);
  const [cookie]=response.headers['set-cookie'];
  assert.match(cookie,/; Path=\/; HttpOnly; SameSite=Strict; Secure$/);
  assert.ok(cookie.startsWith('__Host-sever_'+name+'_session='));
  return cookie.split(';')[0];
}

module.exports={provision,directRequest,loginBody,sessionCookie};

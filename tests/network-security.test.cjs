'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {proxyPolicy}=require('../src/request-security.cjs');
const {provision,directRequest,loginBody,sessionCookie}=require('./network-fixture.cjs');

const login='/api/catalog/v1/login', logout='/api/catalog/v1/logout', data='/api/catalog/v1/catalog';
const adminLogin='/api/admin/v1/auth/login', adminSession='/api/admin/v1/auth/session';
const post=(site,body,headers={})=>({method:'POST',headers:{Origin:site,'Content-Type':'application/json',...headers},body});

test('proxy startup requires distinct HTTPS DNS names and a valid key',()=>{
  const seed={SEVER_PROXY_MODE:'caddy',SEVER_CATALOG_ORIGIN:'https://catalog.example',SEVER_ADMIN_ORIGIN:'https://admin.example'};
  assert.equal(proxyPolicy({}),null);
  assert.throws(()=>proxyPolicy(seed),/key/);
  const config={...seed,SEVER_PROXY_KEY:'a'.repeat(64)};
  assert.throws(()=>proxyPolicy({...config,SEVER_ADMIN_ORIGIN:'http://admin.example'}),/HTTPS/);
  assert.throws(()=>proxyPolicy({...config,SEVER_ADMIN_ORIGIN:'https://catalog.example:4433'}),/different DNS/);
  assert.throws(()=>proxyPolicy({...config,SEVER_PROXY_MODE:'unknown'}),/Unknown/);
});

test('HTTPS proxy boundary validates peer, exact Host and Origin before handling data or sessions',async t=>{
  const f=await provision(t);
  const call=(p,o)=>directRequest(f,f.catalog,p,o);
  for(const options of [
    {via:false},{via:false,headers:{Host:new URL(f.catalog).host,'X-Forwarded-Proto':'https'}},
    {headers:{'X-Sever-Proxy-Key':'0'.repeat(64)}},{headers:{'X-Sever-Peer':'192.0.2.1, 192.0.2.2'}},
    {headers:{Host:'other.example'}},
    {headers:{Origin:f.admin}},{headers:{Origin:[f.catalog,f.catalog]}},
  ]) assert.equal((await call(data,options)).status,403);
  assert.equal((await call(data)).status,401);
  assert.equal((await call(login,{method:'POST',body:loginBody(f.password)})).status,403);
  assert.equal((await call(login,post(f.catalog,loginBody(f.password),{'Sec-Fetch-Site':'cross-site'}))).status,403);
  const signed=await call(login,post(f.catalog,loginBody(f.password),{
    'X-Forwarded-For':'198.51.100.10','X-Forwarded-Proto':'http','Forwarded':'for=198.51.100.11',
  }));
  assert.equal(signed.status,204);
  const catalogCookie=sessionCookie(signed,'catalog');
  const stored=f.db.prepare('SELECT scope FROM admin_login_limit').all().map(row=>row.scope);
  assert.ok(stored.includes('peer:192.0.2.10'));
  assert.ok(stored.every(scope=>!scope.includes('198.51.100')));
  const adminResponse=await directRequest(f,f.admin,adminLogin,post(f.admin,loginBody(f.password)));
  const adminCookie=sessionCookie(adminResponse,'admin');
  assert.equal((await call(data,{headers:{Cookie:adminCookie}})).status,401);
  assert.equal((await directRequest(f,f.admin,adminSession,{headers:{Cookie:catalogCookie}})).status,401);
  assert.equal((await directRequest(f,f.admin,adminSession,{headers:{Cookie:catalogCookie.replace('_catalog_','_admin_')}})).status,401);
  assert.equal((await directRequest(f,f.admin,data,{headers:{Cookie:adminCookie}})).status,404);
  assert.equal((await call(adminSession,{headers:{Cookie:adminCookie}})).status,404);
  const catalog=await call('/data.json',{headers:{Cookie:catalogCookie}});
  assert.equal(catalog.status,200);
  assert.doesNotMatch(catalog.body,/stockQuantities|negativeBalances|stockStatus|password|quantity/i);
  for(const p of ['/catalog.sqlite','/catalog.sqlite-wal','/catalog.sqlite-shm','/var/catalog.sqlite','/backups/daily/catalog.sqlite',
    '/source/data.json','/preview/overrides.json','/.env','/deploy/systemd/network.conf','/commerceml/import.xml','/exchange?type=catalog','/catalog/group-photos/g'+'a'.repeat(64)]) {
    assert.equal((await call(p,{headers:{Cookie:catalogCookie}})).status,404);
    assert.equal((await directRequest(f,f.admin,p,{headers:{Cookie:adminCookie}})).status,404);
  }
  assert.equal((await call(logout,post(f.admin,undefined,{Cookie:catalogCookie}))).status,403);
  assert.equal((await call(logout,{headers:{Cookie:catalogCookie}})).status,405);
  const out=await call(logout,post(f.catalog,undefined,{Cookie:catalogCookie}));
  assert.equal(out.status,204);
  assert.match(out.headers['set-cookie'][0],/^__Host-sever_catalog_session=; .*Secure; Max-Age=0$/);
  assert.equal((await call(data,{headers:{Cookie:catalogCookie}})).status,401);
  assert.equal((await directRequest(f,f.admin,adminSession,{headers:{Cookie:adminCookie}})).status,200);
});

test('local catalog logout suppresses local admin fallback without revoking admin',async t=>{
  const f=await provision(t,{local:true});
  const call=(p,o)=>directRequest(f,f.direct,p,{...o,via:false});
  const admin=await call(adminLogin,post(f.direct,loginBody(f.password)));
  const adminCookie=admin.headers['set-cookie'][0].split(';')[0];
  assert.doesNotMatch(admin.headers['set-cookie'][0],/Secure|__Host/);
  assert.equal((await call(data,{headers:{Cookie:adminCookie}})).status,200);
  const out=await call(logout,post(f.direct,undefined,{Cookie:adminCookie}));
  const marker=out.headers['set-cookie'].find(value=>value.startsWith('sever_catalog_signed_out')).split(';')[0];
  const headers={Cookie:adminCookie+'; '+marker};
  assert.equal((await call(data,{headers})).status,401);
  assert.equal((await call(adminSession,{headers})).status,200);
  assert.equal((await call(login,post(f.direct,loginBody(f.password),headers))).status,204);
});

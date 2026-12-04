'use strict';

const assert=require('node:assert/strict');
const https=require('node:https');
const {test}=require('node:test');
const {createHash,X509Certificate}=require('node:crypto');
const {chromium}=require('playwright');
const {provision,loginBody,sessionCookie}=require('./network-fixture.cjs');

const catalogLogin='/api/catalog/v1/login';
const catalogData='/api/catalog/v1/catalog';
const adminLogin='/api/admin/v1/auth/login';
const adminSession='/api/admin/v1/auth/session';

function request(f,site,endpoint,{method='GET',headers={},body,localAddress}={}){
  return new Promise((resolve,reject)=>{
    const req=https.request(site+endpoint,{method,headers,ca:f.ca,localAddress,
      lookup(_host,options,done){done(null,options.all?[{address:'127.0.0.1',family:4}]:'127.0.0.1',4);}
    },res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('error',reject);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
    });
    req.on('error',reject);
    req.end(body);
  });
}

test('actual Caddy HTTPS authenticates, overwrites client headers and applies shared login limits',{
  skip:!process.env.CADDY_PATH,timeout:30000,
},async t=>{
  const f=await provision(t,{caddy:true});
  const get=(endpoint,headers)=>request(f,f.catalog,endpoint,{headers});
  const post=(site,endpoint,body,headers={})=>request(f,site,endpoint,{
    method:'POST',headers:{Origin:site,'Content-Type':'application/json',...headers},body,
  });
  assert.equal((await get(catalogData)).status,401);
  assert.equal((await request(f,f.catalog,catalogData,{localAddress:'127.0.0.2'})).status,403);
  const a=await post(f.admin,adminLogin,loginBody(f.password));
  assert.equal(a.status,200);
  const adminCookie=sessionCookie(a,'admin');
  const signed=await post(f.catalog,catalogLogin,loginBody(f.password),{
    'X-Sever-Peer':'192.0.2.7','X-Sever-Proxy-Key':'0'.repeat(64),
    'X-Forwarded-For':'192.0.2.9','X-Forwarded-Proto':'http','Forwarded':'for=192.0.2.11',
  });
  assert.equal(signed.status,204);
  const catalogCookie=sessionCookie(signed,'catalog');
  assert.equal((await get(catalogData,{Cookie:catalogCookie})).status,200);
  assert.equal((await request(f,f.admin,adminSession,{headers:{Cookie:catalogCookie}})).status,401);
  const scopes=f.db.prepare('SELECT scope FROM admin_login_limit ORDER BY scope').all().map(row=>row.scope);
  assert.deepEqual(scopes,['peer:127.0.0.1','server']);
  for(let i=0;i<5;i++){
    const attempt=await post(f.catalog,catalogLogin,loginBody('incorrect attempt password','absent'),{'X-Sever-Peer':'192.0.2.'+(20+i)});
    assert.equal(attempt.status,401);
  }
  const locked=await post(f.admin,adminLogin,loginBody('incorrect attempt password','absent'));
  assert.equal(locked.status,429);
  assert.ok(JSON.parse(locked.body).retryAt>JSON.parse(locked.body).serverTime);
  assert.equal((await post(f.catalog,'/api/catalog/v1/logout',undefined,{Cookie:catalogCookie,Origin:f.admin})).status,403);
  assert.equal((await post(f.catalog,'/api/catalog/v1/logout',undefined,{Cookie:catalogCookie})).status,204);
  assert.equal((await get(catalogData,{Cookie:catalogCookie})).status,401);
  assert.equal((await request(f,f.admin,adminSession,{headers:{Cookie:adminCookie}})).status,200);
});

test('Chromium uses independent secure cookies, 18+ and logout through Caddy',{
  skip:!process.env.CADDY_PATH,timeout:40000,
},async t=>{
  const f=await provision(t,{caddy:true});
  const cert=new X509Certificate(f.ca);
  const spki=createHash('sha256').update(cert.publicKey.export({type:'spki',format:'der'})).digest('base64');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:[
    '--host-resolver-rules=MAP *.sever.test 127.0.0.1','--no-proxy-server','--ignore-certificate-errors-spki-list='+spki,
  ]});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.route('**/*',route=>{
      const origin=new URL(route.request().url()).origin;
      if(origin===f.catalog || origin===f.admin) return route.continue();
      if(origin==='https://telegram.org') return route.fulfill({body:'',contentType:'text/javascript'});
      return route.abort();
    });
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    const signIn=async()=>{
      await page.locator('#login-name').fill('owner');
      await page.locator('#login-password').fill(f.password);
      await page.locator('#login-form button[type=submit]').click();
    };
    await page.goto(f.admin+'/admin/login');
    await signIn();
    await page.waitForURL(f.admin+'/admin/');
    await page.goto(f.catalog+'/preview/');
    await page.waitForURL(f.catalog+'/catalog/login');
    await signIn();
    await page.waitForURL(f.catalog+'/preview/');
    const confirmation=page.getByRole('button',{name:'Мне есть 18 лет',exact:true});
    await confirmation.click();
    await page.locator('#global-search').waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const cookies=await context.cookies();
    assert.ok(cookies.some(c=>c.name==='__Host-sever_catalog_session' && c.domain==='catalog.sever.test' && c.secure && c.httpOnly && c.sameSite==='Strict'));
    assert.ok(cookies.some(c=>c.name==='__Host-sever_admin_session' && c.domain==='admin.sever.test' && c.secure && c.httpOnly && c.sameSite==='Strict'));
    await page.getByRole('button',{name:'Выйти',exact:true}).click();
    await page.waitForURL(f.catalog+'/catalog/login');
    assert.equal(await page.evaluate(async url=>(await fetch(url)).status,catalogData),401);
    await page.goto(f.admin+'/admin/');
    assert.equal(await page.evaluate(async url=>(await fetch(url)).status,adminSession),200);
    await page.goto(f.catalog+'/catalog/login');
    await signIn();
    await page.waitForURL(f.catalog+'/preview/');
    await confirmation.waitFor();
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {randomBytes} = require('node:crypto');
const {execFile,spawn} = require('node:child_process');
const {promisify} = require('node:util');
const {once} = require('node:events');
const {chromium} = require('playwright');
const {open,load} = require('../src/db.cjs');
const {migrateAdmin} = require('../src/admin-overrides.cjs');
const {migrateAccess} = require('../src/admin-access.cjs');
const {manageLocalAdministrator} = require('../src/admin-auth.cjs');

const {file: snapshotFile} = require('./private-fixture.cjs');
const root = path.resolve(__dirname,'..');
test('local catalog and Telegram lifecycle in Chromium on desktop and mobile', {timeout:120000}, async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'client-browser-'));
  const file=path.join(temp,'catalog.sqlite'), pass=randomBytes(24).toString('hex');
  const denied=path.join(temp,'outbound');
  const guard=path.join(temp,'offline.cjs');
  await fs.writeFile(guard,`require('node:net').Socket.prototype.connect=function(){require('node:fs').writeFileSync(process.env.TEST_DENIED,'attempt');throw Error('Offline test');};`);
  const env={...process.env,SQLITE_PATH:file,CATALOG_IMPORT_PATH:snapshotFile,SOURCE_DIR:path.join(root,'source'),PORT:'0',HOST:'127.0.0.1',SEVER_MANUAL_SYNC:'0',TEST_DENIED:denied};
  const run=(...args)=>promisify(execFile)(process.execPath,['--require',guard,...args],{env,cwd:root});
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  await run('src/cli.cjs','import');
  const db=open(file);
  migrateAdmin(db);migrateAccess(db);
  await manageLocalAdministrator(db,'init',{login:'browser',displayName:'Тестовый сотрудник',password:pass});
  for(const [table,n] of [['catalog_product',6114],['catalog_store',11],['catalog_stock',67254]]) {
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,n);
  }
  const sample = load(db).data.categories.flatMap(c=>c.items.flatMap(g=>g.flavors))
    .find(f=>f.stores.length>1 && f.stores.length<11 && f.id==='14407') ||
    load(db).data.categories[0].items.flatMap(g=>g.flavors).find(f=>f.stores.length>1 && f.stores.length<11);
  const stores = require('../src/warehouses.cjs').STORE_ORDER;
  db.close();
  await run('src/import-admin-photos.cjs','--bundled');
  const bindings=path.join(temp,'arqa.json');
  await fs.writeFile(bindings,JSON.stringify({'7877':'smoant--pasito-2.webp'}));
  await run('src/import-admin-photos.cjs',bindings);
  const child=spawn(process.execPath,['--require',guard,'src/cli.cjs','serve-admin-write'],{env,cwd:root,stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    const origin=await new Promise((resolve,reject)=>{
      child.once('error',reject);child.once('exit',code=>reject(Error('server exit '+code)));
      child.stdout.on('data',data=>{const url=String(data).match(/http:\/\/127\.0\.0\.1:\d+/);if(url)resolve(url[0]);});
    });
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
    for(const viewport of [{width:1440,height:900},{width:410,height:860},{width:390,height:844},{width:360,height:740}]) {
      await t.test(viewport.width+' px',async()=>{
        const context=await browser.newContext({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500});
        try {
          const errors=[],external=[];
          await context.route('**/*',route=>{
            const url=new URL(route.request().url());
            if(url.origin===origin)return route.continue();
            if(url.origin==='https://telegram.org')return route.fulfill({contentType:'text/javascript',body:`window.hooks={};window.tgCalls=[];
              window.Telegram={WebApp:{ready(){tgCalls.push('ready')},expand(){tgCalls.push('expand')},setHeaderColor(){},setBackgroundColor(){},
                onEvent(k,fn){hooks[k]=fn},BackButton:{onClick(fn){hooks.back=fn},show(){},hide(){}}}};`});
            external.push(url.origin);return route.abort();
          });
          const page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));
          const fit=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
          await page.goto(origin+'/preview/');
          assert.equal(new URL(page.url()).pathname,'/catalog/login');
          assert.equal(await page.locator('a[href^="/admin"],script[src^="/admin"]').count(),0);
          await page.locator('#login-name').fill('browser');await page.locator('#login-password').fill(pass);
          await page.locator('#login-form button[type=submit]').click();
          await page.waitForURL(origin+'/preview/');
          const enter=page.getByRole('button',{name:'Мне есть 18 лет',exact:true});
          await enter.waitFor();await enter.click();await page.locator('#global-search').waitFor();
          assert.ok(await fit());assert.deepEqual(await page.evaluate(()=>tgCalls),['ready','expand']);
          const metrics=await page.evaluate(()=>{
            const entry=performance.getEntriesByType('resource').find(r=>r.name.endsWith('/api/catalog/v1/catalog'));
            return {loadMs:Math.round(entry.duration),gzipBytes:entry.encodedBodySize,
              visibleProducts:D.categories.flatMap(c=>c.items.flatMap(g=>g.flavors)).length};
          });
          const parts = await page.evaluate(({id,available,absent})=>{
            const f=D.categories.flatMap(c=>c.items.flatMap(g=>g.flavors)).find(f=>f.id===id);
            return [null,available,absent].map(i=>{S.store=i;return stockDetails(f)});
          },{id:sample.id,available:sample.stores[0],absent:stores.findIndex((_,i)=>!sample.stores.includes(i))});
          const availableNames=sample.stores.map(i=>stores[i]);
          assert.deepEqual(parts,['В наличии: '+availableNames.join(', '),'Также в наличии: '+availableNames.slice(1).join(', '),'В других магазинах: '+availableNames.join(', ')]);
          await page.evaluate(()=>{S.store=null});
          await page.locator('#global-search').fill('ARQA (М+)');
          assert.ok(await page.locator('#global-search-results .card').count()>0);
          await page.locator('#global-search').fill('');
          await page.locator('[data-category="Альтернативный табак"]').click();
          const arqa=page.locator('#list .card').filter({has:page.getByRole('heading',{name:'ARQA',exact:true})});
          const imageFrame=async card=>{
            const img=card.locator('.device-photo img');
            await img.scrollIntoViewIfNeeded();
            await img.evaluate(i=>i.decode());
            return img.evaluate(i=>({fit:getComputedStyle(i).objectFit,position:getComputedStyle(i).objectPosition,
              padding:getComputedStyle(i).left,bg:getComputedStyle(i.parentElement).backgroundColor,width:i.parentElement.offsetWidth,height:i.parentElement.offsetHeight}));
          };
          // Lazy-loaded images only decode after scrolling the group into view.
          await arqa.scrollIntoViewIfNeeded();
          const arqaFrame=await imageFrame(arqa);
          assert.equal(arqaFrame.fit,'contain');assert.equal(arqaFrame.bg,'rgb(255, 255, 255)');
          await page.evaluate(()=>go('cats'));
          await page.locator('#global-search').fill('pasito');
          assert.ok(await page.locator('#global-search-results .card').count()>0);
          metrics.searchMs=await page.evaluate(()=>{const t=performance.now();renderGlobalSearch();return performance.now()-t});
          await page.getByRole('button',{name:'Магазины',exact:true}).click();
          assert.equal(await page.locator('.card.store:not(.global-store)').count(),11);
          assert.match(await page.locator('.card.store').nth(1).innerText(),/ул\. Баумана/);
          metrics.switchMs=await page.evaluate(()=>{const t=performance.now();document.querySelector('.card.store:not(.global-store)').click();return performance.now()-t});
          assert.match(await page.locator('.store-picker').innerText(),/Баумана/);
          await page.locator('[data-category="Картриджи и испарители"]').click();
          await page.locator('#device-search').fill('argus');
          assert.ok(await page.locator('#device-search-results .card').count()>0);assert.ok(await fit());
          await page.evaluate(()=>hooks.back());await page.locator('[data-category="Системы и устройства"]').click();
          await page.getByRole('button',{name:'Все устройства',exact:true}).click();
          await page.waitForFunction(()=>document.querySelector('.device-photo img')?.naturalWidth>0);
          const apex=page.locator('#list .card').filter({has:page.getByRole('heading',{name:'VAPORESSO — APEX',exact:true})}).first();
          await apex.scrollIntoViewIfNeeded();
          assert.deepEqual(await imageFrame(apex),arqaFrame);
          metrics.photoMs=await page.evaluate(()=>Math.round(performance.getEntriesByType('resource').find(r=>r.name.includes('/api/catalog/v1/photos/') && r.responseEnd)?.duration));
          assert.ok(Number.isFinite(metrics.photoMs));assert.ok(await fit());
          await page.locator('#list button.card').first().click();assert.ok(await page.locator('#list .detail').count()>0);
          assert.doesNotMatch(await page.locator('#list .detail').first().innerText(),/\d\s*шт\./);
          await page.evaluate(()=>hooks.deactivated());await enter.waitFor();
          await page.evaluate(()=>hooks.activated());await enter.click();await page.locator('#global-search').waitFor();
          await page.reload();await enter.waitFor();
          assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
          console.log(JSON.stringify({viewport,...metrics}));
        }finally{await context.close();}
      });
    }
    await t.test('independent admin login and diagnostic stock labels',async()=>{
      const page=await browser.newPage();
      try {
        await page.route('https://telegram.org/**',r=>r.fulfill({body:''}));
        await page.goto(origin+'/admin/login');
        await page.locator('#login-name').fill('browser');
        await page.locator('#login-password').fill(pass);
        await page.locator('#login-form button[type=submit]').click();
        await page.waitForURL(origin+'/admin/');
        const result=await page.evaluate(()=>{
          const table=stockTable([], {stocks:[
            {status:'available',quantity:5},{status:'available',quantity:null},{status:'zero',quantity:0},
            {status:'negative',quantity:-2},{status:'unknown',quantity:null}
          ]});
          return [...table.querySelectorAll('.pill')].map(el=>[el.textContent,el.className]);
        });
        assert.deepEqual(result,[
          ['В наличии · 5 шт.','pill good'],['В наличии','pill good'],['Нет в наличии','pill danger'],
          ['Отрицательный остаток · −2 шт.','pill warning'],['Нет данных','pill warning']
        ]);
        const catalog=await page.goto(origin+'/preview/');
        assert.equal(catalog.status(),200);
        assert.equal(page.url(),origin+'/preview/');
        await page.getByRole('button',{name:'Мне есть 18 лет',exact:true}).waitFor();
      }finally{await page.close();}
    });
  }finally{
    await browser?.close();
    if(child.exitCode===null && !child.signalCode){const closed=once(child,'exit');child.kill();await closed;}
  }
  await assert.rejects(fs.access(denied),{code:'ENOENT'});
  const check=open(file);
  try{
    assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(check.prepare('PRAGMA foreign_key_check').all().length,0);
    assert.equal(check.prepare('SELECT count(*) n FROM catalog_sync_log').get().n,0);
  }finally{check.close();}
});

'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=process.cwd();
const mime={'.js':'application/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'};
async function main(){
 const raw=JSON.parse(await fs.readFile('data.json','utf8'));
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1'),relative=decodeURIComponent(url.pathname).replace(/^\/+/,''),file=path.resolve(root,relative);
   if(!file.startsWith(root+path.sep)||!['preview/index.html','preview/overrides.json','preview/category-art.css','preview/catalog-labels.js','data.json'].includes(relative)&&!relative.startsWith('assets/')){res.writeHead(404).end();return;}
   res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(await fs.readFile(file));
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  // Local browser smoke test; Telegram client is simulated, not a real sign-in.
  await page.route('https://telegram.org/js/telegram-web-app.js',route=>route.fulfill({contentType:'application/javascript',body:'window.Telegram={WebApp:{ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},onEvent(){},BackButton:{onClick(){},show(){},hide(){}}}}'}));
  await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:')||route.request().url()==='https://telegram.org/js/telegram-web-app.js'?route.fallback():route.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/preview/index.html');
  await page.waitForFunction(()=>S.status==='ok');
  await page.getByRole('button',{name:'Мне есть 18 лет',exact:true}).click();
  await page.locator('#global-search').waitFor();
  const report=await page.evaluate(()=>{
   const variants=D.categories.flatMap(c=>c.items.flatMap(g=>g.flavors));
   const photos=[...new Set(D.categories.flatMap(c=>c.items.map(g=>g.devicePhoto).filter(Boolean)))];
   return {stores:D.stores.length,positions:variants.length,unique:new Set(variants.map(f=>f.id)).size,unknown:variants.reduce((n,f)=>n+f.stockStatus.filter(s=>s==='missing').length,0),nonpositive:variants.filter(f=>!validPrice(f.price)).length,photos,updated:!!D.updated,stockUpdated:!!D.stockUpdated,excludedVisible:variants.filter(f=>isBooster(f.name)).length};
  });
  assert.equal(report.stores,11);assert.equal(report.positions,report.unique);assert.equal(report.unknown,0);assert.equal(report.nonpositive,0);assert.equal(report.excludedVisible,0);assert.ok(report.updated&&report.stockUpdated);
  const labels=await page.evaluate(()=>{
    const all=D.categories.flatMap(c=>c.items.flatMap(g=>g.flavors.map(f=>({c:c.name,g,f}))));
    const check=id=>all.find(x=>x.f.id===id);
    const groups=D.categories.flatMap(c=>c.items);
    const target=groups.filter(g=>/^MONSTERVAPOR/i.test(g.name));
    const catOrder=CatalogLabels.order([...D.categories.entries()]).map(([,c])=>c.name);
    const english=all.filter(x=>['Жидкости','Ароматизаторы','Одноразовые сигареты','Табак и смеси для кальяна'].includes(x.c)&&!CatalogLabels.exception(x.g.name)&&/[a-z]/i.test(x.f.displayName||x.f.name)&&!/[а-яё]/i.test(x.f.displayName||x.f.name)).map(x=>({id:x.f.id,label:x.f.displayName||x.f.name,group:x.g.name}));
    const duplicates=groups.flatMap(g=>{const m=new Map();for(const f of g.flavors){const n=f.displayName||f.name;m.set(n,(m.get(n)||0)+1)}return [...m].filter(([,n])=>n>1).map(([label,count])=>({group:g.name,label,count}))});
    return {hidden:['11045','11046','11156'].every(id=>!check(id)),yovo:check('8440')?.f.displayName,yovoGroup:check('8440')?.g.name,monster:target.map(g=>itemPrice(g)),baba:check('2032')?.f.displayName,originalSearch:globalSearchRows(D.categories,'Baba Banana').some(x=>x.f.id==='2032'),russianSearch:globalSearchRows(D.categories,'Груша с бананом').some(x=>x.f.id==='2032'),halls:check('11772')?.f.displayName,exceptions:[check('3350')?.f.displayName,check('1253')?.f.displayName,check('10511')?.f.displayName],catOrder,english,duplicates};
  });
  assert.equal(labels.hidden,true);assert.equal(labels.yovo,'Капучино');assert.equal(labels.yovoGroup,'YOVO ULTRA 16000');assert.equal(labels.baba,'Груша с бананом');assert.ok(labels.originalSearch&&labels.russianSearch);assert.equal(labels.halls,'Апельсиновый холс');assert.equal(labels.exceptions[0],'Anarchist');assert.equal(labels.exceptions[1],'Celestial');assert.equal(labels.exceptions[2],'Классический табак · Hard');assert.ok(labels.monster.length===2&&labels.monster.every(p=>p.replace(/\s/g,'')==='615₽'));assert.ok(labels.catOrder.indexOf('Кальяны и аксессуары для них')<labels.catOrder.indexOf('Батарейки'));
  console.log('Beta label audit: '+JSON.stringify(labels));
  const rawCount=raw.categories.flatMap(c=>c.items.flatMap(g=>g.flavors)).length;
  assert.ok(report.positions>0&&report.positions<=rawCount);
  for(const p of report.photos){assert.ok(p.startsWith('../assets/'));await fs.access(path.resolve(root,'preview',p));}
  const matching=await page.evaluate(()=>globalSearchRows(D.categories,'XROS').length);assert.ok(matching>0);
  await page.locator('#global-search').fill('XROS');await page.waitForFunction(()=>document.getElementById('global-search-results').textContent.trim().length>0);
  await page.locator('#global-search').fill('Несуществующий запрос 999999999');assert.equal(await page.evaluate(()=>globalSearchRows(D.categories,S.q).length),0);
  for(let i=0;i<11;i++){
   await page.evaluate(i=>{go('stores');pickStore(i)},i);
   const v=await page.evaluate(()=>({store:S.store,name:D.stores[S.store].name,wrong:D.categories.flatMap(c=>c.items.flatMap(g=>g.flavors)).filter(f=>getStatus(f,S.store)!==(f.stockStatus[S.store]==='available'?'available':'zero')).length}));
   assert.equal(v.store,i);assert.equal(v.name,typeof raw.stores[i]==='string'?raw.stores[i]:raw.stores[i].name);assert.equal(v.wrong,0);
  }
  await page.evaluate(()=>clearStore());
  await page.evaluate(()=>{const c=D.categories.findIndex(c=>c.name==='Системы и устройства');if(c<0)throw Error('Missing device section');pickCat(c);});
  await page.locator('#device-search').waitFor();
  await page.locator('#device-search').fill('XROS');
  assert.ok(await page.evaluate(()=>deviceSearchRows(D.categories,'XROS').length)>0);
  await page.evaluate(()=>{go('cats');const c=D.categories.findIndex(c=>c.name==='Картриджи и испарители');if(c<0)throw Error('Missing accessories section');pickCat(c);});
  await page.locator('#device-search').waitFor();
  assert.equal(await page.evaluate(()=>S.step),'partsBrands');
  await page.locator('#device-search').fill('XROS');
  assert.ok(await page.evaluate(()=>deviceSearchRows(D.categories,'XROS',true).length)>0);
  assert.deepEqual(errors,[]);
  console.log('Beta UI smoke result: '+JSON.stringify({...report,photos:report.photos.length,rawCount,matching,allStoresChecked:true,deviceSearch:true,partsSearch:true,browserErrors:errors.length,telegram:'simulated',publication:false}));
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

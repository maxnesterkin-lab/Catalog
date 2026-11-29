'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=process.cwd();
const mime={'.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'};
async function main(){
 const raw=JSON.parse(await fs.readFile('data.json','utf8'));
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1'),relative=decodeURIComponent(url.pathname).replace(/^\/+/,''),file=path.resolve(root,relative);
   if(!file.startsWith(root+path.sep)||!['preview/index.html','preview/overrides.json','preview/category-art.css','data.json'].includes(relative)&&!relative.startsWith('assets/')){res.writeHead(404).end();return;}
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

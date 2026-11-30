'use strict';
const path=require('node:path'),fs=require('node:fs');
const {open,migrate,locked,save,load}=require('./db.cjs');const {synchronize}=require('./sync.cjs');const {cache,createServer}=require('./server.cjs');
async function main(){const cmd=process.argv[2],file=path.resolve(process.env.SQLITE_PATH||'var/catalog.sqlite'),source=path.resolve(process.env.SOURCE_DIR||'source'),engine=path.resolve('engine');if(cmd!=='serve-admin')fs.mkdirSync(path.dirname(file),{recursive:true});switch(cmd){case 'migrate':await locked(file,migrate);break;case 'import':{const d=JSON.parse(fs.readFileSync(path.join(source,'data.json'),'utf8'));await locked(file,c=>{migrate(c);if(c.prepare('SELECT 1 FROM catalog_meta').get())throw Error('Catalog already imported; use a new SQLITE_PATH to reset');const t=Date.now();console.log(JSON.stringify({...save(c,d),importMs:Date.now()-t}));});break;}case 'stock':case 'full':{if(!fs.existsSync(file))throw Error('Run npm run db:import first');await synchronize(file,cmd,engine);break;}case 'export-full':{
  if(!fs.existsSync(file))throw Error('Catalog database not found');
  const db=open(file);
  try{
    const row=db.prepare("SELECT * FROM catalog_sync_log WHERE mode='full' ORDER BY id DESC LIMIT 1").get();
    if(!row)throw Error('No full sync recorded yet');
    const dest=path.join(path.dirname(file),'full-sync-'+row.id+'.json');
    fs.writeFileSync(dest,JSON.stringify({...row,detail:JSON.parse(row.detail||'null')},null,2),'utf8');
    console.log(dest);
  }finally{db.close();}
  break;
}case 'serve-admin':{
  if(!process.env.SQLITE_PATH)throw Error('Set SQLITE_PATH to an isolated test database');
  if(process.env.HOST && process.env.HOST!=='127.0.0.1')throw Error('Admin server binds only to 127.0.0.1');
  const {DatabaseSync}=require('node:sqlite');
  const {createAdminHandler}=require('./admin-api.cjs');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    const getCatalog=cache(db);
    await getCatalog();
    const admin=await createAdminHandler({db,directory:path.resolve(__dirname,'../admin')});
    const server=await createServer({source,getCatalog,admin});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(process.env.PORT||8766),'127.0.0.1',resolve);});
    console.log('Local read-only admin: http://127.0.0.1:'+server.address().port+'/admin/');
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>db.close()));
  }catch(error){db.close();throw error;}
  break;
}case 'report':{const db=open(file);try{const rows=db.prepare('SELECT * FROM catalog_sync_log ORDER BY id DESC LIMIT 1').all();console.log(JSON.stringify(rows.map(r=>({...r,detail:r.detail?JSON.parse(r.detail):null})),null,2));}finally{db.close();}break;}case 'serve':{const host=process.env.HOST||'127.0.0.1';if(!['127.0.0.1','::1','localhost'].includes(host))throw Error('Local access only');const db=open(file);try{const getCatalog=cache(db);await getCatalog();const server=await createServer({source,getCatalog});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(process.env.PORT||8765),host,resolve);});console.log('Catalog server listening on http://'+host+':'+server.address().port+'/preview/');for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>db.close()));}catch(e){db.close();throw e;}break;}default:throw Error('Expected migrate, import, serve, serve-admin, stock, full or report');}console.log(cmd+' OK');}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

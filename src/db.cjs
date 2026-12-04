'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {databasePath,openWithLease}=require('./db-lease.cjs');
const {isDeepStrictEqual}=require('node:util');
const {flatten,inflate,stockOnly}=require('./model.cjs');
const tables=[['stores','catalog_store',['ord','payload'],'ord'],['categories','catalog_category',['ord','payload'],'ord'],['groups','catalog_group',['category_ord','ord','payload'],'category_ord,ord'],['products','catalog_product',['id','category_ord','group_ord','ord','payload'],'category_ord,group_ord,ord'],['stocks','catalog_stock',['product_id','store_ord','status','negative'],'product_id,store_ord']];
function open(file){const db=openWithLease(file);try{db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL;');return db;}catch(e){db.close();throw e;}}
function transaction(db,work,readOnly=false){db.exec(readOnly?'BEGIN':'BEGIN IMMEDIATE');try{const result=work();if(result&&typeof result.then==='function')throw Error('SQLite transaction callback must be synchronous');db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
// Separate SQLite lock file: OS releases lock on process exit; catalog WAL readers remain free.
async function locked(file,work){file=databasePath(file);const lock=new DatabaseSync(file+'.writer-lock.sqlite');let held=false;try{lock.exec('PRAGMA busy_timeout=0');try{lock.exec('BEGIN IMMEDIATE');held=true;}catch(e){if(/locked|busy/i.test(e.message))throw Error('Another catalog writer is running');throw e;}const db=open(file);try{return await work(db);}finally{db.close();}}finally{try{if(held)lock.exec('ROLLBACK');}finally{lock.close();}}}
function migrate(db){transaction(db,()=>db.exec(fs.readFileSync(path.join(__dirname,'../migrations/001.sql'),'utf8')));}
function save(db,d,previous=null){const r=previous?stockOnly(previous,d):flatten(d);return transaction(db,()=>{let changed=0;if(previous){const prior=flatten(previous);
const previousProducts=new Map(prior.products.map(row=>[row.id,row.payload.stockQuantities]));
const updateQuantity=db.prepare('UPDATE catalog_product SET payload=? WHERE id=?');
for(const row of r.products){
 if(!isDeepStrictEqual(row.payload.stockQuantities,previousProducts.get(row.id)))
  updateQuantity.run(JSON.stringify(row.payload),row.id);
}
const old=new Map(prior.stocks.map(x=>[JSON.stringify([x.product_id,x.store_ord]),x]));const stmt=db.prepare('UPDATE catalog_stock SET status=?,negative=? WHERE product_id=? AND store_ord=?');for(const x of r.stocks){const p=old.get(JSON.stringify([x.product_id,x.store_ord]));if(!p)throw Error('Unknown stock row');if(p.status!==x.status||p.negative!==x.negative){const result=stmt.run(x.status,x.negative,x.product_id,x.store_ord);if(result.changes!==1)throw Error('Missing stock row');changed++;}}}else{db.exec('DELETE FROM catalog_category; DELETE FROM catalog_store;');for(const [key,table,cols] of tables){const stmt=db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`);for(const row of r[key])stmt.run(...cols.map(k=>k==='payload'?JSON.stringify(row[k]):row[k]));}changed=r.stocks.length;}db.prepare('INSERT INTO catalog_meta(singleton,payload) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET payload=excluded.payload,revision=catalog_meta.revision+1').run(JSON.stringify(r.meta));return {changedRows:changed};});}
// Update existing topology without rewriting unchanged rows; structural changes use the proven replacement transaction.
function saveFull(db,d,previous){
 const a=flatten(previous),b=flatten(d),eq=isDeepStrictEqual;
 const keys={stores:['ord'],categories:['ord'],groups:['category_ord','ord'],products:['id','category_ord','group_ord','ord'],stocks:['product_id','store_ord']};
 const topology=(r,k)=>r[k].map(x=>JSON.stringify(keys[k].map(n=>x[n])));
 if(tables.some(([k])=>!eq(topology(a,k),topology(b,k))))return {...save(db,d),writeStrategy:'replace-structure'};
 return transaction(db,()=>{
 const changes={};
 for(const [k,table,cols] of tables){
  const pk=k==='products'?['id']:keys[k], mutable=cols.filter(c=>!pk.includes(c));
  const stmt=db.prepare(`UPDATE ${table} SET ${mutable.map(c=>c+'=?').join(',')} WHERE ${pk.map(c=>c+'=?').join(' AND ')}`);
  let count=0;
  for(let i=0;i<b[k].length;i++){const row=b[k][i];if(eq(a[k][i],row))continue;const values=mutable.map(c=>c==='payload'?JSON.stringify(row[c]):row[c]);const r=stmt.run(...values,...pk.map(c=>row[c]));if(r.changes!==1)throw Error('Missing row during full update');count++;}
  changes[k]=count;
 }
 db.prepare('UPDATE catalog_meta SET payload=?,revision=revision+1 WHERE singleton=1').run(JSON.stringify(b.meta));
 return {changedRows:changes.stocks,changedByTable:changes,writeStrategy:'delta'};
 });
}
function revision(db){const m=db.prepare('SELECT revision FROM catalog_meta WHERE singleton=1').get();if(!m)throw Error('Catalog is not imported');return m.revision;}
function load(db){return transaction(db,()=>{const m=db.prepare('SELECT payload,revision FROM catalog_meta WHERE singleton=1').get();if(!m)throw Error('Catalog is not imported');const r={meta:JSON.parse(m.payload)};for(const [key,table,,order] of tables)r[key]=db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all().map(row=>Object.hasOwn(row,'payload')?{...row,payload:JSON.parse(row.payload)}:{...row});const data=inflate(r);flatten(data);return {data,revision:m.revision};},true);}
module.exports={open,locked,migrate,save,saveFull,load,revision,transaction};

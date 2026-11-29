'use strict';
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {parseAllowlist,verifyInitData}=require('./auth');
function makeHandler({token,allowlist,readCatalog,now=()=>Math.floor(Date.now()/1000)}){
 if(typeof token!=='string'||!token.trim()||!(allowlist instanceof Set)||!allowlist.size||typeof readCatalog!=='function')throw Error('Incomplete protected API configuration');
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  const end=(code,body)=>{res.statusCode=code;res.end(JSON.stringify(body));};
  // No static file serving, no public data.json, no query-string credentials.
  if(req.url!=='/api/catalog')return end(404,{error:'not_found'});
  if(req.method!=='GET'){res.setHeader('Allow','GET');return end(405,{error:'method_not_allowed'});}
  const header=req.headers.authorization;
  const raw=typeof header==='string'&&header.startsWith('tma ')?header.slice(4):null;
  const identity=verifyInitData(raw,token,now());
  if(!identity)return end(401,{error:'telegram_auth_required'});
  if(!allowlist.has(identity.id))return end(403,{error:'access_denied'});
  try{
   const data=await readCatalog();
   if(!data||!Array.isArray(data.stores)||!Array.isArray(data.categories))throw Error('Invalid protected snapshot');
   return end(200,data);
  }catch{return end(503,{error:'catalog_unavailable'});}
 };
}
if(require.main===module){
 const token=process.env.TELEGRAM_BOT_TOKEN;
 const allowlist=parseAllowlist(process.env.EMPLOYEE_TELEGRAM_IDS);
 const file=process.env.PRIVATE_CATALOG_FILE;
 if(!file||!path.isAbsolute(file))throw Error('PRIVATE_CATALOG_FILE must be an absolute private file path');
 const handler=makeHandler({token,allowlist,readCatalog:async()=>JSON.parse(await fs.readFile(file,'utf8'))});
 const port=Number(process.env.PORT||3000);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 // Bind loopback; a separately configured HTTPS reverse proxy is required.
 http.createServer(handler).listen(port,'127.0.0.1',()=>console.log('Protected API listening on loopback'));
}
module.exports={makeHandler};

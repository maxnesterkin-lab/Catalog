'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),{createHmac}=require('node:crypto');
const {verifyInitData,parseAllowlist}=require('./auth'),{makeHandler}=require('./api');
const token='synthetic-test-token',now=1800000000;
function signed(id=100,stamp=now,key=token,extra={}){
 const values={auth_date:String(stamp),user:JSON.stringify({id,first_name:'Test'}),query_id:'test',...extra};
 const str=Object.keys(values).sort().map(k=>k+'='+values[k]).join('\n');
 const secret=createHmac('sha256','WebAppData').update(key).digest();
 return new URLSearchParams({...values,hash:createHmac('sha256',secret).update(str).digest('hex')}).toString();
}
test('valid signed user and optional signature',()=>{
 assert.deepEqual(verifyInitData(signed(),token,now),{id:'100'});
 assert.deepEqual(verifyInitData(signed(100,now,token,{signature:'test-signature'}),token,now),{id:'100'});
});
test('tampering, wrong token, duplicate fields and missing hash are rejected',()=>{
 const raw=signed(),p=new URLSearchParams(raw);
 p.set('user',JSON.stringify({id:101}));
 for(const v of [p.toString(),signed(100,now,'wrong'),raw+'&auth_date='+now,'user=%7B%22id%22%3A100%7D','',null])assert.equal(verifyInitData(v,token,now),null);
});
test('expired, future, malformed or bot identities rejected',()=>{
 for(const raw of [signed(100,now-3601),signed(100,now+31),signed(-1),signed(1.2),signed(100,now,token,{user:'bad'}),signed(100,now,token,{user:'{"id":100,"is_bot":true}'})])assert.equal(verifyInitData(raw,token,now),null);
});
test('configuration fails closed and only numeric IDs allowed',()=>{
 for(const v of ['',undefined,'@employee','0','001','100,abc','9007199254740992'])assert.throws(()=>parseAllowlist(v));
 assert.deepEqual([...parseAllowlist('100, 101,100')],['100','101']);
 assert.throws(()=>makeHandler({token:'',allowlist:new Set(['100']),readCatalog:async()=>({})}));
});
test('HTTP API denies direct file, unapproved and invalid users before reading data',async t=>{
 let reads=0;
 const server=http.createServer(makeHandler({token,allowlist:parseAllowlist('100'),now:()=>now,readCatalog:async()=>{reads++;return {stores:[],categories:[],test:'synthetic'};}}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const call=(route,raw,method='GET')=>fetch(base+route,{method,headers:raw?{authorization:'tma '+raw}:{}});
 for(const [route,raw,method,status] of [['/data.json',signed(),'GET',404],['/api/catalog?initData='+signed(),null,'GET',404],['/api/catalog',null,'GET',401],['/api/catalog',signed(101),'GET',403],['/api/catalog',signed(100,now-3601),'GET',401],['/api/catalog',signed(),'POST',405]]){
  const res=await call(route,raw,method);assert.equal(res.status,status);assert.match(res.headers.get('cache-control'),/no-store/);
 }
 assert.equal(reads,0);
 const res=await call('/api/catalog',signed());assert.equal(res.status,200);assert.equal((await res.json()).test,'synthetic');assert.equal(reads,1);
});
test('authorized request gets 503 if private snapshot unavailable',async t=>{
 const server=http.createServer(makeHandler({token,allowlist:parseAllowlist('100'),now:()=>now,readCatalog:async()=>{throw Error('private path');}}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/catalog',{headers:{authorization:'tma '+signed()}});
 assert.equal(res.status,503);assert.deepEqual(await res.json(),{error:'catalog_unavailable'});
});

'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const MAX_AGE=3600,FUTURE_SKEW=30;
function parseAllowlist(value){
 const ids=String(value??'').split(',').map(s=>s.trim()).filter(Boolean);
 if(!ids.length||ids.some(s=>!/^\d{1,16}$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)<=0||String(Number(s))!==s))throw Error('Invalid or empty employee allowlist');
 return new Set(ids);
}
function verifyInitData(raw,token,now=Math.floor(Date.now()/1000)){
 if(typeof token!=='string'||!token.trim())throw Error('Missing server credential');
 if(typeof raw!=='string'||!raw||Buffer.byteLength(raw)>8192)return null;
 const params=new URLSearchParams(raw),fields=new Map();
 for(const [k,v] of params){
  if(!/^[a-z_]+$/.test(k)||fields.has(k)||/[\r\n]/.test(v))return null;
  fields.set(k,v);
 }
 const hash=fields.get('hash');
 if(!/^[0-9a-f]{64}$/i.test(hash??''))return null;
 fields.delete('hash');
 const data=[...fields].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const expected=createHmac('sha256',secret).update(data).digest();
 if(!timingSafeEqual(expected,Buffer.from(hash,'hex')))return null;
 const date=fields.get('auth_date');
 if(!/^\d{1,12}$/.test(date??''))return null;
 const t=Number(date);
 if(!Number.isSafeInteger(t)||t>now+FUTURE_SKEW||now-t>MAX_AGE)return null;
 let user;try{user=JSON.parse(fields.get('user'));}catch{return null;}
 if(!user||!Number.isSafeInteger(user.id)||user.id<=0||user.is_bot===true)return null;
 return {id:String(user.id)};
}
module.exports={parseAllowlist,verifyInitData};

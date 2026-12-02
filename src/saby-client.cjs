'use strict';
const {performance}=require('node:perf_hooks');
const {validateRequestScope}=require('./warehouses.cjs');
const BASE='https://api.sbis.ru/retail/';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function retryDelay(value,now=Date.now()){
  if(value==null||!String(value).trim())return 0;
  const s=Number(value);if(Number.isFinite(s)&&s>=0)return s*1000;
  const t=Date.parse(value);return Number.isFinite(t)?Math.max(0,t-now):0;
}
function delaySetting(v,fallback){if(v==null||v==='')return fallback;const n=Number(v);if(!Number.isInteger(n)||n<0||n>60000)throw Error('Invalid Saby delay');return n;}
function client(env,fetcher=fetch,pause=sleep){
  const balanceDelay=delaySetting(env.SABY_BALANCE_DELAY_MS,0),otherDelay=delaySetting(env.SABY_OTHER_DELAY_MS,0);
  let token, pendingLogin, requests=0;
  const stats={authAttempts:0,authMs:0,requests:0,httpMs:0,plannedDelayMs:0,retryDelayMs:0,retries:0,statuses:{},endpoints:{}};
  // No artificial delay by default. Keep sequential calls and bounded error backoff.
  let queue=Promise.resolve();
  async function login(force=false){
    if(pendingLogin)return pendingLogin;
    if(token&&!force)return;
    if(!env.SABY_APP_ID||!env.SABY_APP_SECRET||!env.SABY_SECRET_KEY)throw Error('Missing Saby service credentials');
    token=undefined;
    pendingLogin=(async()=>{
      stats.authAttempts++;const t=performance.now();
      try{
        const r=await fetcher('https://online.sbis.ru/oauth/service/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({app_client_id:env.SABY_APP_ID,app_secret:env.SABY_APP_SECRET,secret_key:env.SABY_SECRET_KEY}),redirect:'error',signal:AbortSignal.timeout(20000)});
        if(!r.ok)throw Error('Authorization HTTP '+r.status);
        const d=await r.json().catch(()=>{throw Error('Invalid authorization response');});const next=d.token||d.access_token;
        if(typeof next!=='string'||!next)throw Error('Missing access token');token=next;
      }finally{stats.authMs+=performance.now()-t;}
    })();
    try{await pendingLogin;}finally{pendingLogin=undefined;}
  }
  async function wait(ms,retry=false){stats[retry?'retryDelayMs':'plannedDelayMs']+=ms;if(ms>0)await pause(ms);}
  async function request(endpoint,params,options){
    if(!/^[a-zA-Z0-9_/-]+$/.test(endpoint)||endpoint.startsWith('/')||endpoint.includes('..'))throw Error('Invalid Saby endpoint');
    const u=new URL(endpoint,BASE);
    for(const [name,value] of Object.entries(params||{})){
      if(Array.isArray(value))for(const item of value)u.searchParams.append(name,String(item));
      else if(value!=null)u.searchParams.set(name,String(value));
    }
    validateRequestScope(u);
    let relogged=false;
    await login();
    const entry=stats.endpoints[endpoint]??={requests:0,httpMs:0};
    const attempts=options?.singleAttempt ? 1 : 4;
    for(let attempt=1;attempt<=attempts;attempt++){
      if(requests>=12000)throw Error('Request budget exceeded');
      requests++;stats.requests++;entry.requests++;
      await wait(endpoint==='nomenclature/balances'?balanceDelay:otherDelay);
      let r,failed=false;const t=performance.now();
      try{r=await fetcher(u,{headers:{'X-SBISAccessToken':token},redirect:'error',signal:AbortSignal.timeout(20000)});}
      catch{failed=true;}
      finally{const ms=performance.now()-t;stats.httpMs+=ms;entry.httpMs+=ms;}
      if(failed){stats.statuses.network=(stats.statuses.network||0)+1;if(attempt===attempts)throw Object.assign(Error('Network/timeout'),{code:'SABY_NETWORK'});stats.retries++;await wait(1000*attempt,true);continue;}
      stats.statuses[r.status]=(stats.statuses[r.status]||0)+1;
      if(r.ok)return r.json().catch(()=>{throw Object.assign(Error('Invalid Saby JSON'),{code:'SABY_RESPONSE'});});
      if(r.status===401&&!relogged&&!options?.singleAttempt){await login(true);relogged=true;stats.retries++;attempt--;continue;}
      if(options?.singleAttempt && r.status===429){
        const ms=retryDelay(r.headers.get('retry-after'));
        if(ms>60000)throw Error('Retry-after exceeds limit');
        if(ms)await wait(ms,true);
      }
      const fallbackAvailable=r.status===500 && options?.fallbackOn500===true && (endpoint==='v2/nomenclature/list'||/^nomenclature\/[0-9a-f-]{36}$/i.test(endpoint));
      if(!fallbackAvailable && (r.status===429||r.status>=500)&&attempt<attempts){
        const ms=retryDelay(r.headers.get('retry-after'));
        if(ms>60000)throw Error('Retry-after exceeds limit');
        stats.retries++;await wait(Math.max(attempt*1000,ms),true);continue;
      }
      const e=Error('HTTP '+r.status+' at '+endpoint+' page='+params?.page+' pageSize='+params?.pageSize+' scope='+(params?.folder==null?'root':'folder'));e.status=r.status;throw e;
    }
    throw Error('API retry limit');
  }
  function get(endpoint,params,options){const job=queue.then(()=>request(endpoint,params,options));queue=job.catch(()=>{});return job;}
  return {login,get,count:()=>requests,metrics:()=>structuredClone(stats)};
}
module.exports={client,retryDelay};

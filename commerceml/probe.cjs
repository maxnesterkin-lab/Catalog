'use strict';
// Local fixture exchange only. The session cookie stays in process memory.
const fs = require('node:fs');
const path = require('node:path');
async function probe() {
  const { user,password } = JSON.parse(fs.readFileSync(process.env.CML_CONFIG,'utf8'));
  let cookie = '';
  async function send(mode,filename,data) {
    const params = new URLSearchParams({type:'catalog',mode});
    if (filename) params.set('filename',filename);
    const headers = mode === 'checkauth' ? {Authorization:'Basic ' + Buffer.from(user + ':' + password).toString('base64')} : { Cookie:cookie };
    const r = await fetch('http://127.0.0.1:18732/exchange?' + params,{method:data ? 'POST' : 'GET',body:data,headers,
      redirect:'error',signal:AbortSignal.timeout(35000)});
    if (!r.ok) throw Error(mode + ' HTTP ' + r.status);
    return (await r.text()).trimEnd().split('\n');
  }
  const [ok,k,v] = await send('checkauth');
  if (ok !== 'success' || k !== 'CMLSESSION' || !/^[a-f0-9]{64}$/.test(v)) throw Error('checkauth format');
  cookie = k + '=' + v;
  if ((await send('init'))[0] !== 'zip=no') throw Error('init format');
  for (const name of ['import.xml','offers.xml']) {
    const data = fs.readFileSync(path.join(__dirname,'fixtures',name));
    for (const part of [data.subarray(0,39),data.subarray(39)]) if ((await send('file',name,part))[0] !== 'success') throw Error('file');
    if ((await send('import',name))[0] !== 'success') throw Error('import');
  }
  if ((await send('complete'))[0] !== 'success') throw Error('complete');
  console.log('Synthetic loopback exchange completed (2 XML).');
}
probe().catch(e=>{ console.error('Local probe failed:',e.message); process.exitCode = 1; });

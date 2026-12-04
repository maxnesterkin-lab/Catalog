'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { parseXML, validate, FILE_LIMIT } = require('./xml.cjs');
const { validName } = require('./receiver.cjs');

const control = {
  products:6114, stores:11, stockRows:67254, confirmedPrices:5991, previousPrices:122, manualReserve:1,
  storeNames:['Баумана','ГУМ','Гаджиева','КТМ','Крупской','Книповича','Кольский','Ленина','Мир','ПЗ','Североморск'],
  excludedRetailWarehouse:'299'
};
const sizeBound = (p,max) => {
  const stat = fs.lstatSync(p);
  if (!stat.isFile() || stat.size > max) throw Error('input-size-or-type');
  return stat.size;
};
function retailSnapshot(file) {
  if (!file) return null;
  sizeBound(file,32*1024*1024);
  const data = JSON.parse(fs.readFileSync(file,'utf8'));
  const ids = new Set();
  for (const cat of data.categories) for (const model of cat.items) for (const flavor of model.flavors) {
    if (flavor.id != null) ids.add(String(flavor.id));
  }
  return ids;
}
async function analyze(session, output, retail) {
  const input = fs.realpathSync(session);
  if (!/^[a-f0-9]{32}$/.test(path.basename(input))) throw Error('session-directory-required');
  const manifestPath = path.join(input,'manifest.json');
  sizeBound(manifestPath,512*1024);
  const manifest = JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  if (manifest.id !== path.basename(input) || !Array.isArray(manifest.files) || manifest.files.length > 256) throw Error('invalid-manifest');
  const dest = path.resolve(fs.realpathSync(path.dirname(output)),path.basename(output));
  const storage = path.dirname(input);
  if (dest === storage || dest.startsWith(storage + path.sep) || fs.existsSync(dest)) throw Error('new-external-output-required');
  const retailIds = retailSnapshot(retail);
  const tmp = fs.mkdtempSync(path.join(path.dirname(dest),'.cml-report-'));
  const summary = { session:manifest.id, stateAtLastWrite:manifest.state, controlAlpha8:control, files:[],
    counts:{ product:0, offer:0, variantOffers:0, category:0, priceType:0, warehouse:0 },
    uniqueIds:{}, duplicateOccurrences:0, missingIdentifiers:0, unknownReferences:0,
    prices:0, stockRows:0, warehouses:[], retail:retailIds ? { referenceIds:retailIds.size, exact:0, unmatched:0 } : null };
  const sets = Object.fromEntries(['product','offer','category','priceType','warehouse'].map(k => [k,new Set()]));
  const subjects = new Set(), observed = new Map();
  let diagnostics, records, budget = 0, bytes = 0;
  const line = (fd,value) => {
    const data = JSON.stringify(value) + '\n';
    bytes += Buffer.byteLength(data);
    if (bytes > 192*1024*1024) throw Error('report-limit');
    fs.writeFileSync(fd,data);
  };
  const issue = (type,extra) => line(diagnostics,{ type,...extra });
  const consume = n => { budget += n; if (budget > 300000) throw Error('report-row-limit'); };
  try {
    diagnostics = fs.openSync(path.join(tmp,'issues.jsonl'),'wx',0o600);
    const detail = path.join(tmp,'records.jsonl');
    records = fs.openSync(detail,'wx',0o600);
    let inputBytes = 0;
    for (const f of manifest.files) {
      if (!validName(f.name) || f.key !== crypto.createHash('sha256').update(f.name).digest('hex')) throw Error('invalid-file-index');
      const p = path.join(input,'files',f.key);
      const size = sizeBound(p,FILE_LIMIT);
      inputBytes += size;
      if (size !== f.size || inputBytes > 64*1024*1024) throw Error('size-mismatch');
      const info = { name:f.name, bytes:size, validated:f.imported, ambiguous:Boolean(f.ambiguous) };
      summary.files.push(info);
      if (!/\.xml$/i.test(f.name)) { info.analysis = 'opaque'; continue; }
      if (f.ambiguous) { info.analysis = 'ambiguous'; continue; }
      if (!f.imported && !await validate(p)) { info.analysis = 'incomplete-invalid-or-unsupported'; continue; }
      info.analysis = f.imported ? 'imported' : 'offline-only';
      Object.assign(info,await parseXML(p, row => {
        consume(1 + (row.stock?.length || 0) + (row.prices?.length || 0) + (row.groups?.length || 0));
        if (row.id?.length > 512) throw Error('id-length-limit');
        summary.counts[row.kind]++;
        if (row.kind === 'offer' && row.variantEvidence) summary.counts.variantOffers++;
        const seen = sets[row.kind];
        if (!row.id) { summary.missingIdentifiers++; issue('missing-id',{kind:row.kind,file:f.name}); }
        else {
          if (seen.has(row.id)) { summary.duplicateOccurrences++; issue('duplicate-id',{kind:row.kind,id:row.id,file:f.name}); }
          seen.add(row.id);
          if (row.stock) subjects.add(row.id);
        }
        line(records,{file:f.name,...row});
      }));
    }
    fs.closeSync(records);
    records = undefined;
    // Resolve references after reading all XML: the classifier may arrive last.
    const lines = readline.createInterface({input:fs.createReadStream(detail),crlfDelay:Infinity});
    for await (const text of lines) {
      const row = JSON.parse(text);
      if (!row.stock) continue;
      const check = (kind,id) => {
        if (!id || !sets[kind].has(id)) {
          summary.unknownReferences++;
          issue('unresolved-reference',{kind,id,item:row.id,file:row.file});
        }
      };
      for (const g of row.groups) check('category',g);
      for (const p of row.prices) { summary.prices++; check('priceType',p.typeId); }
      for (const s of row.stock) {
        summary.stockRows++;
        check('warehouse',s.warehouseId);
        if (!s.warehouseId) continue;
        if (!observed.has(s.warehouseId)) observed.set(s.warehouseId, { ids:new Set(), positive:0,zero:0,negative:0,missing:0,invalid:0 });
        const w = observed.get(s.warehouseId);
        if (row.id) {
          if (w.ids.has(row.id)) issue('repeated-stock-row',{id:row.id,warehouse:s.warehouseId});
          w.ids.add(row.id);
        }
        w[s.state]++;
      }
    }
    for (const [kind,ids] of Object.entries(sets)) summary.uniqueIds[kind] = ids.size;
    for (const id of new Set([...sets.warehouse,...observed.keys()])) {
      const w = observed.get(id);
      summary.warehouses.push({ id, positive:w?.positive || 0, zero:w?.zero || 0, negative:w?.negative || 0,
        missingQuantity:w?.missing || 0, invalidQuantity:w?.invalid || 0, absentRows:subjects.size - (w?.ids.size || 0) });
    }
    if (retailIds) for (const id of subjects) {
      if (retailIds.has(id)) summary.retail.exact++;
      else { summary.retail.unmatched++; issue('no-exact-retail-id',{id}); }
    }
    fs.writeFileSync(path.join(tmp,'summary.json'),JSON.stringify(summary,null,2) + '\n',{mode:0o600});
    fs.closeSync(diagnostics);
    diagnostics = undefined;
    fs.renameSync(tmp,dest);
    return summary;
  } catch (e) {
    if (records !== undefined) fs.closeSync(records);
    if (diagnostics !== undefined) fs.closeSync(diagnostics);
    fs.rmSync(tmp,{recursive:true,force:true});
    throw e;
  }
}
module.exports = { analyze };
if (require.main === module) {
  analyze(...process.argv.slice(2)).then(s => console.log('Report ready:',s.files.length,'files')).catch(() => {
    console.error('Analysis failed. Check paths, manifest, input size and report limits.'); process.exitCode = 1;
  });
}

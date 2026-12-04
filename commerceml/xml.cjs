'use strict';

const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { SaxesParser } = require('saxes');

const FILE_LIMIT = 32 * 1024 * 1024;
const field = (node, key) => node.children.find(c => c.name === key)?.value ?? null;
const children = (node, key) => node.children.filter(c => c.name === key);
const walk = function* (node) {
  yield node;
  for (const child of node.children) yield* walk(child);
};
const markers = new Set(['Статус', 'ПометкаУдаления', 'Удален', 'Активность', 'Скрыт']);
const definitions = new Map([['Товар', 'product'], ['Предложение', 'offer'], ['Группа', 'category'],
  ['ТипЦены', 'priceType'], ['Склад', 'warehouse']]);
const parents = { product: 'Товары', offer: 'Предложения', category: 'Группы', priceType: 'ТипыЦен', warehouse: 'Склады' };
function stock(node, id, quantity) {
  const raw = quantity?.trim() || null;
  let state = 'missing';
  if (raw !== null) {
    const n = Number(raw.replace(',', '.'));
    if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(raw) || !Number.isFinite(n)) state = 'invalid';
    else state = n < 0 ? 'negative' : n > 0 ? 'positive' : 'zero';
  }
  return { warehouseId: id || null, quantity: raw, state, element: node.name };
}
function record(kind, node) {
  const id = field(node, 'Ид');
  const result = { kind, id, name: field(node, 'Наименование') };
  if (kind !== 'product' && kind !== 'offer') return result;
  result.groups = children(node, 'Группы').flatMap(g => children(g, 'Ид').map(i => i.value));
  result.prices = [];
  result.stock = [];
  result.flags = {};
  for (const [k,v] of Object.entries(node.attrs)) if (markers.has(k)) result.flags[k] = v;
  for (const n of walk(node)) {
    if (markers.has(n.name)) result.flags[n.name] = n.value;
    if (n.name === 'ЗначениеРеквизита') {
      const key = field(n,'Наименование');
      if (markers.has(key)) result.flags[key] = field(n,'Значение');
    }
    if (n.name === 'Цена') result.prices.push({ typeId: field(n, 'ИдТипаЦены'), value: field(n, 'ЦенаЗаЕдиницу'), currency: field(n, 'Валюта') });
    if (n.name === 'Склад') {
      const parent = n.parent;
      const qty = n.attrs.КоличествоНаСкладе ?? field(n, 'КоличествоНаСкладе') ?? field(n, 'Количество') ?? (parent?.name === 'Остаток' ? field(parent, 'Количество') : null);
      result.stock.push(stock(n, n.attrs.ИдСклада ?? field(n, 'Ид') ?? field(n, 'ИдСклада'), qty));
    } else if (n.name === 'Остаток' && !children(n, 'Склад').length) {
      result.stock.push(stock(n, field(n, 'ИдСклада') ?? n.attrs.ИдСклада, field(n, 'Количество')));
    }
  }
  result.totalQuantity = field(node, 'Количество');
  result.variantEvidence = Boolean(id?.includes('#') || children(node,'ХарактеристикиТовара').length);
  return result;
}

// Keep one item at a time. Nested category definitions have independent frames.
async function parseXML(path, emit = () => {}) {
  const size = (await fs.promises.stat(path)).size;
  if (!size || size > FILE_LIMIT) throw Error('xml-size');
  const p = new SaxesParser({ xmlns: true });
  const stack = [];
  const meta = { version: null, changeFlags: [], sections: [] };
  let nodes = 0, active = null, recordNodes = 0;
  p.on('doctype', () => { throw Error('doctype-forbidden'); });
  p.on('xmldecl', decl => {
    if (decl.encoding && !/^utf-?8$/i.test(decl.encoding)) throw Error('encoding-unsupported');
  });
  p.on('opentag', tag => {
    if (++nodes > 1500000 || stack.length >= 64 || Object.keys(tag.attributes).length > 64) throw Error('xml-complexity');
    const name = tag.local;
    const attrs = Object.fromEntries(Object.values(tag.attributes).map(a => [a.local, a.value]));
    const parent = stack.at(-1);
    if (!parent) {
      if (name !== 'КоммерческаяИнформация') throw Error('unexpected-root');
      meta.version = attrs.ВерсияСхемы || null;
    }
    const section = ['КоммерческаяИнформация','Каталог','Классификатор','ПакетПредложений','ИзмененияПакетаПредложений'].includes(name);
    if (section) {
      if (meta.sections.length >= 256) throw Error('too-many-sections');
      meta.sections.push(name);
      if (Object.hasOwn(attrs, 'СодержитТолькоИзменения')) meta.changeFlags.push({ section:name, value:attrs.СодержитТолькоИзменения });
    }
    const kind = definitions.get(name);
    const start = kind && parent?.name === parents[kind] && (!active || kind === 'category' && active.kind === 'category');
    const frame = { name, attrs, value:'', children:[], parent:null };
    if (start) {
      frame.previous = active;
      frame.kind = kind;
      active = frame;
      recordNodes = 0;
    } else if (active) {
      if (++recordNodes > 10000) throw Error('item-too-large');
      frame.parent = parent;
      parent.children.push(frame);
    }
    stack.push(frame);
  });
  const append = s => {
    const frame = stack.at(-1);
    if (!frame) return;
    if (frame.value.length + s.length > 262144) throw Error('xml-text-limit');
    if (active || frame.name === 'СодержитТолькоИзменения') frame.value += s;
  };
  p.on('text', append);
  p.on('cdata', append);
  p.on('closetag', () => {
    const f = stack.pop();
    f.value = f.value.trim();
    if (f.name === 'СодержитТолькоИзменения') {
      if (meta.changeFlags.length >= 256) throw Error('too-many-flags');
      meta.changeFlags.push({ section:stack.at(-1)?.name, value:f.value });
    }
    if (f === active) {
      emit(record(f.kind, f));
      active = f.previous;
    }
  });
  const decoder = new TextDecoder('utf-8', { fatal:true });
  for await (const chunk of fs.createReadStream(path, { highWaterMark:16384 })) p.write(decoder.decode(chunk, { stream:true }));
  p.write(decoder.decode()).close();
  const signals = new Set(meta.changeFlags.map(f => f.value.toLowerCase()));
  if (meta.sections.includes('ИзмененияПакетаПредложений')) signals.add('true');
  const meanings = new Set([...signals].map(s => ['true','1'].includes(s) ? 'changes' : ['false','0'].includes(s) ? 'full' : 'unknown'));
  meta.declaredScope = meanings.size === 1 ? [...meanings][0] : meanings.size ? 'mixed' : 'unknown';
  return meta;
}
async function validate(path) {
  try {
    await promisify(execFile)(process.execPath,['--max-old-space-size=96',__filename,path],
      { timeout:30000, killSignal:'SIGKILL', maxBuffer:4096, env:{} });
    return true;
  } catch { return false; }
}
module.exports = { parseXML, validate, FILE_LIMIT };
if (require.main === module) parseXML(process.argv[2]).catch(() => { process.exitCode = 1; });

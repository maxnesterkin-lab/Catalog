'use strict';
const {price}=require('./fast-catalog-discovery');
const uuidPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PRICE_LOOKUP_LIMIT=8;
const day=86400000;
function uuid(value){
  return typeof value==='string' && uuidPattern.test(value)?value.toLowerCase():null;
}
async function lookup(api,item,{probe=false}={}){
  const id=String(item.id);
  let externalId=uuid(item.externalId),searchPrice=null;
  if(!externalId || probe){
    const term=(item.sourceName || item.name || '').trim();
    if(term){
      const response=await api.get('v2/nomenclature/list',{searchString:term,withBalance:false,order:'after',pageSize:100},{fallbackOn500:true});
      const rows=response?.nomenclatures;
      if(response?.error || response?.errors || !rows || typeof rows!=='object')throw Object.assign(Error('Invalid price search response'),{code:'SABY_RESPONSE'});
      const list=Array.isArray(rows)?rows:('id' in rows?[rows]:Object.values(rows));
      if(list.some(row=>!row || typeof row!=='object'))throw Object.assign(Error('Invalid price search row'),{code:'SABY_RESPONSE'});
      const matches=list.filter(x=>!x.isParent && String(x.id)===id);
      if(matches.length>1)return {status:'ambiguous_id'};
      if(matches.length){
        const found=uuid(matches[0].externalId);
        if(found && externalId && found!==externalId)return {status:'uuid_conflict'};
        externalId=found??externalId;
        searchPrice=price(matches[0].cost);
        if(searchPrice!==null && !probe)return {status:'search',externalId,cost:searchPrice};
      }
    }
  }
  if(!externalId)return {status:'no_uuid',searchPrice};
  try{
    const card=await api.get('nomenclature/'+externalId,{},{fallbackOn500:true});
    if(!card || card.error || card.errors || card.isParent || String(card.id)!==id || (card.externalId!=null && uuid(card.externalId)!==externalId))
      return {status:'identity_mismatch',externalId:null};
    const cost=price(card.cost);
    return {status:cost===null?'no_card_price':'card',externalId,cost,searchPrice};
  }catch(error){
    if(error.status===404)return {status:'card_missing',externalId:null,searchPrice};
    if(error.status===500)return {status:'card_http_500',externalId,searchPrice};
    throw error;
  }
}
async function recoverPrices(api,snapshot,confirmed,now=Date.now(),available=()=>true){
  const due=[];
  for(const category of snapshot.categories)for(const group of category.items)for(const item of group.flavors){
    if(confirmed.has(String(item.id)))continue;
    const attempted=Date.parse(item.priceLookupAt)||0;
    const lastConfirmed=Date.parse(item.priceConfirmedAt || (item.priceStatus==='confirmed'?snapshot.updated:''))||0;
    if(now-attempted>=day && (!uuid(item.externalId) || now-lastConfirmed>=day))due.push({item,attempted});
  }
  due.sort((a,b)=>a.attempted-b.attempted);
  const results=[];
  for(const {item} of due.slice(0,PRICE_LOOKUP_LIMIT)){
    if(!available())break;
    let result;
    try{result=await lookup(api,item);}
    catch(error){
      if([400,401,404,422,429].includes(error.status) || error.status>=500)result={status:'http_'+error.status};
      else if(['SABY_NETWORK','SABY_RESPONSE'].includes(error.code))result={status:error.code.toLowerCase()};
      else throw error;
    }
    item.priceLookupAt=new Date(now).toISOString();
    if(result.externalId)item.externalId=result.externalId;
    else if(result.externalId===null)delete item.externalId;
    const id=String(item.id);
    if(price(result.cost)!==null)confirmed.set(id,{id,cost:result.cost});
    results.push({id,...result});
  }
  return {due:due.length,remaining:due.length-results.length,results};
}
module.exports={lookup,recoverPrices,uuid,PRICE_LOOKUP_LIMIT};

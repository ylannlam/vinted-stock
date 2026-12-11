import {variantForSize} from '../src/lib/library.js'
import {checkVariant,norm,moneyCents,quote,ruleDefaults} from '../src/lib/sheinRules.js'
import {allRows,checked,digest} from './shein-rule-store.js'
import {notifyCollector} from './collector-wake.js'

const historyPrefix=p=>'shein-price:'+digest([p.supplier_id,norm(p.supplier_sku),norm(p.color)])+':'
const sameGroup=(p,r)=>norm(r.quote_sku||p.supplier_sku)===norm(p.supplier_sku)&&norm(r.quote_color||p.color)===norm(p.color)
const oldest=(a,b)=>!a?b:!b?a:Date.parse(a.at)<=Date.parse(b.at)?a:b
function baseline(row){
  if(row?.price_record)return {first:row.price_record.first,at:row.price_record.at}
  return quote(row)?{first:quote(row),at:row.price_observed_at}:null
}
export async function variantObservations(db,ids){
  if(!ids.length)return []
  return allRows(()=>db.from('catalog_observations').select('id,product_id,size,color,price,observed_at')
    .in('product_id',ids).eq('price_scope','variant').eq('currency','EUR').not('price','is',null).neq('size','').order('observed_at').order('id'))
}
export function attachObservations(product,observations){
  if(!observations.length)return product
  const bySize=new Map()
  for(const obs of observations){
    if(obs.product_id!==product.id||norm(obs.color)!==norm(product.color)||!moneyCents(obs.price))continue
    const row=variantForSize(product,obs.size)
    if(row)bySize.set(row,oldest(bySize.get(row),{first:moneyCents(obs.price),at:obs.observed_at}))
  }
  return {...product,sizes:(product.sizes||[]).map(row=>{
    if(!bySize.has(row))return row
    return {...row,price_record:{...row.price_record,...oldest(baseline(row),bySize.get(row))}}
  })}
}
export async function recordCollection(db,result,prior){
  // Archive only committed quotes. Metadata for the new capture is committed with finish_catalog_collection.
  // A single product price does not depend on the colour: its history is kept even when no colour was read.
  if(prior?.supplier_sku&&(prior.color||prior.price_scope!=='variant')){
    const records=(prior.sizes||[]).filter(r=>sameGroup(prior,r)&&(prior.price_scope!=='variant'||r.quote_color)&&baseline(r))
    const entries=new Map(records.map(row=>{
      const id=historyPrefix(prior)+digest(norm(row.size))
      return [id,{id,value:{size:row.size,...baseline(row)}}]
    }))
    if(entries.size)checked(await db.from('scalency_settings').upsert([...entries.values()],{onConflict:'id',ignoreDuplicates:true}))
  }
  if(!result.color&&result.price_scope==='variant')return result
  const prefix=historyPrefix(result)
  const [book,observations]=await Promise.all([
    db.from('scalency_settings').select('value').like('id',prefix+'%').then(checked),
    prior?.id?variantObservations(db,[prior.id]):[]
  ])
  const same=prior&&historyPrefix(prior)===prefix
  const legacy={...result,id:prior?.id}
  const manual=attachObservations(legacy,observations)
  const sizes=result.sizes.map((row,i)=>{
    const previous=same?variantForSize(prior,row.size):null
    const old=previous&&sameGroup(prior,previous)&&(prior.price_scope!=='variant'||previous.quote_color)?previous:null
    const archived=variantForSize({sizes:book.map(r=>r.value)},row.size)
    const first=oldest(oldest(archived,baseline(old)),baseline(manual.sizes[i]))
    if(!first)return row
    const stamp=Date.parse(row.price_observed_at),last=Date.parse(old?.price_observed_at)
    let streak=1
    if(quote(row)&&quote(row)===quote(old))streak=(old?.price_record?.streak||1)+(stamp-last>=30*60000?1:0)
    return {...row,quote_color:result.color,quote_sku:result.supplier_sku,price_record:{first:first.first,at:first.at,streak:Math.min(streak,100)}}
  })
  const product={...result,sizes,last_checked_at:result.observed_at,collection_status:'completed'}
  for(const row of sizes){
    const {reason}=checkVariant(product,row.size,{rules:ruleDefaults,now:Date.parse(result.observed_at)})
    if(reason==='history'||reason==='spread'){
      row.price_alert=reason
      const old=same?variantForSize(prior,row.size):null
      row.confirm_price=old?.price_alert!==reason||quote(old)!==quote(row)
    }
  }
  return {...result,sizes}
}
export async function requestPriceCheck(db,product,{user=null,confirmation=false}={}){
  if(!/^\d+$/.test(product.supplier_id))return false
  const key='product:'+product.supplier_id
  if(!confirmation){
    const cutoff=new Date(Date.now()-10*60000).toISOString()
    const recent=checked(await db.from('catalog_collection_jobs').select('id').eq('reference_key',key)
      .gte('manual_requested_at',cutoff).limit(1))
    if(recent.length)return false
  }
  const count=checked(await db.rpc('library_add_references',{p_source:'manual',p_user:user,p_refs:[{reference_key:key,
    input:product.supplier_url||'https://fr.shein.com/product-p-'+product.supplier_id+'.html',
    expected_supplier_id:product.supplier_id,expected_sku:product.supplier_sku}]}))
  if(count)await notifyCollector(db)
  return !!count
}

import {variantForSize} from '../src/lib/library.js'
import {checkVariant,reasonLabels,norm} from '../src/lib/sheinRules.js'
import {readRules} from './shein-rule-store.js'
import {attachObservations,variantObservations,requestPriceCheck} from './shein-quotes.js'
import {ScalencyError} from './scalency-api.js'
import {liftable,readPicked} from './hand-picked.js'

export async function inspectSupplier(db,product,size,salePrice,stage){
  const [policy,observations,meta]=await Promise.all([
    readRules(db),variantObservations(db,[product.id]),Object.hasOwn(product,'category')?null:
      db.from('catalog_product_meta').select('category').eq('product_id',product.id).maybeSingle()
  ])
  if(meta?.error)throw meta.error
  const item=meta?.data?.category?{...product,category:meta.data.category}:product
  return checkVariant(attachObservations(item,observations),size,{...policy,stage,salePrice})
}
export async function guardSupplierSend(db,row,source){
  if(source.stock||!source.product)return
  const p=source.product,sku=p.supplier_sku||row.fields.sku
  const result=await inspectSupplier(db,{...p,supplier_sku:sku},row.fields.size_text,row.fields.price,'publication')
  if(!result.reason||row.id&&liftable(result.reason)&&(await readPicked(db,[row.id])).has(row.id))return
  const firstAlert=['history','spread'].includes(result.reason)&&variantForSize(p,row.fields.size_text)?.price_alert!==result.reason
  if(result.reason==='unverified'||firstAlert)await requestPriceCheck(db,{...p,supplier_sku:sku},{user:row.owner_id||null})
  const label=reasonLabels[result.reason],why=norm(result.detail)===norm(label)?label:label+' · '+result.detail
  const error=new ScalencyError('Envoi en pause pour '+sku+' ('+row.fields.size_text+'). '+why+'. Photos et texte conservés.',409)
  // A fresh SHEIN reading was just requested: the lot waits for it instead of sending the listing back to the drafts.
  if(result.reason==='unverified'&&!['blocked','failed'].includes(p.collection_status))error.priceCheck=true
  throw error
}

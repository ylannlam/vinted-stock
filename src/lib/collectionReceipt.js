import {measurementAssessment} from './library.js'
import {norm,quote} from './sheinRules.js'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'

export function collectionReceipt(product){
  const at=Date.parse(product.last_checked_at)
  const rows=(product.sizes||[]).filter(r=>r.size&&r.availability!=='unavailable'&&!/\b(tall|curvy?|curve|petite|maternity|plus size)\b/i.test(r.size))
  const missingPrice=[],missingMeasures=[],conflicts=[]
  for(const row of rows){
    const time=Date.parse(row.price_observed_at)
    if(!quote(row)||!Number.isFinite(at)||Math.abs(time-at)>60000||
      row.quote_color&&norm(row.quote_color)!==norm(product.color)||row.quote_sku&&norm(row.quote_sku)!==norm(product.supplier_sku))missingPrice.push(row.size)
    const result=measurementAssessment(product,row.size)
    if(!result.measures.length)missingMeasures.push(row.size)
    for(const entry of [...result.conflicts,...(row.unconfirmed_measures||[])])conflicts.push(row.size+' · '+entry.name+' ('+entry.values.join(' / ')+')')
  }
  return {sizes:rows.length,photos:mergeGalleryPhotos([product.photo_url],product.photos).length,missingPrice,missingMeasures,conflicts}
}

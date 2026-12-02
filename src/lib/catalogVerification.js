import {sheinProduct,sheinSearchUrl} from './catalog.js'

// Older supplier codes can use a different format. Keep those already read on SHEIN.
export function verificationReference(product) {
  const link=sheinProduct(product.supplier_url)
  if(!link||link.supplier_id!==product.supplier_id)return null
  const supplierSku=product.supplier_sku?.trim()
  const candidates=[supplierSku,...(product.catalog_sku_links||[]).map(row=>row.sku?.trim())]
  const usable=candidates.filter(sku=>sheinSearchUrl(sku)&&/[a-z]/i.test(sku)&&/\d{6}/.test(sku))
  const verified=product.last_checked_at&&sheinSearchUrl(supplierSku)&&/[a-z0-9]/i.test(supplierSku)
  const distinct=new Set(usable.map(sku=>sku.toLowerCase()))
  const sku=verified?supplierSku:distinct.size===1?usable[0]:null
  if(!sku)return null
  return {reference_key:'product:'+link.supplier_id,input:link.supplier_url,expected_supplier_id:link.supplier_id,expected_sku:sku}
}

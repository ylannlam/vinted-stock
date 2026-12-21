import {saveOrderPage} from './scalency-order-store.js'
import {remote,remoteId,remoteLine,ScalencyError} from './scalency-api.js'
import {cacheItemRefs,saveListingSku} from './shop-refresh.js'

const same=(a,b)=>a!=null&&b!=null&&String(a).trim().toLowerCase()===String(b).trim().toLowerCase()
const checked=r=>{if(r.error)throw r.error;return r.data}
async function owner(db,account){
  const rows=checked(await db.from('scalency_records').select('remote_id,payload').eq('kind','accounts'))
  const found=rows.filter(r=>same(r.remote_id,account)||same(r.payload.login,account))
  if(found.length!==1)throw new ScalencyError('Impossible de confirmer le compte Scalency de cet article.',409)
  return {id:found[0].remote_id,login:found[0].payload.login}
}
export async function writeSaleSku(db,body,request=remote,{backfill=false}={}){
  const sku=typeof body.sku==='string'?body.sku.trim():''
  if(!sku||sku.length>200||!body.account||!body.id||!['listing','sale'].includes(body.kind)||body.kind==='sale'&&!body.line)
    throw new ScalencyError('Référence ou article invalide.')
  const id=remoteId(body.id),acct=await owner(db,body.account)
  if(body.kind==='listing'){
    if(backfill){
      const {data}=await request('item-refs',{query:{account_id:acct.id,vinted_id:id,limit:100}})
      if(!Array.isArray(data))throw new ScalencyError('Références Scalency illisibles.',502)
      const exact=data.filter(r=>String(r.vinted_id)===id&&same(r.account_id,acct.id))
      if(exact.some(r=>r.sku&&r.sku!==sku))return {...body,conflict:true}
      if(exact.some(r=>r.sku===sku)){await cacheItemRefs(db,exact);return {...body,already:true}}
      const ad=await request('items/'+id,{query:{account_id:acct.id}})
      if(!same(ad?.account_id,acct.id)||String(ad?.id)!==id)throw new ScalencyError('Annonce à vérifier.',409)
      if(ad.sku&&ad.sku!==sku)return {...body,conflict:true}
    }
    return {...body,...await saveListingSku(db,{id,sku,accountId:acct.id},request)}
  }
  const lineId=remoteLine(body.line)
  function match(order){
    const lines=order?.items?.filter(i=>String(i.id)===lineId)
    if(String(order?.id)!==id||!(same(order.account,acct.login)||same(order.account,acct.id)||same(order.account_id,acct.id))||lines?.length!==1)
      throw new ScalencyError('Scalency ne retrouve pas cet article dans la vente de ce compte.',409)
    return lines[0]
  }
  const path='orders/'+id
  let readAt=new Date().toISOString(),order=await request(path),line=match(order)
  if(backfill&&line.sku&&line.sku!==sku)return {...body,conflict:true}
  const already=line.sku===sku
  let ref
  if(!already){
    const result=await request('item-refs',{method:'POST',body:{items:[{item_id:lineId,account_id:acct.id,sku}]}})
    ref=result?.data?.find(r=>r.sku===sku&&(!r.account_id||same(r.account_id,acct.id))&&
      (String(r.item_id)===lineId||line.vinted_id!=null&&String(r.vinted_id)===String(line.vinted_id)))
    if(!ref)throw new ScalencyError('Scalency n’a pas confirmé la référence de cet article. Relis la vente avant de réessayer.',502)
    readAt=new Date().toISOString();order=await request(path);line=match(order)
    if(line.sku!==sku)throw new ScalencyError('Le SKU envoyé n’est pas encore visible sur cette ligne dans Scalency. Actualise la vente.',409)
  }
  let cachePending=false
  try{
    await cacheItemRefs(db,[{...ref,account_id:acct.id,item_id:lineId,vinted_id:ref?.vinted_id,sku,updated_at:ref?.updated_at||readAt}])
    await saveOrderPage(db,[order],readAt)
  }catch{cachePending=true}
  return {kind:'sale',account:body.account,id,line:lineId,sku,already,cachePending}
}

export async function syncArchiveSku(db,id,sku){
  if(!sku)return {}
  try{
    const matches=checked(await db.from('scalency_order_entries').select('login,order_id,line_id').eq('archive_line',id).limit(2))
    if(matches.length!==1)return {skuNotice:matches.length?'SKU enregistré ici. Plusieurs lignes Scalency correspondent à cette archive.':'SKU enregistré ici. Cette archive n’est pas reliée à une vente Scalency.'}
    const row=matches[0]
    const result=await writeSaleSku(db,{kind:'sale',account:row.login,id:row.order_id,line:row.line_id,sku})
    return {skuNotice:result.cachePending?'SKU confirmé sur Scalency. Actualisation locale en attente.':'SKU confirmé sur Scalency.'}
  }catch{return {skuNotice:'SKU enregistré ici. La transmission à Scalency reste à vérifier. Réessaie depuis la fiche de vente.'}}
}

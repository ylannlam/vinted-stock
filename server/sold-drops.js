import {readAll,readParts} from './paged-read.js'
import {closedLine,orderClosure,preferOrder} from '../src/lib/scalencyOrderStatus.js'
import {dropLink,isDropSku} from '../src/lib/realArticles.js'
import {freshLinkKey,freshLinks} from './sold-fresh.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
// Une annonce Vinted, d'après son numéro. Autre chose qu'un numéro : pas de lien.
export const vintedAd=id=>/^\d{1,15}$/.test(String(id??''))?'https://www.vinted.fr/items/'+id:null
// Les annonces vendues d'après les ventes elles-mêmes. La fiche d'une annonce peut manquer ici, ou rester « en ligne » chez
// Scalency après la vente (30/12/2026 : 2 ventes de lilyaapm absentes de « Vendues »). Une vente annulée ou retournée ne
// compte pas ; de deux copies d'une même vente, la plus récente décide.
export async function soldInOrders(db,ids){
  const wanted=new Set([...ids].map(String)),sold=new Set(),latest=new Map()
  if(!wanted.size)return sold
  const rows=await readAll(()=>db.from('scalency_records').select('payload').eq('kind','orders').not('sort_at','is',null).order('remote_id').order('account'))
  for(const {payload:order} of rows){
    const key=String(order.vinted_transaction_id||order.id)
    if(preferOrder(order,latest.get(key)))latest.set(key,order)
  }
  for(const order of latest.values())if(!orderClosure(order))
    for(const line of order.items||[])if(wanted.has(String(line.vinted_id))&&!closedLine(line))sold.add(String(line.vinted_id))
  return sold
}
// Où commander chaque article vendu repris d'un concurrent : le lien Temu ou SHEIN gardé avec son annonce, retrouvé par son SKU.
// Un plus : sa lecture en panne ne doit jamais cacher les ventes. Le lien moins cher trouvé au moment de la vente (sold-fresh.js) passe
// devant ; sans lui, ou s'il ne se lit pas, l'ancien reste.
// Avec lui, les deux annonces Vinted (demandé le 02/01/2027) : celle de l'utilisateur qui s'est vendue (adUrl) et celle du concurrent
// dont elle est reprise (rivalUrl).
export async function addDropLinks(db,sales){
  const lines=sales.flatMap(s=>[...s.lines||[],...(s.article?[s.article]:[])]).filter(line=>isDropSku(line.sku)),keyOf=line=>String(line.sku).trim().toUpperCase()
  if(!lines.length)return
  try{
    const rows=(await readParts([...new Set(lines.map(keyOf))],part=>db.from('listing_drafts').select('fields,vinted_id').in('fields->>sku',part).then(checked))).flat()
    const links=new Map(rows.map(r=>[r.fields?.sku,dropLink(r.fields?.drop?.temu)?.url]))
    const fresh=links.size?await freshLinks(db).catch(error=>{console.warn('fresh_links_failed',{code:error?.code||'unknown'});return new Map()}):new Map()
    for(const line of lines)if(links.get(keyOf(line)))line.dropUrl=line.id&&fresh.get(freshLinkKey(line.sku,line.id))||links.get(keyOf(line))
    const ads=new Map(rows.map(r=>[String(r.fields?.sku||'').trim().toUpperCase(),r]))
    for(const line of lines){
      const ad=ads.get(keyOf(line)),mine=vintedAd(ad?.vinted_id),theirs=vintedAd(ad?.fields?.drop?.sale)
      if(mine)line.adUrl=mine
      if(theirs)line.rivalUrl=theirs
    }
  }catch(error){console.warn('drop_links_failed',{code:error?.code||'unknown'})}
}

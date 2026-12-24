import {readPurchaseMatches} from './shein-sales.js'
import {returnStage} from '../src/lib/sheinReturns.js'

// Prix d'achat réel de chaque vente, repris de la commande SHEIN qui l'a servie. Seulement un prix payé lu sur la commande :
// jamais un prix catalogue, jamais un montant partagé au hasard. Un coût saisi ou vérifié à la main n'est jamais touché :
// « sale-costs:auto » garde les valeurs posées ici, et elles seules peuvent être corrigées ensuite.
export const autoKey='sale-costs:auto'
export const fillEvery=10*60000
const checked=r=>{if(r.error)throw r.error;return r.data}
const cents=n=>Math.round(Number(n)*100)/100
const keyOf=(sale,line)=>sale+'|'+line

// Prix payé de l'exemplaire n° i d'une ligne de commande ; null quand la commande ne le dit pas.
export function unitPaid(item,i=0){
  const paid=Array.isArray(item?.paid_amounts)?item.paid_amounts:[],n=paid.length===Number(item?.quantity||1)?paid[i]:null
  const price=item?.unit_price??n
  return price!=null&&Number.isFinite(Number(price))&&Number(price)>0?cents(price):null
}
// vente|ligne → coût payé. Une robe renvoyée à SHEIN ne coûte plus rien à la vente ; une ligne servie à moitié reste à renseigner.
export function purchaseCosts(m){
  const costs=new Map()
  for(const [id,list] of m.matches){
    const item=m.items.get(id)
    if(!item||returnStage(item.status_text))continue
    list.forEach((s,i)=>{
      const key=keyOf(s.sale,s.sale_line),old=costs.get(key)||{sale:s.sale,line:s.sale_line,need:s.units||1,units:0,cost:0},price=unitPaid(item,i)
      costs.set(key,{...old,units:old.units+1,cost:old.cost===null||price===null?null:cents(old.cost+price)})
    })
  }
  return new Map([...costs].filter(([,c])=>c.cost!==null&&c.units>=c.need))
}
export async function fillSaleCosts(db,user,{read=readPurchaseMatches,now=Date.now()}={}){
  const state=checked(await db.from('scalency_settings').select('value').eq('id',autoKey).maybeSingle())?.value
  if(state&&now-Date.parse(state.at)<fillEvery)return {filled:0,skipped:true}
  const costs=purchaseCosts(await read(db,user)),values={...(state?.values||{})},sales=[...new Set([...costs.values()].map(c=>c.sale))]
  const saved=new Map(),archive=new Map()
  for(let i=0;i<sales.length;i+=80){
    const ids=sales.slice(i,i+80)
    const [rows,entries]=await Promise.all([
      db.from('scalency_sale_costs').select('order_id,line_id,actual_cost,finance_confirmed').in('order_id',ids).then(checked),
      db.from('scalency_order_entries').select('order_id,line_id,archive_line').in('order_id',ids).not('archive_line','is',null).then(checked)])
    for(const r of rows)saved.set(keyOf(r.order_id,r.line_id),r)
    const lines=[...new Set(entries.map(e=>e.archive_line))]
    const old=new Map((lines.length?checked(await db.from('sales_lines').select('id,actual_cost,notes').in('id',lines)):[]).map(l=>[l.id,l]))
    for(const e of entries)if(old.has(e.archive_line))archive.set(keyOf(e.order_id,e.line_id),old.get(e.archive_line))
  }
  const fresh=[]
  let filled=0
  for(const [key,{sale,line,cost}] of costs){
    const row=saved.get(key),auto=values[key]
    if(!row){
      if(archive.get(key)?.actual_cost!=null)continue
      // La ligne cache désormais l'ancienne fiche : sa note est reprise.
      fresh.push({order_id:sale,line_id:line,actual_cost:cost,notes:archive.get(key)?.notes||''});values[key]=cost
    }else if(!row.finance_confirmed&&(row.actual_cost==null?auto==null:auto!=null&&cents(row.actual_cost)===auto&&auto!==cost)){
      let change=db.from('scalency_sale_costs').update({actual_cost:cost}).eq('order_id',sale).eq('line_id',line).eq('finance_confirmed',false)
      change=row.actual_cost==null?change.is('actual_cost',null):change.eq('actual_cost',row.actual_cost)
      if(checked(await change.select('order_id')).length){values[key]=cost;filled++}
    }
  }
  // Une saisie faite au même instant gagne : la ligne déjà là n'est pas remplacée.
  if(fresh.length)filled+=checked(await db.from('scalency_sale_costs').upsert(fresh,{onConflict:'order_id,line_id',ignoreDuplicates:true}).select('order_id')).length
  checked(await db.from('scalency_settings').upsert({id:autoKey,value:{at:new Date(now).toISOString(),values}},{onConflict:'id'}))
  return {filled}
}

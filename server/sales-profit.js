import {readAll} from './paged-read.js'
import {parisToUtc} from '../src/lib/publicationPlan.js'
import {profitRanking} from '../src/lib/salesProfit.js'

// Bornes du mois à l'heure de Paris. Mois vide : toute la période suivie.
export function monthBounds(month){
  if(!month)return null
  const [y,m]=month.split('-').map(Number),next=m===12?(y+1)+'-01':y+'-'+String(m+1).padStart(2,'0')
  return [new Date(parisToUtc(month+'-01',0)).toISOString(),new Date(parisToUtc(next+'-01',0)).toISOString()]
}
// Les robes les plus vendues du mois, les ventes annulées déjà exclues. Le calcul fait en base gardait d'abord les dix robes
// aux montants vérifiés : une robe vendue bien plus souvent pouvait manquer à la liste.
export async function topSellers(db,month='',limit=10){
  const bounds=monthBounds(month),cents=v=>Math.round(Number(v||0)*100),skus=new Map()
  const lines=await readAll(()=>{
    const q=db.from('scalency_finance_lines').select('id,sku,title,currency,actual_cost,fees_amount,refund_amount,revenue')
    return (bounds?q.gte('sale_date',bounds[0]).lt('sale_date',bounds[1]):q).order('sale_date',{ascending:false}).order('id')
  })
  for(const line of lines){
    const sku=String(line.sku||'').trim(),key=sku.toLowerCase()+'\n'+line.currency
    if(!sku)continue
    if(!skus.has(key))skus.set(key,{sku,currency:line.currency,title:line.title||'',quantity:0,coef_count:0,coef_revenue:0,coef_cost:0})
    const row=skus.get(key);row.quantity++
    if(Number(line.actual_cost)>0&&line.revenue!=null){row.coef_count++;row.coef_revenue+=cents(line.revenue)-cents(line.fees_amount)-cents(line.refund_amount);row.coef_cost+=cents(line.actual_cost)}
  }
  return [...skus.values()].sort((a,b)=>b.quantity-a.quantity||a.sku.localeCompare(b.sku)).slice(0,limit).map(r=>({...r,coef_revenue:r.coef_revenue/100,coef_cost:r.coef_cost/100}))
}
export async function readProfit(db,month=''){
  const bounds=monthBounds(month),within=(q,column)=>bounds?q.gte(column,bounds[0]).lt(column,bounds[1]):q
  const [lines,orders]=await Promise.all([
    readAll(()=>within(db.from('scalency_finance_lines').select('id,sku,title,account_login,currency,actual_cost,fees_amount,refund_amount,revenue,order,account'),'sale_date').order('sale_date',{ascending:false}).order('id')),
    readAll(()=>within(db.from('scalency_records').select('remote_id,account,status:payload->>normalized_status,state:payload->>state').eq('kind','orders'),'sort_at').order('remote_id').order('account'))
  ])
  return {month,...profitRanking(lines,orders)}
}

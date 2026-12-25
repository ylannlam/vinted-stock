import {readAll} from './paged-read.js'
import {parisToUtc} from '../src/lib/publicationPlan.js'
import {profitRanking} from '../src/lib/salesProfit.js'

// Bornes du mois à l'heure de Paris. Mois vide : toute la période suivie.
export function monthBounds(month){
  if(!month)return null
  const [y,m]=month.split('-').map(Number),next=m===12?(y+1)+'-01':y+'-'+String(m+1).padStart(2,'0')
  return [new Date(parisToUtc(month+'-01',0)).toISOString(),new Date(parisToUtc(next+'-01',0)).toISOString()]
}
export async function readProfit(db,month=''){
  const bounds=monthBounds(month),within=(q,column)=>bounds?q.gte(column,bounds[0]).lt(column,bounds[1]):q
  const [lines,orders]=await Promise.all([
    readAll(()=>within(db.from('scalency_finance_lines').select('id,sku,title,account_login,currency,actual_cost,fees_amount,refund_amount,revenue,order,account'),'sale_date').order('sale_date',{ascending:false}).order('id')),
    readAll(()=>within(db.from('scalency_records').select('remote_id,account,status:payload->>normalized_status,state:payload->>state').eq('kind','orders'),'sort_at').order('remote_id').order('account'))
  ])
  return {month,...profitRanking(lines,orders)}
}

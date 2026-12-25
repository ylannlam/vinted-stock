// Classement par bénéfice. Bénéfice d'une vente = prix de vente − frais − remboursement − prix payé chez SHEIN.
// Règles du projet : aucun montant inventé (une vente sans prix d'achat connu ne compte pas dans le bénéfice),
// et une vente n'est « acquise » que terminée sur Vinted. Tant qu'elle est en cours elle peut encore être annulée :
// son bénéfice est montré à part, « attendu », jamais additionné au bénéfice acquis.
const cancelledStatus=new Set(['cancelled','refunded','returning','returned','expired','suspended'])
const cancelledState=new Set(['expired','cancelled','returning','suspended'])
export const orderOutcome=o=>!o?'done':cancelledStatus.has(o.status)||cancelledState.has(o.state||'')?'cancelled':o.status==='completed'?'done':'open'
const cents=v=>Math.round(Number(v)*100)
const blank=key=>({key,title:'',done:0,open:0,cancelled:0,revenue:0,margin:0,known:0,spent:0,earned:0,expected:0,expectedKnown:0,unknown:0})
const euros=row=>({...row,revenue:row.revenue/100,margin:row.margin/100,spent:row.spent/100,earned:row.earned/100,expected:row.expected/100,
  // Ce que rapporte 1 € d'achat, sur les ventes terminées au prix d'achat connu.
  coefficient:row.spent>0?Math.round(row.earned/row.spent*100)/100:null,
  // Part des commandes qui ont fini annulées, toutes commandes de la période comprises.
  cancelRate:row.done+row.open+row.cancelled>0?Math.round(row.cancelled/(row.done+row.open+row.cancelled)*100):null})
const orderKey=(account,id)=>String(account||'').toLowerCase()+'\n'+id
// lines : scalency_finance_lines (une par robe vendue, annulées déjà exclues). orders : miroir des commandes de la période.
export function profitRanking(lines=[],orders=[]){
  const status=new Map(orders.map(o=>[orderKey(o.account,o.remote_id),o]))
  const skus=new Map(),accounts=new Map(),totals=blank('total')
  const bucket=(map,key)=>{if(!map.has(key))map.set(key,blank(key));return map.get(key)}
  let other=0
  for(const line of lines){
    if(line.currency&&line.currency!=='EUR'){other++;continue}
    const outcome=line.order?orderOutcome(status.get(orderKey(line.account,line.order))||{status:'unknown'}):'done'
    if(outcome==='cancelled')continue
    const sku=String(line.sku||'').trim(),revenue=line.revenue==null?null:cents(line.revenue)
    const net=revenue==null?null:revenue-cents(line.fees_amount||0)-cents(line.refund_amount||0)
    const cost=Number(line.actual_cost)>0?cents(line.actual_cost):null
    for(const row of [totals,bucket(accounts,line.account_login||line.account||''),...(sku?[bucket(skus,sku.toLowerCase())]:[])]){
      if(!row.title&&row.key===sku.toLowerCase()){row.title=line.title||'';row.sku=sku}
      row[outcome]++
      if(net!=null&&outcome==='done')row.revenue+=net
      if(net==null||cost==null){row.unknown++;continue}
      if(outcome==='done'){row.margin+=net-cost;row.known++;row.spent+=cost;row.earned+=net}
      else{row.expected+=net-cost;row.expectedKnown++}
    }
  }
  // Les annulations ne sont plus dans les lignes de vente : elles viennent du miroir, par compte.
  for(const o of orders)if(orderOutcome(o)==='cancelled'){bucket(accounts,o.account||'').cancelled++;totals.cancelled++}
  const rank=map=>[...map.values()].filter(r=>r.done+r.open>0||r.cancelled>0).map(euros)
    .sort((a,b)=>b.margin-a.margin||b.expected-a.expected||b.done+b.open-(a.done+a.open)||String(a.key).localeCompare(String(b.key),'fr'))
  return {totals:euros(totals),skus:rank(skus),accounts:rank(accounts),other}
}

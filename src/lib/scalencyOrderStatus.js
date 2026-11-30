const text=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/[-_]/g,' ')
const closedCodes=new Map(Object.entries({
  cancelled:'cancelled',canceled:'cancelled',annule:'cancelled',annulee:'cancelled',refunded:'refunded',rembourse:'refunded',remboursee:'refunded',
  returned:'returned',retourne:'returned',retournee:'returned',returning:'returning','retour en cours':'returning',expired:'expired',expire:'expired',expiree:'expired',suspended:'suspended',suspendu:'suspended',suspendue:'suspended'
}))
function closedStatus(value){
  const label=text(value)
  return closedCodes.get(label)||closedCodes.get(label.match(/^(?:(?:la )?(?:vente|transaction|commande) (?:a ete |est )?)?(annulee?|remboursee?|retournee?|expiree?|suspendue?)(?: par\b.*| automatiquement|[.!])?$/)?.[1])
}
export function orderClosure(order){
  const direct=[order.normalized_status,order.status,order.state,order.status_fr,order.label].map(closedStatus).find(Boolean)
  if(direct)return direct
  const lines=order.items||order.lines||[]
  if(lines.length&&lines.every(line=>closedStatus(line.state)))return closedStatus(lines[0].state)
  return null
}
export const closedLine=line=>Boolean(closedStatus(line.state))
export function preferOrder(next,previous){
  if(!previous)return true
  const stamp=r=>Date.parse(r.status_updated_at||r.updated||r.order_date||r.date)||0
  return stamp(next)!==stamp(previous)?stamp(next)>stamp(previous):!!orderClosure(next)&&!orderClosure(previous)
}

export function orderLabel(order){
  const closed=orderClosure(order)
  if(!closed||closedStatus(order.status_fr))return order.status_fr
  return {cancelled:'Annulée',returned:'Retournée',refunded:'Remboursée',returning:'Retour en cours',expired:'Expirée',suspended:'Suspendue'}[closed]
}

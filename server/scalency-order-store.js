import {snapshot} from './scalency-api.js'
import {orderClosure} from '../src/lib/scalencyOrderStatus.js'

const rowKey=r=>JSON.stringify([r.account,r.remote_id])
export async function saveOrderPage(db,orders,seenAt=new Date().toISOString(),{cancelled=false}={}){
  const rows=orders.map(order=>snapshot('orders',order,seenAt))
  const totals={read:rows.length,added:0,statusChanged:0}
  for(let n=0;n<rows.length;n+=40){
    const batch=rows.slice(n,n+40)
    const {data,error}=await db.from('scalency_records').select('account,remote_id,payload').eq('kind','orders').in('remote_id',batch.map(r=>r.remote_id))
    if(error)throw error
    const old=new Map(data.map(r=>[rowKey(r),r.payload]))
    for(const [index,row] of batch.entries()){
      const prior=old.get(rowKey(row)),next=row.payload
      if(cancelled&&!orderClosure(next)){next.normalized_status='cancelled';next.status_fr='Annulée'}
      if(prior){
        // An older list or webhook response must not reopen a cancelled sale.
        const before=Date.parse(prior.status_updated_at)||0,after=Date.parse(next.status_updated_at)||0
        const closed=orderClosure(prior)
        const final=['cancelled','returned','refunded','expired'].includes(closed)
        if(!cancelled&&(before>after||final&&!orderClosure(next)&&before>=after)){
          for(const key of ['state','normalized_status','status_fr','status_updated_at','has_label','packed_at']){
            if(prior[key]!=null)next[key]=prior[key]
          }
          if(closed)next.normalized_status=closed
        }
        if(!Array.isArray(orders[n+index].items)&&prior.items)next.items=prior.items
        if(prior.normalized_status!==next.normalized_status||prior.state!==next.state)totals.statusChanged++
      }else totals.added++
    }
    const written=await db.from('scalency_records').upsert(batch,{onConflict:'kind,account,remote_id'})
    if(written.error)throw written.error
  }
  return totals
}

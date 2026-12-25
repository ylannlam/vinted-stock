import {snapshot} from './scalency-api.js'
import {orderClosure} from '../src/lib/scalencyOrderStatus.js'
import {readAll,readParts} from './paged-read.js'

const rowKey=r=>JSON.stringify([r.account,r.remote_id])
// Same content whatever the key order (the database stores objects with its own key order).
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v
export const shown=payload=>JSON.stringify(stable(payload))

const HOUR=3600000,DAY=24*HOUR
// 03/12/2026 : Scalency a donné un nouveau numéro à 32 ventes. L'ancienne copie, qu'il ne renvoie plus, restait figée
// « à envoyer » dans le site : 23 ventes annulées comptées en revenu et 9 ventes comptées deux fois (1 321 € de trop
// au Budget, relevé le 25/12/2026). Une copie est périmée quand sa jumelle (même compte, même transaction Vinted) a été
// relue au dernier passage complet et qu'elle-même n'a plus été vue depuis plus d'un jour avant ce passage.
// Deux copies relues toutes les deux : on ne sait pas laquelle est la bonne, rien ne bouge.
export function staleTwins(rows,fullAt){
  const end=Date.parse(fullAt)
  if(!Number.isFinite(end))return []
  const seen=r=>Date.parse(r.seen_at)||0,groups=new Map()
  for(const r of rows){
    if(r.tx==null||r.tx==='')continue
    const k=JSON.stringify([r.account,String(r.tx)])
    if(!groups.has(k))groups.set(k,[])
    groups.get(k).push(r)
  }
  const out=[]
  for(const list of groups.values()){
    if(list.length<2)continue
    const live=list.reduce((a,b)=>seen(b)>seen(a)?b:a)
    if(seen(live)<end-HOUR)continue
    for(const r of list)if(r!==live&&seen(r)<end-DAY)out.push({stale:r,live})
  }
  return out
}
// La copie périmée n'est pas supprimée : elle prend l'état de la vente d'aujourd'hui (une annulation libère ainsi la
// robe qui lui était réservée) et sort des listes de la période (sort_at vide). Si Scalency la renvoie un jour, la
// lecture suivante la remet à sa place.
export async function retireOrderTwins(db,fullAt,start,now=new Date().toISOString()){
  const rows=await readAll(()=>db.from('scalency_records').select('account,remote_id,seen_at,tx:payload->>vinted_transaction_id')
    .eq('kind','orders').gte('sort_at',start).order('remote_id').order('account'))
  const pairs=staleTwins(rows,fullAt)
  if(!pairs.length)return 0
  const ids=[...new Set(pairs.flatMap(p=>[String(p.stale.remote_id),String(p.live.remote_id)]))]
  const full=(await readParts(ids,async part=>{
    const r=await db.from('scalency_records').select('account,remote_id,payload').eq('kind','orders').in('remote_id',part)
    if(r.error)throw r.error
    return r.data
  })).flat()
  const payloads=new Map(full.map(r=>[rowKey(r),r.payload]))
  let retired=0
  for(let n=0;n<pairs.length;n+=8)await Promise.all(pairs.slice(n,n+8).map(async({stale,live})=>{
    const old=payloads.get(rowKey(stale)),current=payloads.get(rowKey(live))
    if(!old||!current)return
    const payload={...old,replaced_by:String(live.remote_id),replaced_at:now}
    for(const key of ['state','normalized_status','status_fr','status_updated_at'])if(current[key]!=null)payload[key]=current[key]
    // Relue entre-temps (seen_at a changé) : elle n'est plus périmée, on n'y touche pas.
    const r=await db.from('scalency_records').update({payload,sort_at:null}).eq('kind','orders').eq('account',stale.account).eq('remote_id',stale.remote_id).eq('seen_at',stale.seen_at)
    if(r.error)throw r.error
    retired++
  }))
  return retired
}
export async function saveOrderPage(db,orders,seenAt=new Date().toISOString(),{cancelled=false,now=Date.now()}={}){
  const rows=orders.map(order=>snapshot('orders',order,seenAt))
  const totals={read:rows.length,added:0,statusChanged:0,changed:0}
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
        // « Expirée » veut seulement dire « date limite dépassée ». Si l'acheteuse accepte ensuite un délai, Scalency
        // renvoie la vente ouverte avec une date limite plus tardive, encore à venir, sans toucher à la date de son
        // statut : elle se rouvre, sinon elle manquerait dans « À expédier » jusqu'à son annulation.
        const due=Date.parse(next.deadline)
        const extended=closed==='expired'&&!orderClosure(next)&&after>=before&&due>now&&due>(Date.parse(prior.deadline)||0)
        if(!cancelled&&!extended&&(before>after||final&&!orderClosure(next)&&before>=after)){
          for(const key of ['state','normalized_status','status_fr','status_updated_at','has_label','packed_at']){
            if(prior[key]!=null)next[key]=prior[key]
          }
          if(closed)next.normalized_status=closed
        }
        if(!Array.isArray(orders[n+index].items)&&prior.items)next.items=prior.items
        if(prior.normalized_status!==next.normalized_status||prior.state!==next.state)totals.statusChanged++
        if(shown(prior)!==shown(next))totals.changed++
      }else{totals.added++;totals.changed++}
    }
    const written=await db.from('scalency_records').upsert(batch,{onConflict:'kind,account,remote_id'})
    if(written.error)throw written.error
  }
  return totals
}

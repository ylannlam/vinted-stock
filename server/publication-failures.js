import {readBoardRows} from './team-board.js'

// « À vérifier » : une mise en ligne ratée depuis moins de trois jours et jamais réussie depuis.
// Scalency garde ses échecs pour toujours, sauvegardes internes comprises : sans cette limite, l'alerte ne redescend jamais.
export const failureDays=3
const failed=new Set(['failed','error','attention','needs_review']),dropped=new Set(['cancelled','canceled','skipped'])
const time=v=>Date.parse(v)||0
const seen=j=>time(j.done_at)||time(j.updated_at)||time(j.created_at)
const title=j=>String(j.title||'').normalize('NFKC').trim().toLowerCase()
const same=(a,b)=>String(a.account_id??a.account)===String(b.account_id??b.account)&&(!!a.item_id&&String(a.item_id)===String(b.item_id)||!!title(a)&&title(a)===title(b))
export function recentFailures(rows,now=Date.now()){
  const job=r=>({account:r.account,...r.payload})
  return rows.filter(r=>{
    const j=job(r)
    if(!failed.has(j.status)||!['publish','relist'].includes(j.type)||now-seen(j)>=failureDays*86400000)return false
    return !rows.some(o=>{const x=job(o);return o!==r&&!failed.has(x.status)&&!dropped.has(x.status)&&same(x,j)&&time(x.created_at)>=time(j.created_at)})
  }).sort((a,b)=>seen(job(b))-seen(job(a)))
}
export async function readRecentFailures(db,now=Date.now()){
  // Une marge d'un jour : l'heure de relevé peut suivre de peu celle de l'échec.
  const since=new Date(now-(failureDays+1)*86400000).toISOString()
  return recentFailures(await readBoardRows(()=>db.from('scalency_records').select('*',{count:'exact'}).eq('kind','jobs')
    .in('payload->>type',['publish','relist']).gte('sort_at',since).order('account').order('remote_id')),now)
}

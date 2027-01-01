// Les heures déjà prises sur chaque compte, d'où qu'elles viennent : annonces en file chez Scalency, annonces du site en cours
// d'envoi ou programmées (robes du Catalogue, lots, articles), annonces réparties qui attendent leurs photos, et celles qui
// viennent de partir. Deux départs d'un même compte gardent 45 minutes d'écart.
import {readAll} from './paged-read.js'
import {parisDate,parisToUtc} from '../src/lib/publicationPlan.js'

export const slotGap=45*60000
const ended=new Set(['done','failed','skipped','cancelled'])
// account : un seul compte ; except : l'annonce qui cherche son heure. Rend compte → heures, dans l'ordre.
export async function takenTimes(db,{account=null,except=null,now=Date.now()}={}){
  const since=now-slotGap,from=new Date(since).toISOString(),only=(q,key)=>account?q.eq(key,account):q
  const draft=states=>()=>only(db.from('listing_drafts').select('id,state,scheduled_at,published_at,updated_at,account:fields->>account_id,job:payload->>scalency_job_id').in('state',states),'fields->>account_id')
  const jobs=()=>only(db.from('scalency_records').select('account,remote_id,payload').eq('kind','jobs').eq('payload->>type','publish'),'account')
  const [waiting,online,planned,open,gone]=await Promise.all([
    readAll(()=>draft(['preparing','scheduled','attention'])().order('id')),
    readAll(()=>draft(['published'])().gte('published_at',from).order('id')),
    readAll(()=>only(db.from('listing_drafts').select('id,plan:fields->drop->plan').eq('state','draft').not('fields->drop->>plan','is',null),'fields->drop->plan->>account').order('id')),
    readAll(()=>jobs().not('payload->>status','in','(done,failed,skipped,cancelled)').order('remote_id').order('account')),
    readAll(()=>jobs().eq('payload->>status','done').gte('sort_at',from).order('remote_id').order('account')),
  ])
  const found=new Map(),add=(id,value)=>{const t=Date.parse(value||'');if(id&&t>=since)found.set(id,(found.get(id)||new Set()).add(t))}
  const queued=new Set()
  for(const {account:id,remote_id,payload:p} of open)if(!ended.has(p?.status)){queued.add(String(remote_id));add(id,p?.not_before||p?.created_at)}
  for(const {account:id,payload:p} of gone)add(id,p?.done_at||p?.updated_at)
  for(const d of waiting){
    // Scalency peut avoir repoussé l'annonce : l'heure de sa propre file compte, pas celle de notre fiche.
    // Revenue de Scalency avec son reçu (refusée, annulée) : elle ne partira pas, son heure est libre.
    if(d.id===except||d.job&&(d.state==='attention'||queued.has(String(d.job))))continue
    add(d.account,d.scheduled_at||(d.state==='preparing'?d.updated_at:null))
  }
  for(const d of online)add(d.account,d.published_at)
  for(const d of planned)if(d.id!==except&&!d.plan?.stopped)add(d.plan?.account,d.plan?.at)
  return new Map([...found].map(([id,times])=>[id,[...times].sort((a,b)=>a-b)]))
}
// La première heure à partir de « at » qui garde 45 minutes avec toutes les autres. Repoussée après minuit : le matin à 9 h.
export function clearHour(at,times){
  const list=[...times].sort((a,b)=>a-b),day=parisDate(at)
  let time=at
  const clear=()=>{for(const other of list)if(Math.abs(time-other)<slotGap)time=other+slotGap}
  clear()
  if(parisDate(time)!==day){
    const morning=parisToUtc(parisDate(time),9*60)
    if(time<morning){time=morning;clear()}
  }
  return time
}

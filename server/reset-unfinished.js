import {AppError,isId} from './dotb.js'
import {clearPreparations,pendingQueue} from './shein-preparations.js'

const check=r=>{if(r.error)throw r.error;return r.data}

// Fresh start, admin only: removes the caller's drafts that never left the site and every unfinished preparation of
// the listed accounts. Nothing sent to Vinted, Scalency or Dotb is touched, and no article is marked as refused.
export async function resetUnfinished(db,user,{drafts=[],accounts=[],stuck=[]}={}){
  if(!Array.isArray(drafts)||drafts.length>500||!drafts.every(d=>isId(d?.id)&&Number.isInteger(d.version)&&d.version>0)
    ||!Array.isArray(accounts)||accounts.length>150||!accounts.every(a=>typeof a==='string'&&a&&a.length<=150))
    throw new AppError('Sélection invalide.')
  if(!Array.isArray(stuck)||stuck.length>100||!stuck.every(d=>isId(d?.id)&&Number.isInteger(d.version)&&d.version>0))throw new AppError('Sélection invalide.')
  let removedDrafts=0
  for(const {id,version} of drafts){
    const gone=check(await db.from('listing_drafts').delete().eq('id',id).eq('owner_id',user.id).eq('version',version).eq('state','draft')
      .is('vinted_id',null).is('dotb_item_id',null).is('inflight',null).is('published_at',null).is('publication_task_id',null)
      .is('payload->>scalency_job_id',null).select('id'))
    removedDrafts+=gone.length
  }
  // Old drafts stuck on « En attente de la confirmation de Scalency ». The Vinted listing, when there is one,
  // carries the SKU itself, so removing the site copy frees nothing and touches nothing online.
  let removedStuck=0
  for(const {id,version} of stuck){
    const gone=check(await db.from('listing_drafts').delete().eq('id',id).eq('owner_id',user.id).eq('version',version).eq('state','attention').select('id'))
    removedStuck+=gone.length
  }
  let removedTasks=0
  for(const account of accounts){
    const queue=await pendingQueue(db,account)
    const ids=[...queue.ready,...queue.blocked].map(r=>r.id)
    if(!ids.length)continue
    // A fresh start also empties an account that is banned or to check: its articles are leaving it.
    const {removed}=await clearPreparations(db,{account,ids},{includeBlocked:true,leaving:true})
    removedTasks+=removed
    // Photos staged for these articles go with them.
    for(let i=0;i<ids.length;i+=75)check(await db.from('scalency_settings').delete().in('id',ids.slice(i,i+75).map(id=>'preparation-photos:'+id)))
  }
  return {removedDrafts,removedTasks,...(stuck.length?{removedStuck}:{})}
}

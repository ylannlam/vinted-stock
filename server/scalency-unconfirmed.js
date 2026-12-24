import {remote,ScalencyError} from './scalency-api.js'

const checked=result=>{if(result.error)throw result.error;return result.data}
const same=value=>String(value||'').trim().toUpperCase()
// Scalency can take a moment to show a request it has just received: nothing is concluded before that.
export const settleAfter=10*60000

// A send whose answer never came back: only Scalency's own list of requests says whether it kept the listing.
// Returns its request, or null when the whole list was read without finding it.
export async function findRequest(db,{draft,account,sku,title,since},request=remote){
  const started=Date.parse(since)
  if(Number.isFinite(started)&&Date.now()-started<settleAfter)throw new ScalencyError('L’envoi est trop récent. Vérifie de nouveau dans quelques minutes.',409)
  if(!same(sku))throw new ScalencyError('Cette annonce n’a pas de SKU : vérifie-la directement dans Scalency.',409)
  const found=new Map()
  for(const scope of ['active','closed']){
    let cursor=null
    for(let page=0;;page++){
      const list=await request('jobs',{query:{type:'publish',scope,account_id:account,cursor,limit:100}})
      if(!Array.isArray(list?.data)||list.has_more&&!list.next_cursor)throw new ScalencyError('La liste de Scalency est incomplète. Réessaie dans un instant.',502)
      for(const job of list.data)if(job.type==='publish'&&String(job.account_id)===String(account)&&same(job.refs?.sku)===same(sku)
        &&!(Number.isFinite(started)&&Date.parse(job.created_at)<started-15*60000))found.set(String(job.id),job)
      const oldest=Math.min(...list.data.map(job=>Date.parse(job.created_at)||Infinity))
      cursor=list.next_cursor||null
      // The closed list goes from the most recent to the oldest: requests older than the send cannot be this one.
      if(!cursor||scope==='closed'&&Number.isFinite(started)&&oldest<started-86400000)break
      if(page>=9)throw new ScalencyError('La liste de Scalency est trop longue pour conclure. Vérifie cette annonce dans Scalency.',409)
    }
  }
  if(!found.size)return null
  const used=new Set(checked(await db.from('listing_drafts').select('id,job:payload->>scalency_job_id').in('payload->>scalency_job_id',[...found.keys()]))
    .filter(row=>row.id!==draft).map(row=>String(row.job)))
  const free=[...found.values()].filter(job=>!used.has(String(job.id)))
  return free.find(job=>same(job.title)===same(title))||free[0]||null
}

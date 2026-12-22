import {coverColor} from './listing-gemini-free.js'
import {batchImages} from './scalency-batch.js'

// A draft being written right now is left to its writer.
const missingColor=row=>!row.fields?.real&&!(row.fields?.color_ids?.length)&&row.photos?.length&&row.payload?.batch?.status!=='running'

// Drafts written before the colour fallback (or while Gemini's quota was out): their colour comes from the cover
// photo. Only « Couleur » leaves the list of what is missing; a draft changed meanwhile is left alone.
// skip: drafts whose photo gave no colour in an earlier call, so the next call reaches the following ones.
export async function fillMissingColors(db,user,{limit=12,color=coverColor,skip=[],budget=75000,now=Date.now}={}){
  const started=now(),skipped=new Set(Array.isArray(skip)?skip.slice(0,500):[])
  const {data,error}=await db.from('listing_drafts').select('id,version,fields,photos,payload').eq('owner_id',user.id).eq('state','draft')
    .or('fields->color_ids.is.null,fields->>color_ids.eq.[]').order('updated_at',{ascending:false}).limit(500)
  if(error)throw error
  const todo=(data||[]).filter(r=>missingColor(r)&&!skipped.has(r.id)).slice(0,limit)
  let filled=0
  const left=[]
  for(const row of todo){
    // Stay well inside the 120 s of the function: the rest waits for the next call.
    if(now()-started>budget)break
    const found=await color({loadCover:async()=>(await batchImages(db,user.id,row.photos.slice(0,1)))[0]})
    if(!found){left.push(row.id);continue}
    const batch=row.payload?.batch
    const missing=(batch?.missing||[]).filter(m=>m!=='Couleur')
    const payload=batch?{...row.payload,batch:{...batch,missing,...(batch.status==='review'&&!missing.length?{status:'ready'}:{})}}:row.payload
    const {data:saved,error:failed}=await db.from('listing_drafts').update({fields:{...row.fields,color_ids:[found.id]},payload,version:row.version+1})
      .eq('id',row.id).eq('owner_id',user.id).eq('state','draft').eq('version',row.version).select('id').maybeSingle()
    if(failed)throw failed
    if(saved)filled++;else left.push(row.id)
  }
  return {filled,left,remaining:(data||[]).filter(missingColor).length-filled}
}

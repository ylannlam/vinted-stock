import {AppError,isId} from './dotb.js'
import {readAccountHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {quickProfiles,prepareQuickDraft} from './scalency-quick.js'
import {batchImages,reviewMetadata} from './scalency-batch.js'
import {listingFields,verifiedPhotos} from './listing-studio-core.js'
import {ASSET_BUCKET,uploadTarget} from './resources.js'
import {readPhotos} from './account-photos.js'
import {salePriceOf,measuresForSize} from '../src/lib/library.js'
import {validateListingPhoto} from '../src/lib/listingStudio.js'

const check=r=>{if(r.error)throw r.error;return r.data}
export async function allocatePreparations(db,user,goals){
  if(goals!=null&&(!Array.isArray(goals)||!goals.length||goals.length>150||
    goals.some(x=>typeof x?.account!=='string'||!Number.isInteger(x.target)||x.target<0||x.target>250)||
    new Set(goals.map(x=>x.account)).size!==goals.length))throw new AppError('Objectif invalide.')
  if(goals==null&&!check(await db.from('shein_preparation_goals').select('account').gt('outstanding',0).limit(1)).length)return []
  const health=await readAccountHealth(db)
  const allowed=health.accounts.filter(a=>a.linked&&!a.block).map(a=>a.id)
  if(goals?.some(g=>!allowed.includes(g.account)))throw new AppError('Un compte est suspendu ou indisponible. Actualise ses réglages.',409)
  return check(await db.rpc('shein_allocate',{p_allowed:allowed,p_goals:goals,p_owner:user?.id||null}))
}
export async function preparationGoals(db,user){
  const [profiles,health,goals]=await Promise.all([quickProfiles(db,user),readAccountHealth(db),db.from('shein_preparation_goals').select('account,target,outstanding')])
  const enabled=new Set(health.accounts.filter(a=>a.linked&&!a.block).map(a=>a.id))
  const byId=new Map(check(goals).map(row=>[row.account,row]))
  return profiles.accounts.filter(a=>enabled.has(a.id)).map(a=>({...a,...byId.get(a.id)}))
}

const getTask=async(db,id)=>{
  if(!isId(id))throw new AppError('Tâche invalide.')
  const task=check(await db.from('shein_preparations').select('*').eq('id',id).maybeSingle())
  if(!task)throw new AppError('Tâche introuvable.',404)
  return task
}
export async function preparationList(db,account,page=0,stage='pending',editorId=null){
  if(!Number.isSafeInteger(page)||page<0||page>10000)throw new AppError('Page invalide.')
  if(!['pending','submitted'].includes(stage))throw new AppError('Étape de préparation invalide.')
  const [accounts,counts]=await Promise.all([
    db.from('scalency_records').select('remote_id,login:payload->>login').eq('kind','accounts').then(check),
    db.rpc('shein_task_counts').then(check)
  ])
  const groups=accounts.map(a=>({...a,count:counts[a.remote_id]||0})).sort((a,b)=>
    Number(b.count>0)-Number(a.count>0)||String(a.login||a.remote_id).localeCompare(String(b.login||b.remote_id),'fr'))
  const selected=groups.find(a=>a.remote_id===account)?.remote_id||groups[0]?.remote_id
  if(!selected)return {groups,rows:[],total:0,submitted:0,account:null}
  const query=db.from('shein_preparations').select('id,account,sku,size_label,submitted_at,product:catalog_products(title,photo_url,first_photo:photos->>0,sizes,last_checked_at,collection_status)',{count:'exact'}).eq('account',selected)
  const submitted=stage==='submitted'
  const [result,history]=await Promise.all([
    (submitted?query.not('submitted_at','is',null).order('submitted_at',{ascending:false}):query.is('submitted_at',null).order('created_at')).order('id').range(page*24,page*24+23),
    submitted?null:db.from('shein_preparations').select('id',{head:true,count:'exact'}).eq('account',selected).not('submitted_at','is',null)
  ])
  if(history)check(history)
  const rows=check(result)
  if(submitted&&rows.length){
    const drafts=check(await db.from('listing_drafts').select('id,owner_id,state,batch_status:payload->batch->>status').in('id',rows.map(r=>r.id)))
    const byId=new Map(drafts.map(d=>[d.id,d]))
    for(const row of rows){
      const draft=byId.get(row.id)
      row.draft_status=draft?.state==='draft'?draft.batch_status:null
      row.can_open_draft=!!editorId&&draft?.state==='draft'&&draft.owner_id===editorId
    }
  }
  return {groups,rows,total:result.count,submitted:submitted?result.count:history.count,account:selected}
}
export async function taskDetails(db,id){
  const t=await getTask(db,id)
  const [item,meta,settings,photo]=await Promise.all([
    db.from('catalog_product_summary').select('*').eq('id',t.product_id).single(),
    db.from('catalog_product_meta').select('sale_price').eq('product_id',t.product_id).maybeSingle(),
    db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle(),
    readPhotos(db,t.account).catch(()=>null)
  ])
  const p={...check(item),...check(meta)}
  return {sku:t.sku,size:t.size_label,price:salePriceOf(p,check(settings)?.pricing,t.size_label)?.price??null,
    product:p,measures:measuresForSize(p,t.size_label),background:photo?.account?.original||null,
    front:photo?.account?.front||'',back:photo?.account?.back||''}
}
export async function taskAction(db,req,body){
  const task=await getTask(db,body.id)
  if(body.action==='task-upload'){
    if(task.submitted_at)throw new AppError('Les photos sont déjà enregistrées.',409)
    try{validateListingPhoto(body)}catch(e){throw new AppError(e.message)}
    const path=uploadTarget(task.owner_id,body)
    check(await db.from('shein_preparation_uploads').insert({task_id:task.id,path}))
    const ticket=check(await db.storage.from(ASSET_BUCKET).createSignedUploadUrl(path))
    return {path,token:ticket.token}
  }
  await requireWorkspaceAccount(db,task.account)
  if(!task.submitted_at){
    const files=body.photos
    if(!Array.isArray(files)||files.length<1||files.length>20)throw new AppError('Ajoute entre 1 et 20 photos.')
    const allowed=check(await db.from('shein_preparation_uploads').select('path').eq('task_id',task.id).in('path',files.map(f=>f?.path)))
    if(files.some(f=>!allowed.some(a=>a.path===f?.path)))throw new AppError('Ces photos ne correspondent pas à cette tâche.',403)
    const photos=await verifiedPhotos(db,task.owner_id,files)
    const price=String(body.price??'').trim().replace(',','.')
    if(!/^\d{1,5}(\.\d{1,2})?$/.test(price)||Number(price)<=0)throw new AppError('Renseigne ton prix de vente.')
    const saved=await db.rpc('shein_submit_task',{p_task:task.id,p_photos:photos,p_price:price})
    if(saved.error?.message?.includes('size_unconfirmed'))throw new AppError('La disponibilité de cette taille doit être confirmée sur SHEIN.',409)
    check(saved)
  }
  // The task ID is also the ordinary atelier draft ID. Retries reuse it, including after a lost response.
  const row=check(await db.from('listing_drafts').select('*').eq('id',task.id).eq('owner_id',task.owner_id).maybeSingle())
  if(!row||row.state!=='draft')return {saved:true}
  if(row.payload?.batch?.status&&row.payload.batch.status!=='error')return {saved:true,status:row.payload.batch.status}
  const version=row.version+1,payload={...row.payload,batch:{status:'running',started:new Date().toISOString()}}
  const lock=check(await db.from('listing_drafts').update({version,payload}).eq('id',task.id).eq('version',row.version).eq('state','draft').select('id').maybeSingle())
  if(!lock)return {saved:true,status:'running'}
  try{
    await prepareQuickDraft(db,{id:task.owner_id},req,{...row,fields:listingFields(row.fields,{scalency:true}),version,payload},
      (client,photos)=>batchImages(client,task.owner_id,photos),reviewMetadata)
    return {saved:true,status:'prepared'}
  }catch(e){
    check(await db.from('listing_drafts').update({version:version+1,payload:{...payload,batch:{status:'error',missing:[String(e.message).slice(0,250)]}}}).eq('id',task.id).eq('version',version))
    return {saved:true,status:'error'}
  }
}

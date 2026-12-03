import {inspectSupplier} from './shein-publication-guard.js'
import {norm} from '../src/lib/sheinRules.js'
import {AppError,isId} from './dotb.js'
import {readAccountHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {prepareQuickDraft} from './scalency-quick.js'
import {batchImages,reviewMetadata} from './scalency-batch.js'
import {listingFields,verifiedPhotos} from './listing-studio-core.js'
import {ASSET_BUCKET,uploadTarget} from './resources.js'
import {readPhotos} from './account-photos.js'
import {salePriceOf,measurementAssessment} from '../src/lib/library.js'
import {notifyCollector} from './collector-wake.js'
import {validateListingPhoto} from '../src/lib/listingStudio.js'

const check=r=>{if(r.error)throw r.error;return r.data}
import {allocationTasks} from './preparation-allocation.js'
export {allocatePreparations,distribute} from './preparation-allocation.js'
export async function preparationGoals(db,user){
  const [sizes,health,goals,counts,orders]=await Promise.all([
    db.from('scalency_settings').select('id,value').like('id','listing-size:%').then(check),readAccountHealth(db),
    db.from('shein_preparation_goals').select('account,target,outstanding').then(check),db.rpc('shein_task_counts').then(check),
    db.from('scalency_settings').select('value').like('id','shein-allocation:%').eq('value->>status','pending').then(check),
  ])
  const sizeById=new Map(sizes.map(r=>[r.id,r.value?.size]))
  const byId=new Map(goals.map(r=>[r.account,r])),missing=new Map()
  for(const {value} of orders)missing.set(value.account,(missing.get(value.account)||0)+(value.result?.missing??value.quantity))
  return health.accounts.filter(a=>a.linked&&!a.block).map(a=>({id:a.id,login:a.login,default_size:sizeById.get('listing-size:'+a.id)||'',
    ...byId.get(a.id),pending_count:counts[a.id]||0,waiting:(missing.get(a.id)||0)+(byId.get(a.id)?.outstanding||0)}))
    .sort((a,b)=>a.login.localeCompare(b.login,'fr'))
}

const getTask=async(db,id)=>{
  if(!isId(id))throw new AppError('Tâche invalide.')
  const task=check(await db.from('shein_preparations').select('*').eq('id',id).maybeSingle())
  if(!task)throw new AppError('Tâche introuvable.',404)
  return task
}
export async function preparationList(db,account,page=0,stage='pending',editorId=null,orderId=null){
  if(!Number.isSafeInteger(page)||page<0||page>10000)throw new AppError('Page invalide.')
  if(!['pending','submitted'].includes(stage))throw new AppError('Étape de préparation invalide.')
  const [accounts,counts]=await Promise.all([
    db.from('scalency_records').select('remote_id,login:payload->>login').eq('kind','accounts').then(check),
    db.rpc('shein_task_counts').then(check)
  ])
  const known=new Set(accounts.map(a=>a.remote_id))
  for(const key of new Set([...Object.keys(counts),...(typeof account==='string'&&account&&account.length<=120?[account]:[])])){
    if(!known.has(key))accounts.push({remote_id:key,login:key})
  }
  const groups=accounts.map(a=>({...a,count:counts[a.remote_id]||0})).sort((a,b)=>
    Number(b.count>0)-Number(a.count>0)||String(a.login||a.remote_id).localeCompare(String(b.login||b.remote_id),'fr'))
  const selected=groups.find(a=>a.remote_id===account)?.remote_id||groups[0]?.remote_id
  if(!selected)return {groups,rows:[],total:0,submitted:0,account:null}
  const columns='id,account,sku,size_label,submitted_at,product:catalog_products(title,photo_url,first_photo:photos->>0)'
  const submitted=stage==='submitted'
  let rows,total,historyCount,order=null
  if(orderId){
    const ids=await allocationTasks(db,selected,orderId),queries=[]
    for(let i=0;i<ids.length;i+=75)queries.push(db.from('shein_preparations').select(columns).eq('account',selected).in('id',ids.slice(i,i+75)).then(check))
    const found=(await Promise.all(queries)).flat(),byId=new Map(found.map(r=>[r.id,r]))
    const scoped=ids.map(id=>byId.get(id)).filter(Boolean)
    const relevant=scoped.filter(r=>Boolean(r.submitted_at)===submitted)
    if(submitted)relevant.sort((a,b)=>String(b.submitted_at).localeCompare(String(a.submitted_at)))
    historyCount=scoped.filter(r=>r.submitted_at).length
    total=relevant.length;rows=relevant.slice(page*24,page*24+24)
    order={id:orderId,requested:ids.length,assigned:scoped.length,pending:scoped.length-historyCount}
  }else{
    const query=db.from('shein_preparations').select(columns,{count:'exact'}).eq('account',selected)
    const [result,history]=await Promise.all([
      (submitted?query.not('submitted_at','is',null).order('submitted_at',{ascending:false}):query.is('submitted_at',null).order('created_at')).order('id').range(page*24,page*24+23),
      submitted?null:db.from('shein_preparations').select('id',{head:true,count:'exact'}).eq('account',selected).not('submitted_at','is',null)
    ])
    if(history)check(history)
    rows=check(result);total=result.count;historyCount=submitted?total:history.count
  }
  if(submitted&&rows.length){
    const drafts=check(await db.from('listing_drafts').select('id,owner_id,state,batch_status:payload->batch->>status').in('id',rows.map(r=>r.id)))
    const byId=new Map(drafts.map(d=>[d.id,d]))
    for(const row of rows){
      const draft=byId.get(row.id)
      row.draft_status=draft?.state==='draft'?draft.batch_status:null
      row.can_open_draft=!!editorId&&draft?.state==='draft'&&draft.owner_id===editorId
    }
  }
  return {groups,rows,total,submitted:historyCount,account:selected,order}
}
const taskProduct=(db,task)=>db.from('catalog_product_summary').select('*').eq('id',task.product_id).single().then(check)
const draftByTask=(db,task)=>db.from('listing_drafts').select('*').eq('id',task.id).eq('owner_id',task.owner_id).maybeSingle().then(check)
const runningFresh=batch=>batch?.status==='running'&&Date.now()-Date.parse(batch.started)<210000
function receipt(draft){
  if(!draft)return {saved:true,status:'absent',title:'',description:'',missing:[]}
  const batch=draft.payload?.batch||{}
  const status=draft.state!=='draft'?'transferred':batch.status==='running'&&!runningFresh(batch)?'interrupted':batch.status||'interrupted'
  return {saved:true,status,title:draft.fields?.title||'',description:draft.fields?.description||'',missing:batch.missing||[],started:batch.started||null}
}
async function photoResources(db,account){
  const photo=await readPhotos(db,account)
  return {background:photo?.account?.original||null,front:photo?.account?.front||'',back:photo?.account?.back||''}
}
export async function taskResources(db,id){return photoResources(db,(await getTask(db,id)).account)}
export async function taskDetails(db,id,includeResources=true){
  const t=await getTask(db,id)
  const [item,meta,settings,photo,draft]=await Promise.all([
    taskProduct(db,t),
    db.from('catalog_product_meta').select('sale_price').eq('product_id',t.product_id).maybeSingle(),
    db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle(),
    includeResources?photoResources(db,t.account).catch(()=>null):null,t.submitted_at?draftByTask(db,t):null
  ])
  const p={...item,...check(meta)}
  const suggested=salePriceOf(p,check(settings)?.pricing,t.size_label)?.price??null
  const assessment=p.supplier_sku&&norm(p.supplier_sku)!==norm(t.sku)
    ?{reason:'identity',detail:'Le SKU de la fiche SHEIN diffère de celui de la répartition.'}
    :await inspectSupplier(db,p,t.size_label,suggested,'allocation')
  const measured=measurementAssessment(p,t.size_label)
  return {rule_reason:assessment.reason||null,rule_warning:assessment.reason?assessment.detail:null,
    verified_purchase_price:assessment.reason?null:assessment.price,sku:t.sku,size:t.size_label,draft:t.submitted_at?receipt(draft):null,price:suggested,
    product:p,measures:measured.measures,measure_conflicts:measured.conflicts,...(photo||{})}
}
export async function taskAction(db,req,body){
  const task=await getTask(db,body.id)
  if(body.action==='task-recheck'){
    const product=await taskProduct(db,task)
    if(!/^\d+$/.test(product.supplier_id))throw new AppError('La référence produit SHEIN est manquante.',409)
    const input=product.supplier_url||'https://fr.shein.com/product-p-'+product.supplier_id+'.html'
    check(await db.rpc('library_add_references',{p_source:'manual',p_user:task.owner_id,p_refs:[{reference_key:'product:'+product.supplier_id,input,expected_supplier_id:product.supplier_id,expected_sku:task.sku}]}))
    await notifyCollector(db)
    return {queued:true,reference:'https://fr.shein.com/product-p-'+product.supplier_id+'.html'}
  }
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
  const row=await draftByTask(db,task)
  if(!row||row.state!=='draft')return receipt(row)
  const batch=row.payload?.batch
  if(['ready','review'].includes(batch?.status)||runningFresh(batch))return receipt(row)
  const version=row.version+1,payload={...row.payload,batch:{...batch,status:'running',started:new Date().toISOString()}}
  const lock=check(await db.from('listing_drafts').update({version,payload}).eq('id',task.id).eq('version',row.version).eq('state','draft').select('id').maybeSingle())
  if(!lock)return receipt(await draftByTask(db,task))
  try{
    const product=await taskProduct(db,task)
    const fields=listingFields({...row.fields,account_id:task.account,sku:task.sku,size_text:task.size_label},{scalency:true})
    await prepareQuickDraft(db,{id:task.owner_id},req,{...row,fields,version,payload},
      (client,photos)=>batchImages(client,task.owner_id,photos),reviewMetadata,product)
  }catch(error){
    const missing=[String(error.message||'La rédaction a été interrompue.').slice(0,250)]
    check(await db.from('listing_drafts').update({version:version+1,payload:{...payload,batch:{...payload.batch,status:'error',missing}}}).eq('id',task.id).eq('version',version).eq('state','draft'))
  }
  return receipt(await draftByTask(db,task))
}

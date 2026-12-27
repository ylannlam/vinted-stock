import {addGenerationStatus,markRedo} from './photo-extension-diagnostics.js'
import {preparationTerms,priceEligibleTasks,readLimits} from './catalog-allocation-filters.js'
import {activePreparationRows,pages,replacementId,rememberReplacedPreparations,replaceablePreparations} from './preparation-eligibility.js'
import {AppError,isId} from './dotb.js'
import {readParts} from './paged-read.js'
import {readAccountHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {prepareQuickDraft} from './scalency-quick.js'
import {reviewMetadata} from './scalency-batch.js'
import {listingFields,verifiedPhotos} from './listing-studio-core.js'
import {ASSET_BUCKET,uploadTarget} from './resources.js'
import {readPhotos} from './account-photos.js'
import {gridPrice,salePriceOf,measurementAssessment,reconcileCatalogMeasures,CATEGORIES,productCategory} from '../src/lib/library.js'
import {notifyCollector} from './collector-wake.js'
import {validateListingPhoto} from '../src/lib/listingStudio.js'
import {requestedPhotoCount} from '../src/lib/photoRobot.js'

const check=r=>{if(r.error)throw r.error;return r.data}
import {allocationDetail,allocationPool,allocationSlot,distribute,priorWork,dailySpread,rememberRejected,forgetRejected,accountCategory,accountStockOnly,stockPieces} from './preparation-allocation.js'
import {allocationCatalog,allocationProducts} from './catalog-allocation-filters.js'
import {markStock} from './hand-picked.js'
export {allocatePreparations,distribute} from './preparation-allocation.js'

export async function pendingQueue(db,account){
  // Read alongside the queue, not after it. Its failure is reported where it is awaited.
  const limits=readLimits(db);limits.catch(()=>{})
  const rows=await pages(()=>{
    const q=db.from('shein_preparations').select('id,account,product_id,sku,size_label,created_at').is('submitted_at',null).order('created_at').order('id')
    return account?q.eq('account',account):q
  })
  const active=await activePreparationRows(db,rows)
  const {ready,blocked}=await priceEligibleTasks(db,active,limits)
  const counts=new Map(),paused=new Map()
  for(const row of ready)counts.set(row.account,(counts.get(row.account)||0)+1)
  for(const row of blocked)paused.set(row.account,(paused.get(row.account)||0)+1)
  return {rows,ready,blocked,counts,paused}
}
const queueColumns='id,account,sku,size_label,submitted_at,product:catalog_products(title,photo_url,first_photo:photos->>0)'
export async function preparationGoals(db,user){
  const [sizes,health,goals,counts,orders]=await Promise.all([
    db.from('scalency_settings').select('id,value').like('id','listing-size:%').then(check),readAccountHealth(db),
    db.from('shein_preparation_goals').select('account,target,outstanding').then(check),pendingQueue(db),
    db.from('scalency_settings').select('value').like('id','shein-allocation:%').eq('value->>status','pending').then(check),
  ])
  const sizeById=new Map(sizes.map(r=>[r.id,r.value?.size]))
  const byId=new Map(goals.map(r=>[r.account,r])),missing=new Map()
  for(const {value} of orders)missing.set(value.account,(missing.get(value.account)||0)+(value.result?.missing??value.quantity))
  return health.accounts.filter(a=>a.linked&&!a.block).map(a=>({id:a.id,login:a.login,default_size:sizeById.get('listing-size:'+a.id)||'',
    ...byId.get(a.id),pending_count:counts.counts.get(a.id)||0,blocked:counts.paused.get(a.id)||0,waiting:(missing.get(a.id)||0)+(byId.get(a.id)?.outstanding||0)}))
    .sort((a,b)=>a.login.localeCompare(b.login,'fr'))
}

const getTask=async(db,id)=>{
  if(!isId(id))throw new AppError('Tâche invalide.')
  const task=check(await db.from('shein_preparations').select('*').eq('id',id).maybeSingle())
  if(!task)throw new AppError('Tâche introuvable.',404)
  return task
}
// Robes that need a person: photos kept aside on the fiche (count differs, no price, rule), or a listing whose
// automatic writing failed. They leave "À préparer" so the generation chain never stops on them.
async function stagedAmong(db,rows,staged=new Set()){
  const found=await readParts(rows.map(r=>stagingKey(r.id)),async keys=>check(await db.from('scalency_settings').select('id').in('id',keys)))
  for(const row of found.flat())staged.add(row.id.slice(stagingKey('').length))
  return staged
}
export async function needsFixing(db,ready){
  // A writing still "running" after its 210 s was cut short: it is to be resumed like a failed one (same rule as the fiche).
  const [staged,drafts]=await Promise.all([stagedAmong(db,ready),db.from('listing_drafts').select('id,account:fields->>account_id,missing:payload->batch->missing,status:payload->batch->>status,started:payload->batch->>started')
    .eq('state','draft').in('payload->batch->>status',['error','running']).limit(500)])
  const failed=check(drafts).filter(d=>writingFailed(d.status,d.started))
  const ids=failed.length?new Set(check(await db.from('shein_preparations').select('id').in('id',failed.map(d=>d.id))).map(r=>r.id)):new Set()
  const listings=failed.filter(d=>ids.has(d.id))
  const fix=new Map()
  for(const row of ready)if(staged.has(row.id))fix.set(row.account,(fix.get(row.account)||0)+1)
  for(const row of listings)fix.set(row.account,(fix.get(row.account)||0)+1)
  return {staged,listings,fix}
}
// The fiche and its "images generated" mark are read together, then joined in the order of the queue.
function withGeneration(ids,details,generated){
  const byId=new Map(details.map(r=>[r.id,r])),marks=new Map(generated.map(r=>[r.id,r]))
  // redo_at : « Refaire les photos » demandé pour cette robe, pas encore régénérée.
  return ids.filter(id=>byId.has(id)).map(id=>{const mark=marks.get(id);return {...byId.get(id),images_generated:!!mark?.images_generated,...(mark?.redo_at?{redo_at:mark.redo_at}:{})}})
}
export async function preparationList(db,account,page=0,stage='pending',editorId=null,orderId=null){
  if(!Number.isSafeInteger(page)||page<0||page>10000)throw new AppError('Page invalide.')
  if(!['pending','submitted','fix'].includes(stage))throw new AppError('Étape de préparation invalide.')
  const [health,queue]=await Promise.all([readAccountHealth(db),pendingQueue(db)])
  const pausedOf=id=>stagedAmong(db,queue.blocked.filter(r=>r.account===id))
  // The account asked for is almost always the one shown: its blocked robes are looked up at the same time.
  const [flagged,expected]=await Promise.all([needsFixing(db,queue.ready),account?pausedOf(account):null])
  const accounts=health.accounts.filter(a=>a.linked&&!a.block).map(a=>({remote_id:a.id,login:a.login}))
  const waitingCount=id=>queue.ready.filter(r=>r.account===id&&!flagged.staged.has(r.id)).length
  // Articles still waiting on an account that became banned or restricted: listed last, to be moved elsewhere.
  const stuck=health.accounts.filter(a=>a.block&&a.block.kind!=='unknown').map(a=>({remote_id:a.id,login:a.login,
    count:queue.ready.filter(r=>r.account===a.id).length+(queue.paused.get(a.id)||0),fix:0,blocked:0,unavailable:a.block.label})).filter(a=>a.count>0)
  const groups=[...accounts.map(a=>({...a,count:waitingCount(a.remote_id),fix:flagged.fix.get(a.remote_id)||0,blocked:queue.paused.get(a.remote_id)||0})),...stuck].sort((a,b)=>
    Number(!b.unavailable)-Number(!a.unavailable)||Number(b.count>0||b.fix>0)-Number(a.count>0||a.fix>0)||String(a.login||a.remote_id).localeCompare(String(b.login||b.remote_id),'fr'))
  const found=groups.find(a=>a.remote_id===account)?.remote_id
  // An old link to a suspended or unlinked account: say so instead of silently opening another account.
  const unavailable=account&&!found?account:null
  const selected=found||groups[0]?.remote_id
  if(!selected)return {groups,rows:[],total:0,submitted:0,blocked:0,account:null,unavailable}
  // Photos kept aside are looked up on this account's blocked robes too: a dress that passed the ceiling during the
  // generation keeps its photos, and must show up in "À corriger" instead of hiding among the discarded articles.
  // Only the open account: one small read, whatever the number of robes blocked elsewhere.
  const pausedStaged=selected===account?expected:await pausedOf(selected)
  for(const id of pausedStaged)flagged.staged.add(id)
  const own=groups.find(g=>g.remote_id===selected)
  if(own)own.fix+=pausedStaged.size
  const lot=orderId&&selected===account?await allocationDetail(db,selected,orderId):null
  const ids=lot?.ids
  const waitingLots=[]
  const allowed=new Set(ids),scoped=r=>r.account===selected&&(!ids||allowed.has(r.id))
  const pending=queue.ready.filter(r=>scoped(r)&&!flagged.staged.has(r.id)),excluded=queue.blocked.filter(r=>scoped(r)&&!flagged.staged.has(r.id)),blocked=excluded.length
  // blocked: why the robe is refused. Its photos are shown with that reason; the deposit still checks the price.
  const toFix=[...queue.ready.filter(r=>scoped(r)&&flagged.staged.has(r.id)).map(r=>({id:r.id,problem:'staged'})),
    ...queue.blocked.filter(r=>scoped(r)&&flagged.staged.has(r.id)).map(r=>({id:r.id,problem:'staged',blocked:r.detail||'Robe écartée par les filtres de répartition.'})),
    ...flagged.listings.filter(d=>d.account===selected).map(d=>({id:d.id,problem:'listing',missing:Array.isArray(d.missing)?d.missing.slice(0,3):[]}))]
  if(ids){
    const positions=new Map(ids.map((id,i)=>[id,i]))
    pending.sort((a,b)=>positions.get(a.id)-positions.get(b.id))
  }
  const submitted=stage==='submitted',history=()=>db.from('shein_preparations').select(queueColumns,{count:'exact'}).eq('account',selected).not('submitted_at','is',null)
  let historyRows=[],historyCount=0,counting=null
  if(ids){
    historyRows=(await readParts(ids,async part=>check(await history().in('id',part)))).flat()
    historyCount=historyRows.length
    historyRows.sort((a,b)=>String(b.submitted_at).localeCompare(String(a.submitted_at))||a.id.localeCompare(b.id))
    historyRows=historyRows.slice(page*24,page*24+24)
  }else if(submitted){
    const result=await history().order('submitted_at',{ascending:false}).order('id').range(page*24,page*24+23)
    historyRows=check(result);historyCount=result.count
  }else{
    // Sent now, awaited once the page of robes has left too.
    counting=db.from('shein_preparations').select('id',{head:true,count:'exact'}).eq('account',selected).not('submitted_at','is',null).then(result=>{check(result);return result.count})
    counting.catch(()=>{})
  }
  const fixing=stage==='fix'
  const total=submitted?historyCount:fixing?toFix.length:pending.length
  // "requested" is what was asked, not what was found: 10 asked and 3 found must not read "3 of 3".
  const asked=lot?.entry.value,attributed=asked?.result?.assigned??ids?.length
  const order=ids?{id:orderId,requested:asked?.quantity??ids.length,found:attributed,missing:Math.max(0,(asked?.quantity??ids.length)-attributed),assigned:pending.length+historyCount,pending:pending.length,blocked}:null
  let rows=historyRows
  if(fixing){
    const pageRows=toFix.slice(page*24,page*24+24)
    const details=pageRows.length?check(await db.from('shein_preparations').select(queueColumns).eq('account',selected).in('id',pageRows.map(r=>r.id))):[]
    const byId=new Map(details.map(r=>[r.id,r]))
    rows=pageRows.filter(r=>byId.has(r.id)).map(r=>({...byId.get(r.id),problem:r.problem,...(r.missing?{missing:r.missing}:{}),...(r.blocked?{blocked:r.blocked}:{})}))
  }else if(!submitted){
    const shown=pending.slice(page*24,page*24+24),pageIds=shown.map(t=>t.id)
    const [details,generated]=await Promise.all([
      pageIds.length?db.from('shein_preparations').select(queueColumns).eq('account',selected).is('submitted_at',null).in('id',pageIds).then(check):[],
      addGenerationStatus(db,shown)])
    rows=withGeneration(pageIds,details,generated)
  }
  if(counting)historyCount=await counting
  if((submitted||fixing)&&rows.some(r=>r.submitted_at)){
    const drafts=check(await db.from('listing_drafts').select('id,owner_id,state,batch_status:payload->batch->>status,batch_started:payload->batch->>started').in('id',rows.filter(r=>r.submitted_at).map(r=>r.id)))
    const byId=new Map(drafts.map(d=>[d.id,d]))
    for(const row of rows.filter(r=>r.submitted_at)){
      const draft=byId.get(row.id)
      row.draft_status=draft?.state!=='draft'?null:draft.batch_status==='running'&&writingFailed('running',draft.batch_started)?'interrupted':draft.batch_status
      row.can_open_draft=!!editorId&&draft?.state==='draft'&&draft.owner_id===editorId
    }
  }
  return {groups,rows,total,pendingIds:submitted||fixing?[]:pending.map(r=>r.id),submitted:historyCount,fix:toFix.length,blocked,account:selected,unavailable,can_allocate:!!editorId,order,waitingLots,
    excluded:excluded.slice(0,500).map(({id,sku,title,size_label,detail,reason})=>({id,sku,title,size:size_label,detail,reason}))}
}
// Toute la file « à préparer », compte après compte, en une seule lecture. La chaîne photo relisait chaque compte
// à part : 16 comptes = 16 lectures complètes de la même file.
export async function preparationAll(db,limit=150){
  const [health,queue]=await Promise.all([readAccountHealth(db),pendingQueue(db)])
  const flagged=await needsFixing(db,queue.ready)
  const accounts=health.accounts.filter(a=>a.linked&&!a.block).sort((a,b)=>String(a.login||a.id).localeCompare(String(b.login||b.id),'fr'))
  const pending=accounts.flatMap(a=>queue.ready.filter(r=>r.account===a.id&&!flagged.staged.has(r.id)))
  const rows=await readParts(pending.slice(0,limit),async part=>{
    const ids=part.map(r=>r.id)
    const [details,generated]=await Promise.all([
      db.from('shein_preparations').select(queueColumns).is('submitted_at',null).in('id',ids).then(check),addGenerationStatus(db,part)])
    return withGeneration(ids,details,generated)
  },50)
  return {rows:rows.flat(),total:pending.length}
}
// A series kept aside for the same robe (same SKU, size, account) with fewer photos than the account asks.
export function shortSeries(rows,staged,minimum){
  const byKey=new Map(staged.map(s=>[s.id,s.value]))
  return rows.filter(r=>{
    const value=byKey.get(stagingKey(r.id))
    return Array.isArray(value?.photos)&&value.photos.length<minimum&&(!value.sku||value.sku===r.sku)&&(!value.account||value.account===r.account)
  })
}
// Robes whose ChatGPT series came back short (fewer images than the account prompt asks): the series is dropped and
// the robe goes back to « À préparer » for a new generation. Robes kept aside for another reason (no price, rule,
// extra images) stay as they are, and nothing deposited on a listing is touched.
export async function retryGeneration(db,{account,ids,lot}={}){
  if(typeof account!=='string'||!account||account.length>150)throw new AppError('Compte invalide.')
  if(ids!=null&&(!Array.isArray(ids)||ids.length>500||!ids.every(isId)))throw new AppError('Sélection invalide.')
  if(lot!=null&&(typeof lot!=='string'||!lot||lot.length>150))throw new AppError('Lot invalide.')
  // From a lot, only the robes of that lot (the list shown) are relaunched.
  if(lot){const inLot=new Set((await allocationDetail(db,account,lot))?.ids||[]);ids=ids?ids.filter(id=>inLot.has(id)):[...inLot]}
  const minimum=requestedPhotoCount(await photoResources(db,account))
  if(!(minimum>0))throw new AppError('La consigne photo de ce compte n’indique pas de nombre de photos.')
  const queue=await pendingQueue(db,account)
  const wanted=ids?new Set(ids):null
  const rows=queue.ready.filter(r=>!wanted||wanted.has(r.id))
  const short=[]
  for(let i=0;i<rows.length;i+=75){
    const part=rows.slice(i,i+75)
    short.push(...shortSeries(part,check(await db.from('scalency_settings').select('id,value').in('id',part.map(r=>stagingKey(r.id)))),minimum))
  }
  for(let i=0;i<short.length;i+=75){
    const part=short.slice(i,i+75)
    check(await db.from('scalency_settings').delete().in('id',[...part.map(r=>stagingKey(r.id)),...part.map(r=>'photo-generated:'+r.id+':'+r.sku)]))
    await markRedo(db,part.map(r=>r.id))
  }
  return {retried:short.length,ids:short.map(r=>r.id),minimum}
}
// One robe whose series is bad, whatever its number of photos: the photos kept aside are dropped and the robe goes
// back to « À préparer ». It is not refused for the account, unlike « ne plus la proposer ».
export async function redoGeneration(db,{account,id}={}){
  const task=await pendingTask(db,account,id)
  if(!(await pendingQueue(db,account)).ready.some(r=>r.id===id))throw new AppError('Cette robe est bloquée : elle ne peut pas repartir en génération. Ses photos sont gardées.',409)
  check(await db.from('scalency_settings').delete().in('id',[stagingKey(id),'photo-generated:'+id+':'+task.sku]))
  // Demandé depuis le téléphone ou un autre PC : le PC qui génère oublie l’ancienne série et la refait.
  await markRedo(db,[id])
  return {retried:1,ids:[id]}
}
export async function clearPreparations(db,{account,lot,ids},{includeBlocked=false,leaving=false}={}){
  if(typeof account!=='string'||!account.trim()||account.length>150||!Array.isArray(ids)||!ids.length||!ids.every(isId))
    throw new AppError('Sélection de préparations invalide.')
  if(!leaving)await requireWorkspaceAccount(db,account)
  const [queue,order]=await Promise.all([pendingQueue(db,account),lot?allocationDetail(db,account,lot):null])
  const requested=new Set(ids),inLot=order&&new Set(order.ids)
  const selected=(includeBlocked?[...queue.ready,...queue.blocked]:queue.ready).filter(r=>requested.has(r.id)&&(!inLot||inLot.has(r.id))).map(r=>r.id)
  // Older allocations kept their superseded rows. Removing the successor must
  // not bring the previous assignment back into this account's queue.
  const clearing=new Set(selected)
  await rememberReplacedPreparations(db,queue.rows.filter(r=>clearing.has(replacementId(r.id))))
  let removed=0
  for(let i=0;i<selected.length;i+=75){
    const deleted=check(await db.from('shein_preparations').delete().eq('account',account)
      .is('submitted_at',null).in('id',selected.slice(i,i+75)).select('id'))
    removed+=deleted.length
  }
  return {removed}
}

const reasonText={stock_size:'ce compte ne reçoit que ton stock, et la taille de cette pièce n’est pas notée dans l’onglet Stock',already:'cet article est déjà utilisé sur ce compte',daily:'cette robe est déjà répartie 2 fois dans cette taille, ou 3 fois en tout, aujourd’hui',size:'la taille n’est pas disponible',identity:'le SKU de la fiche est à confirmer',excluded:'il est exclu de la répartition',ceiling:'il dépasse le plafond d’achat',spread:'l’écart de prix entre tailles dépasse 5 €',unverified:'la fiche SHEIN est à revérifier',max_price:'il dépasse le prix maximum',max_rise:'sa hausse dépasse la limite',missing_price:'son prix d’achat manque',missing_history:'son premier prix manque'}
// leaving: the article leaves the account (removed or moved). It stays possible when the account is banned
// or restricted, otherwise its articles would be stuck there.
async function pendingTask(db,account,id,{leaving=false}={}){
  if(typeof account!=='string'||!account.trim()||account.length>150||!isId(id))throw new AppError('Article invalide.')
  if(!leaving)await requireWorkspaceAccount(db,account)
  const task=check(await db.from('shein_preparations').select('*').eq('id',id).maybeSingle())
  if(!task||task.account!==account||task.submitted_at)throw new AppError('Cet article n’est plus à préparer sur ce compte. Actualise la file.',409)
  return task
}
// The refusal is written before the deletion: if the deletion does not happen (deposit in another tab), it is withdrawn.
// A refusal can therefore never be missing once the article has left the queue.
// refuse=false: the robe simply leaves the queue and can be distributed again to this account later.
async function withdrawTask(db,account,task,lot,{refuse=true}={}){
  if(refuse)await rememberRejected(db,account,task)
  const {removed}=await clearPreparations(db,{account,lot,ids:[task.id]},{includeBlocked:true,leaving:true})
  if(!removed){
    // Withdrawn only if the article is still there (deposited meanwhile). If it is gone, another tab removed it:
    // its refusal is the same one and must stay.
    const still=check(await db.from('shein_preparations').select('id').eq('id',task.id).maybeSingle())
    if(still&&refuse)await forgetRejected(db,account,task)
    throw new AppError('Cet article ne peut pas être retiré : il vient d’être déposé ou modifié dans un autre onglet. Actualise la file.',409)
  }
  return removed
}
// One article, not the whole queue. It is remembered as refused for this account, unless refuse is false:
// then it only leaves, with the photos kept aside, even when a price rule blocks it.
export async function removePreparation(db,{account,id,lot=null,refuse=true}){
  const task=await pendingTask(db,account,id,{leaving:true})
  const removed=await withdrawTask(db,account,task,lot,{refuse:refuse!==false})
  if(refuse===false)check(await db.from('scalency_settings').delete().in('id',[stagingKey(id),'photo-generated:'+id+':'+task.sku]))
  return {removed}
}
// The replacement order is recorded first, then the original leaves, then the order runs within the lot's perimeter.
// A retried click finds the order through its deterministic id and finishes whatever step was interrupted.
export async function replacePreparation(db,user,{account,id,lot=null}){
  if(!isId(id))throw new AppError('Article invalide.')
  const request_id=allocationSlot('replace:'+id,0),key='shein-allocation:'+request_id
  const existing=check(await db.from('scalency_settings').select('value').eq('id',key).maybeSingle())?.value
  // A retry repeats what was asked (asked, null included), never the effective scope that adds the account's category.
  let size=existing?.size,scope=existing?(existing.asked!==undefined?existing.asked:existing.scope)||null:null,task=null
  if(existing){
    if(existing.account!==account)throw new AppError('Cet article n’est plus à préparer sur ce compte. Actualise la file.',409)
    task=check(await db.from('shein_preparations').select('*').eq('id',id).maybeSingle())
    // The original was deposited or moved before it could be withdrawn: no replacement on top of it.
    if(task&&(task.account!==account||task.submitted_at)){
      if(existing.status==='allocating')throw new AppError('Cet article vient d’être déposé ou déplacé : il n’est plus remplacé. Actualise la file.',409)
      task=null
    }
  }else{
    task=await pendingTask(db,account,id)
    size=task.size_label
    if(lot&&isId(lot))scope=check(await db.from('scalency_settings').select('value').eq('id','shein-allocation:'+lot).maybeSingle())?.value?.scope||null
    if(scope?.product_ids){
      const rest=scope.product_ids.filter(p=>p!==task.product_id)
      // A selection stays a selection: never widen it to the whole catalogue.
      if(!rest.length)throw new AppError('Aucun autre article dans la sélection de ce lot. Utilise « Supprimer la robe » ou répartis une nouvelle sélection.',409)
      scope={...scope,product_ids:rest}
    }
  }
  let removed=0
  const replacement=await distribute(db,user,{account,request_id,size,quantity:1,...(scope?{scope}:{})},{
    beforeRun:async()=>{if(task)removed=await withdrawTask(db,account,task,lot)}
  })
  return {removed,replacement:{...replacement,lot:request_id}}
}
// Photos deposited for a task are authorised for that task only: an article that already has photos is not moved.
export async function movePreparation(db,{account,id,to,size}){
  if(typeof to!=='string'||!to.trim()||to.length>150||to===account)throw new AppError('Choisis un autre compte.')
  if(size!=null&&(typeof size!=='string'||size.length>80||/[\x00-\x1f]/.test(size)))throw new AppError('Taille invalide.')
  const task=await pendingTask(db,account,id,{leaving:true})
  await requireWorkspaceAccount(db,to)
  const [free,staged]=await Promise.all([replaceablePreparations(db,[task]),db.from('scalency_settings').select('id').eq('id',stagingKey(id)).maybeSingle().then(check)])
  if(!free.has(task.id)||staged)throw new AppError('Déplacement impossible : des photos sont déjà déposées pour cet article. Retire-le de cette file puis répartis-le sur l’autre compte.',409)
  const saved=check(await db.from('scalency_settings').select('value').eq('id','listing-size:'+to).maybeSingle())?.value?.size
  const target=String(size||'').trim()||saved||task.size_label
  const catalog=await allocationCatalog(db,{product_ids:[task.product_id]})
  const [fixed,spread,stockOnly]=await Promise.all([accountCategory(db,to),dailySpread(db),accountStockOnly(db,to)])
  // Une robe du rayon absente du Catalogue ne va que d'un compte « stock seulement » à un autre : sa fiche est lue dans la bibliothèque.
  if(!catalog.products.length&&stockOnly)catalog.products=await allocationProducts(db,[task.product_id],catalog.filters,{sold:true})
  // The destination's fixed category applies: a top never lands on a dresses-only account.
  if(!catalog.products.length)throw new AppError('Déplacement impossible : la fiche de cet article est introuvable dans le catalogue.',409)
  // The daily limit per dress: the article leaves the source account, so only the others count.
  for(const given of spread.values())given.delete(account)
  const {pool,skipped}=allocationPool(catalog.products,await priorWork(db,to),target,catalog.filters,{policy:catalog.policy,spread,account:to,
    // The destination's « stock seulement » applies too: only a dress on the shelf lands there, in the size of the piece.
    ...(fixed||stockOnly?{scope:{...(fixed?{category:fixed}:{}),...(stockOnly?{stock:true}:{})}}:{}),...(stockOnly?{stock:await stockPieces(db)}:{})})
  if(!pool.length){
    const wrongCategory=fixed&&![].concat(fixed).includes(productCategory(catalog.products[0]))
    if(stockOnly&&!wrongCategory&&!Object.keys(skipped).length)throw new AppError('Déplacement impossible : ce compte ne reçoit que les robes de ton stock, et celle-ci n’y est pas.',409)
    if(fixed&&!Object.keys(skipped).length){
      const names=[].concat(fixed).map(c=>CATEGORIES.find(([id])=>id===c)?.[1]||c)
      throw new AppError('Déplacement impossible : ce compte ne reçoit que '+(names.length>1?'les catégories « '+names.join(', ')+' »':'la catégorie « '+names[0]+' »')+'.',409)
    }
    const reason=Object.keys(skipped)[0]
    throw new AppError('Déplacement impossible : '+(reasonText[reason]||'la fiche est introuvable dans le catalogue')+' (taille '+target+').',409)
  }
  // An older successor row: its predecessor must not come back into the source queue.
  const queued=await pages(()=>db.from('shein_preparations').select('id').eq('account',account).is('submitted_at',null).order('id'))
  await rememberReplacedPreparations(db,queued.filter(r=>replacementId(r.id)===id))
  // The source leaves first, conditionally: of two tabs moving the same article, only one gets the row.
  const gone=check(await db.from('shein_preparations').delete().eq('id',id).eq('account',account).is('submitted_at',null).select('id'))
  if(!gone.length)throw new AppError('Cet article vient d’être déplacé, retiré ou déposé dans un autre onglet. Actualise la file.',409)
  const newId=allocationSlot('move:'+id+':'+to,0)
  // Sur un compte « stock seulement », la pièce garde sa place quels que soient le prix et les tailles chez SHEIN.
  if(stockOnly)await markStock(db,[newId])
  const inserted=await db.from('shein_preparations').insert({id:newId,account:to,owner_id:task.owner_id,product_id:task.product_id,sku:task.sku,size_label:pool[0].size})
  // 23505 is fine only if it is our own row (retry); otherwise the destination took this SKU meanwhile.
  const landed=!inserted.error||inserted.error.code==='23505'&&check(await db.from('shein_preparations').select('account').eq('id',newId).maybeSingle())?.account===to
  if(!landed){
    // Put the article back where it was rather than lose it.
    const back=await db.from('shein_preparations').insert({id:task.id,account,owner_id:task.owner_id,product_id:task.product_id,sku:task.sku,size_label:task.size_label})
    if(back.error)console.error('preparation_move_restore_failed',{id,code:back.error.code})
    if(inserted.error.code==='23505')throw new AppError('Déplacement impossible : cet article vient d’être attribué au compte de destination. Il reste sur ce compte.',409)
    throw inserted.error
  }
  return {moved:true,id:newId,account:to,size:pool[0].size}
}
const taskProduct=(db,task)=>db.from('catalog_product_summary').select('*').eq('id',task.product_id).single().then(check)
const draftByTask=(db,task)=>db.from('listing_drafts').select('*').eq('id',task.id).eq('owner_id',task.owner_id).maybeSingle().then(check)
import {runningFresh,writingFailed} from './preparation-day.js'
function receipt(draft){
  if(!draft)return {saved:true,status:'absent',title:'',description:'',missing:[]}
  const batch=draft.payload?.batch||{}
  const status=draft.state!=='draft'?'transferred':batch.status==='running'&&!runningFresh(batch)?'interrupted':batch.status||'interrupted'
  return {saved:true,status,title:draft.fields?.title||'',description:draft.fields?.description||'',missing:batch.missing||[],started:batch.started||null,...(batch.writing?{writing:batch.writing}:{})}
}
async function photoResources(db,account){
  const photo=await readPhotos(db,account)
  return {background:photo?.account?.original||null,front:photo?.account?.front||'',back:photo?.account?.back||''}
}
export async function taskResources(db,id){return photoResources(db,(await getTask(db,id)).account)}
const stagingKey=id=>'preparation-photos:'+id
function sameFiles(a,b){
  return Array.isArray(a)&&Array.isArray(b)&&b.length>0&&a.length===b.length&&a.every((photo,i)=>photo.path===b[i]?.path)
}
async function photoPreviews(db,files){
  if(!files?.length)return []
  const photos=files.filter(p=>typeof p?.path==='string')
  if(!photos.length)return []
  const links=check(await db.storage.from(ASSET_BUCKET).createSignedUrls(photos.map(p=>p.path),3600))
  return photos.map((photo,i)=>({photo,url:links[i]?.signedUrl||''}))
}
async function stagedPhotos(db,task){
  const row=check(await db.from('scalency_settings').select('value').eq('id',stagingKey(task.id)).maybeSingle())
  const files=row?.value?.photos
  if(!files?.length||row.value.productId!==task.product_id||row.value.sku!==task.sku||row.value.size!==task.size_label||row.value.account!==task.account)return []
  return photoPreviews(db,files)
}
export async function taskDetails(db,id,includeResources=true,includeStaged=false){
  const t=await getTask(db,id)
  const pending=!t.submitted_at
  const [item,meta,settings,photo,draft,active,terms,staged]=await Promise.all([
    taskProduct(db,t),
    db.from('catalog_product_meta').select('sale_price,category').eq('product_id',t.product_id).maybeSingle(),
    db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle(),
    includeResources?photoResources(db,t.account).catch(()=>null):null,t.submitted_at?draftByTask(db,t):null,
    pending?activePreparationRows(db,[t]).then(rows=>rows.length>0):true,pending?preparationTerms(db,t):{},
    includeStaged&&pending?stagedPhotos(db,t):null
  ])
  const p={...reconcileCatalogMeasures(item),category:item.category??null,...check(meta)}
  const pricing=check(settings)?.pricing
  const assessment=active?terms:{reason:'replaced',detail:'Une autre robe a été attribuée à cette place.'}
  // Without a SHEIN price for this size, the recorded purchase price goes through the same grid (coefficient).
  const suggested=salePriceOf(p,pricing,t.size_label)?.price??gridPrice(assessment.cost,pricing)??null
  const measured=measurementAssessment(p,t.size_label)
  return {rule_reason:assessment.reason||null,rule_warning:assessment.reason?assessment.detail:null,
    recorded_purchase_price:assessment.cost??null,account:t.account,sku:t.sku,size:t.size_label,draft:t.submitted_at?{...receipt(draft),...(includeStaged?{previews:await photoPreviews(db,draft?.photos)}:{})}:null,price:suggested,
    product:p,...(staged?{stagedPhotos:staged}:{}),measures:measured.measures,measure_conflicts:measured.conflicts,...(photo||{})}
}
// Older installations reject otherwise valid submissions just because their SHEIN observation has aged.
async function savePreparedDraft(db,task,photos,price){
  const saved=await db.rpc('shein_submit_task',{p_task:task.id,p_photos:photos,p_price:price})
  if(!saved.error)return
  if(!saved.error.message?.includes('size_unconfirmed')&&saved.error.code!=='23505')throw saved.error
  if(saved.error.code!=='23505'){
    check(await db.from('listing_drafts').upsert({id:task.id,owner_id:task.owner_id,catalog_product_id:task.product_id,
      fields:{account_id:task.account,sku:task.sku,size_text:task.size_label,price},photos,payload:{scalency_source:'stock-vinted'}},
      {onConflict:'id',ignoreDuplicates:true}))
  }
  const draft=await draftByTask(db,task)
  if(!draft||draft.catalog_product_id!==task.product_id||draft.fields?.account_id!==task.account||draft.fields?.sku!==task.sku||draft.fields?.size_text!==task.size_label)throw new AppError('Ce brouillon ne correspond plus à la tâche.',409)
  check(await db.from('shein_preparations').update({submitted_at:new Date().toISOString()}).eq('id',task.id).eq('owner_id',task.owner_id).is('submitted_at',null))
}
export async function taskAction(db,req,body){
  const task=await getTask(db,body.id)
  if(body.action==='task-stage-photos'&&!body.expected)throw new AppError('Attribution du dépôt manquante.',400)
  if(body.expected){
    const {sku,size,account,productId}=body.expected
    if(task.sku!==sku||task.size_label!==size||task.account!==account||task.product_id!==productId)throw new AppError('Cette préparation ne correspond plus au dépôt photo.',409)
  }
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
    if(!(await activePreparationRows(db,[task])).length)throw new AppError('Une autre robe a été attribuée à cette place. Actualise la file.',409)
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
    if(body.action==='task-stage-photos'){
      if(!(await activePreparationRows(db,[task])).length)throw new AppError('Cette préparation a été remplacée.',409)
      const id=stagingKey(task.id)
      check(await db.from('scalency_settings').upsert({id,value:{...body.expected,photos}},{onConflict:'id',ignoreDuplicates:true}))
      const staged=check(await db.from('scalency_settings').select('value').eq('id',id).single())
      if(!sameFiles(staged.value.photos,photos))throw new AppError('Une autre série de photos est déjà déposée sur cette annonce.',409)
      return {saved:true,status:'staged'}
    }
    const price=String(body.price??'').trim().replace(',','.')
    if(!/^\d{1,5}(\.\d{1,2})?$/.test(price)||Number(price)<=0)throw new AppError('Renseigne ton prix de vente.')
    const [active,terms]=await Promise.all([activePreparationRows(db,[task]),preparationTerms(db,task)])
    if(!active.length)throw new AppError('Cette attribution a été remplacée. Actualise la file du compte.',409)
    if(terms.reason)throw new AppError(terms.detail,409)
    await savePreparedDraft(db,task,photos,price)
  }
  // The task ID is also the ordinary atelier draft ID. Retries reuse it, including after a lost response.
  const row=await draftByTask(db,task)
  if(body.expected&&!sameFiles(row?.photos,body.photos)){
    throw new AppError('Des photos différentes sont déjà déposées sur cette annonce.',409)
  }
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
      null,reviewMetadata,product)
  }catch(error){
    const missing=[String(error.message||'La rédaction a été interrompue.').slice(0,250)]
    check(await db.from('listing_drafts').update({version:version+1,payload:{...payload,batch:{...payload.batch,status:'error',missing}}}).eq('id',task.id).eq('version',version).eq('state','draft'))
  }
  return receipt(await draftByTask(db,task))
}

import {privateGeminiAvailable,refreshPrivateGeminiTitle,writePrivateGemini} from './listing-gemini-free.js'
import {readRecentFailures} from './publication-failures.js'
import {saveOrderPage} from './scalency-order-store.js'
import {orderClosure,closedLine} from '../src/lib/scalencyOrderStatus.js'
import {sizeFromLabel,sizeFromTitle} from '../src/lib/soldSize.js'
import {cadenceReport,capacityResult,setCadence} from './scalency-cadence.js'
import {readAccountHealth,readStoredHealth,requireWorkspaceAccount,putAccountBack} from './scalency-account-health.js'
import {isId} from './dotb.js'
import {createHash} from 'node:crypto'
import {collections,remote,remoteId,remoteLine,ScalencyError,snapshot,shippable,draftPayload} from './scalency-api.js'
import {verifiedPhotos,listingFields,generateListingText} from './listing-studio-core.js'
import {ASSET_BUCKET} from './resources.js'
import {readListingSettings} from './listing-settings.js'
import {completeDraftOptions,describeDraftCatalogIssues,prepareQuickDraft,quickProfiles,saveQuickBrand,saveQuickSize,verifyQuickFields} from './scalency-quick.js'
import {vintedSizeMatches,hasSizeMeasures,listingColors,bioCondition,conditionForCatalog,withBioCondition} from '../src/lib/scalencyQuick.js'
import {listingFacts,listingSizeLabel} from '../src/lib/library.js'
import {catalogChoices,matchingSize} from '../src/lib/listingStudio.js'
import {CatalogTemporarilyUnavailable,listingCatalogs,workspaceCategoryOptions} from './scalency-catalogs.js'
import {updateSeoDetails,syncDraftMeasures,needsSearchTitle} from '../src/lib/vintedSeo.js'
import {nextHistoryPage} from './scalency-history.js'
import {managePublication} from './scalency-publication-actions.js'
import {reschedulePublications} from './scalency-reschedule.js'
import {activePublicationCounts,publicationTracking} from './scalency-publications.js'
import {guardSupplierSend} from './shein-publication-guard.js'
import {batchImages,batchDrafts,checkBatchSubmission,reviewEditedDraft,reviewMetadata} from './scalency-batch.js'
import {acceptPublicationLot,publicationLots,resumeFailedEntry,settleLotEntry,retryLotEntry,reviewDuplicates,transmitPublicationLot} from './scalency-lots.js'
import {catalogProduct,connectedRecords,draftSource} from './scalency-relations.js'
import {skuFeed,skuReferences,linkSku} from './scalency-sku.js'
import {parisDay,validDay} from '../src/lib/publications.js'
import {localPackPrefix,readShopBoard,readSalesToSend} from './shop-board.js'
import {readServerMemory} from './server-memory.js'
import {refreshShopPage,saveListingSku} from './shop-refresh.js'
import {salesStart,restrictOrderPage} from '../src/lib/shopPeriod.js'
import {addDropLinks} from './sold-drops.js'
import {beyond} from './pagination.js'
const fail=(message,status)=>{throw new ScalencyError(message,status)}
const checked=r=>{if(r.error)throw r.error;return r.data}
const pageSize=36
const value=(q,key)=>String(q[key]||'').slice(0,180)
const table='scalency_records'
const now=()=>new Date().toISOString()

const jobEnded=status=>['done','failed','skipped','cancelled'].includes(status)
// A reading started before a job finished must not bring the job back to « queued ».
async function freshJobs(db,rows){
  const ids=[...new Set(rows.map(r=>String(r.id)))]
  const known=checked(await db.from(table).select('account,remote_id,payload').eq('kind','jobs').in('remote_id',ids))
  const last=new Map((known||[]).map(k=>[k.account+' '+k.remote_id,k.payload]))
  const kept=[]
  const fresh=rows.filter(r=>{
    const old=last.get(String(r.account_id)+' '+String(r.id))
    if(!old||!jobEnded(old.status))return true
    const newer=jobEnded(r.status)&&String(r.updated_at||'')>=String(old.updated_at||'')&&(!old.new_item_id||!!r.new_item_id)
    // The stored result stays the reference: the drafts are still reconciled with it.
    if(!newer)kept.push(old)
    return newer
  })
  return {fresh,kept}
}
export async function saveRecords(db,kind,rows,stamp=now()){
  let settled=[]
  if(kind==='orders')await saveOrderPage(db,rows,stamp)
  else if(rows.length){
    if(kind==='jobs'){const sorted=await freshJobs(db,rows);rows=sorted.fresh;settled=sorted.kept}
    if(rows.length)checked(await db.from(table).upsert(rows.map(r=>snapshot(kind,r,stamp)),{onConflict:'kind,account,remote_id'}))
  }
  if(rows.length&&(['items','orders'].includes(kind))){
    if(rows.some(r=>r.supplier_link||r.items?.some(i=>i.supplier_link)))checked(await db.rpc('scalency_import_references'))
    if(kind==='items')checked(await db.rpc('scalency_connect_pieces'))
  }
  if(kind==='jobs'){
    const terminal=[...rows,...settled].filter(r=>r.type==='publish'&&jobEnded(r.status))
    if(terminal.length){
      // « attention » covers a job finished before its Vinted link was known: the link can still arrive later.
      const drafts=checked(await db.from('listing_drafts').select('id,state,fields,payload').in('state',['scheduled','attention']).in('payload->>scalency_job_id',terminal.map(r=>String(r.id))))
      for(const draft of drafts){
        const job=terminal.find(r=>String(r.id)===String(draft.payload.scalency_job_id)&&(!r.account_id||!draft.fields?.account_id||String(r.account_id)===String(draft.fields.account_id)))
        if(!job)continue
        const live=job.status==='done'&&!!job.new_item_id
        if(!live&&draft.state!=='scheduled')continue
        const patch=live?{state:'published',published_at:job.done_at||job.updated_at||stamp,vinted_id:String(job.new_item_id),message:'En ligne sur Vinted'}:{state:'attention',message:job.reason||'Vérifie cette demande dans Scalency.'}
        const change=db.from('listing_drafts').update(patch).eq('id',draft.id).eq('payload->>scalency_job_id',String(job.id))
        checked(await(live?change.in('state',['scheduled','attention']):change.eq('state','scheduled')))
      }
    }
  }
}
// The regular reading only sees the latest requests. An older one that ended since then (failure after several
// tries, cancellation) would keep its place of the day forever: the copies still open are read again by number.
// Demandée par son numéro et absente de la réponse : Scalency ne la connaît plus (supprimée là-bas). Elle restait « en file »
// ici pour toujours et gardait une place du jour. Deux lectures à 30 minutes d'écart la ferment ; une seule ne suffit jamais.
const ghostAfter=1800000
export async function settleOpenJobs(db,read=remote){
  const open=checked(await db.from(table).select('account,remote_id,payload').eq('kind','jobs').eq('payload->>type','publish')
    .not('payload->>status','in','(done,failed,skipped,cancelled)').lt('seen_at',new Date(Date.now()-60000).toISOString())
    .order('seen_at').limit(100))||[]
  if(!open.length)return 0
  const known=new Set(open.map(r=>r.account+' '+r.remote_id))
  const page=await read('jobs',{query:{ids:open.map(r=>r.remote_id).join(','),limit:open.length}})
  const jobs=(page.data||[]).filter(j=>j.type==='publish'&&known.has(String(j.account_id)+' '+String(j.id)))
  await saveRecords(db,'jobs',jobs)
  if(Array.isArray(page.data)&&!page.has_more){
    const got=new Set(page.data.map(j=>String(j.account_id)+' '+String(j.id))),at=Date.now(),gone=[]
    for(const row of open){
      if(got.has(row.account+' '+row.remote_id))continue
      const since=Date.parse(row.payload?.missing_at)
      if(!Number.isFinite(since))checked(await db.from(table).update({payload:{...row.payload,missing_at:new Date(at).toISOString()},seen_at:new Date(at).toISOString()})
        .eq('kind','jobs').eq('account',row.account).eq('remote_id',row.remote_id))
      else if(at-since>=ghostAfter)gone.push({...row.payload,id:row.remote_id,account_id:row.account,type:'publish',status:'cancelled',status_label:'Introuvable',
        reason:'Demande introuvable chez Scalency : elle a été supprimée là-bas.',updated_at:new Date(at).toISOString()})
    }
    if(gone.length)await saveRecords(db,'jobs',gone)
  }
  return jobs.length
}
// La lecture courante ne voit que les 100 conversations les plus récentes : un message lu ensuite dans Scalency restait
// « non lu » ici pour toujours. La liste officielle des non lus, quand elle est complète, remplace la nôtre.
export async function settleUnread(db,read=remote){
  const rows=[];let cursor=null,total=0
  for(let turn=0;turn<5;turn++){
    const page=await read('conversations',{query:{view:'unread',limit:100,...(cursor?{cursor}:{})}})
    if(!Array.isArray(page?.data))return 0
    rows.push(...page.data.filter(r=>r.unread===true));total=Number(page.total)||0
    cursor=page.has_more?page.next_cursor:null
    if(!cursor)break
  }
  if(cursor||rows.length<total)return 0
  const stamp=now(),key=(account,id)=>account+' '+id,live=new Set(rows.map(r=>key(String(r.account_id),String(r.id))))
  if(rows.length)await saveRecords(db,'conversations',rows,stamp)
  const known=checked(await db.from(table).select('kind,account,remote_id,payload,sort_at').eq('kind','conversations').eq('payload->>unread','true').order('remote_id').limit(1000))||[]
  const readSince=known.filter(r=>!live.has(key(r.account,r.remote_id)))
  if(readSince.length)checked(await db.from(table).upsert(readSince.map(r=>({...r,payload:{...r.payload,unread:false},seen_at:stamp})),{onConflict:'kind,account,remote_id'}))
  return readSince.length
}
// since : instant d'un événement Scalency. Si la dernière lecture a commencé après lui, elle l'a déjà rapporté : une rafale de
// messages ne relit la liste qu'une fois. request et options : lecture courte quand Scalency attend la réponse (10 s).
export async function syncPage(db,kind,{older=false,force=false,since=0,request=remote,options:extra={}}={}){
  if(!collections.includes(kind))fail('Collection inconnue.')
  if(older)return nextHistoryPage(db,kind)
  const state=checked(await db.from('scalency_sync').select('*').eq('kind',kind).maybeSingle())
  if(older&&state?.complete)return state
  if(!older&&!force&&state&&Date.now()-Date.parse(state.updated_at)<60000)return {...state,skipped:true}
  if(!older&&since>0&&state&&Date.parse(state.updated_at)>since)return {...state,skipped:true}
  const stamp=now()
  const options={limit:100,cursor:older?state?.cursor_value:null}
  if(kind==='orders')Object.assign(options,{state:'all',sort:'order_date'})
  const read=(path,o={})=>request(path,{...extra,...o})
  const page=await read(kind,{query:options})
  const result=kind==='orders'?restrictOrderPage(page):page
  await saveRecords(db,kind,result.data||[],stamp)
  // A missed check is made again at the next reading; it never hides the page just received.
  if(kind==='jobs')await settleOpenJobs(db,read).catch(e=>console.warn('Demandes Scalency à relire :',e.message))
  if(kind==='conversations')await settleUnread(db,read).catch(e=>console.warn('Messages non lus à relire :',e.message))
  const next={kind,updated_at:stamp,...(!state||older?{cursor_value:result.next_cursor||null,complete:!result.has_more}:{})}
  if(!state)checked(await db.from('scalency_sync').upsert(next,{onConflict:'kind',ignoreDuplicates:true}))
  else {
    let update=db.from('scalency_sync').update(next).eq('kind',kind)
    if(older)update=update.eq('updated_at',state.updated_at)
    checked(await update)
  }
  return next
}
export async function collectionPage(db,kind,q,size=pageSize){
  const page=Math.max(0,Math.min(100000,parseInt(q.page,10)||0))
  if(kind==='jobs'&&q.filter==='failed'&&!q.focus&&!q.account){
    const term=value(q,'search').toLowerCase(),rows=(await readRecentFailures(db)).filter(r=>!term||String(r.payload.title||'').toLowerCase().includes(term))
    return {rows:rows.slice(page*size,(page+1)*size),total:rows.length,page,pageSize:size}
  }
  let read=db.from(kind==='items'?'scalency_catalog_inventory':table).select('*',{count:'exact'}).eq('kind',kind)
  if(kind==='orders')read=read.gte('sort_at',salesStart)
  const term=value(q,'search').replace(/[%_\\]/g,' ')
  if(term)read=read.ilike(kind==='accounts'?'payload->>login':'payload->>title','%'+term+'%')
  if(q.account){
    const acct=value(q,'account')
    if(kind==='orders'&&/^vt-/.test(acct)){
      const record=checked(await db.from(table).select('payload').eq('kind','accounts').eq('remote_id',acct).maybeSingle())
      read=read.in('account',[...new Set([acct,record?.payload?.login].filter(Boolean))])
    }else read=read.eq('account',acct)
  }
  if(q.focus)read=read.eq('remote_id',remoteId(q.focus))
  if(kind==='items'&&q.filter==='unlinked')read=read.is('item_id',null)
  if(kind==='items'&&q.filter==='withdraw')read=read.eq('linked_sale',true).eq('payload->>status','active').eq('payload->>sold','false')
  if(kind==='accounts')read=read.order('payload->>linked',{ascending:false}).order('payload->>login')
  if(kind==='conversations'&&q.filter==='unread')read=read.eq('payload->>unread','true')
  if(kind==='orders'&&q.filter==='prepare')read=read.or('payload->>normalized_status.is.null,payload->>normalized_status.not.in.(cancelled,refunded,returning,returned,expired,suspended,completed,shipped,delivered,ready_for_pickup)').is('payload->>packed_at',null).in('payload->>state',['ready','to_pack','to_order','waiting','to_prepare','preparing','partial','to_ship'])
  // Une page qui n’existe plus (la liste a raccourci entre-temps) : page vide, l’écran revient en arrière, au lieu d’une panne.
  const r=beyond(await read.order('sort_at',{ascending:false,nullsFirst:false}).order('remote_id').order('account').range(page*size,(page+1)*size-1))
  checked(r)
  return {rows:r.data,total:r.count,page,pageSize:size}
}
async function list(db,kind,q){
  const [result,stamp]=await Promise.all([
    collectionPage(db,kind,q),db.from('scalency_sync').select('*').eq('kind',kind).maybeSingle()
  ])
  return {...result,sync:checked(stamp),connected:!!process.env.SCALENCY_API_KEY}
}
async function orderDetails(db,id,account){
  let read=db.from(table).select('payload,account').eq('kind','orders').eq('remote_id',id)
  if(account)read=read.eq('account',account)
  const stored=checked(await read.maybeSingle()),order=stored?.payload
  if(!order)fail('Commande introuvable.',404)
  const [entryRows,costRows,packRow]=await Promise.all([
    db.from('scalency_order_products').select('*').eq('order_id',id).eq('login',stored.account),
    db.from('scalency_sale_costs').select('*').eq('order_id',id),
    db.from('scalency_settings').select('value').eq('id',localPackPrefix+id).maybeSingle()])
  const entries=checked(entryRows),local=checked(costRows)
  const archiveIds=entries.map(e=>e.archive_line).filter(Boolean)
  const oldLines=archiveIds.length?checked(await db.from('sales_lines').select('id,actual_cost,location,notes,fees_amount,refund_amount,finance_confirmed').in('id',archiveIds)):[]
  const items=await Promise.all((order.items||[]).map(async item=>{
    const line=entries.find(e=>e.line_id===String(item.id))
    const saved=local.find(e=>e.line_id===String(item.id)),old=oldLines.find(e=>e.id===line?.archive_line)
    const ad=line?.listing&&line.account_id?checked(await db.from('scalency_inventory').select('size,emplacement').eq('remote_id',line.listing).eq('account',line.account_id).maybeSingle()):null
    return {...item,location:ad?.emplacement||old?.location||item.location,size:sizeFromLabel(item.size)||ad?.size||line?.size_text||sizeFromTitle(item.title||order.title),sku:item.sku||line?.sku,notes:saved?.notes??old?.notes,actual_cost:saved?saved.actual_cost:old?.actual_cost,fees:saved?.fees_amount??old?.fees_amount,refund:saved?.refund_amount??old?.refund_amount,confirmed:saved?saved.finance_confirmed:old?.finance_confirmed}
  }))
  await addDropLinks(db,[{lines:items}])
  return {...order,items,local_packed:packRow.data?.value?.at||null}
}
const requestId=(action,key)=>action+'-'+createHash('sha256').update(key).digest('hex')
async function once(db,user,action,key,run){
  const request_id=requestId(action,key)
  const put=await db.from('scalency_commands').insert({request_id,owner_id:user.id,action})
  if(put.error?.code==='23505'){
    const old=checked(await db.from('scalency_commands').select('result').eq('request_id',request_id).single())
    if(old.result)return old.result
    throw Object.assign(new ScalencyError('Cette demande est déjà partie. Vérifie la file Scalency avant toute nouvelle tentative.',409),{moved:true})
  }
  checked(put)
  try{
    const result=await run()
    checked(await db.from('scalency_commands').update({result}).eq('request_id',request_id))
    return result
  }catch(error){
    if(error instanceof ScalencyError&&error.status>=400&&error.status<500)checked(await db.from('scalency_commands').delete().eq('request_id',request_id))
    throw error
  }
}
const draftCols='id,version,state,fields,photos,owner_id,published_at,updated_at,stock_item_id,catalog_product_id'
async function photosFor(db,photos,seconds){
  if(!photos.length)return []
  return checked(await db.storage.from(ASSET_BUCKET).createSignedUrls(photos.map(p=>p.path),seconds)).map(x=>{if(!x.signedUrl)fail('Une photo est indisponible.',409);return x.signedUrl})
}
// Réserve la place du jour, envoie l'annonce une seule fois à Scalency et range sa demande.
async function queueListing(db,user,row,payload,at){
  const result=await once(db,user,'publish',row.id,async()=>{
    const locked=capacityResult(await db.rpc('scalency_reserve_single',{p_account:row.fields.account_id,p_owner:user.id,
      p_draft:row.id,p_version:row.version,p_fields:row.fields,p_due:at?.toISOString()||null}))
    if(!locked)throw Object.assign(new ScalencyError('Le brouillon a changé. Rouvre-le.',409),{moved:true})
    try{
      const queued=await remote('items',{method:'POST',body:payload})
      if(!queued.job?.id)throw new ScalencyError('Scalency doit confirmer la mise en file.',502)
      return queued
    }catch(error){
      // 408 and 409 do not say whether Scalency kept the listing: same rule as the lots, no blind resend.
      const rejected=error instanceof ScalencyError&&error.status>=400&&error.status<500&&![408,409].includes(error.status)
      checked(await db.from('listing_drafts').update({state:rejected?'draft':'attention',message:rejected?'Envoi refusé par Scalency':'Vérifie la file Scalency avant de réessayer.'}).eq('id',row.id).eq('state','preparing'))
      if(!rejected&&error instanceof ScalencyError&&error.status<500)throw new ScalencyError('Scalency n’a pas confirmé la mise en file. Vérifie la file avant de réessayer.',502)
      throw error
    }
  })
  checked(await db.from('listing_drafts').update({state:'scheduled',message:'En file Scalency',payload:{scalency_job_id:result.job?.id,...(row.payload?.resumed_job?{resumed_job:row.payload.resumed_job}:{})},scheduled_at:at?.toISOString()||now(),version:row.version+1}).eq('id',row.id).eq('version',row.version))
  if(result.job)await saveRecords(db,'jobs',[result.job])
  return result
}
// Une fiche d'article réel ne passe jamais par l'atelier : il lui remettrait « Sans marque » et « Très bon état ».
const catalogOnly=row=>{if(row?.fields?.real)fail('Article réel : ouvre-le dans Comptes › Articles réels.',409);return row}
async function catalogConditions(db,fields){
  return fields.catalog_id?workspaceCategoryOptions(db,fields.catalog_id):null
}
function applyCondition(fields,options){
  const next={...withBioCondition(fields),status_id:conditionForCatalog(options)}
  if(next.description.length>2000)fail('Raccourcis la bio pour conserver la ligne d’état dans les 2 000 caractères.')
  return next
}
export async function prepareScalencyPublication(db,row,{quick=false,schedule=null}={}){
  await requireWorkspaceAccount(db,row.fields.account_id)
  const options=await catalogConditions(db,row.fields)
  row.fields=applyCondition(row.fields,options)
  if(!row.fields.status_id)fail('Très bon état indisponible pour cette catégorie.',409)
  // Last gate before Scalency: never a listing without the measurements of its size.
  if(!vintedSizeMatches(options?.size_groups?.flatMap(g=>g.sizes||[]),row.fields.size_id,row.fields.size_text))fail('La taille Vinted choisie ne correspond pas à la taille '+row.fields.size_text+' de l’article.',409)
  if(!hasSizeMeasures(row.fields.description,row.fields.size_text))fail('Mesures de la taille '+(row.fields.size_text||'')+' absentes de la bio : relance le robot sur ce SKU ou ajoute-les avant la mise en ligne.',409)
  if(quick)await verifyQuickFields(db,row.fields,options)
  const at=schedule?new Date(schedule):null
  if(at&&(!Number.isFinite(at.getTime())||at<=new Date()||at.getTime()-Date.now()>30*86400000))fail('Choisis une date future dans les 30 prochains jours.')
  const payload=draftPayload(row,await photosFor(db,row.photos,35*86400),row.fields.account_id,at?.toISOString())
  const source=await draftSource(db,row.stock_item_id,row.catalog_product_id,row.fields.sku)
  await guardSupplierSend(db,row,source)
  if(source.stock?.emplacement)payload.location=source.stock.emplacement
  const supplier=source.stock?.shein_url||source.product?.supplier_url
  if(supplier&&/^https?:\/\//i.test(supplier))payload.supplier_link=supplier
  async function validatePayload(){
    const preview=await remote('items',{method:'POST',body:{...payload,dry_run:true}})
    if(preview.dry_run!==true||preview.would_queue!==true)fail(preview.reason||'Scalency ne peut pas accepter cette annonce.',409)
    await requireWorkspaceAccount(db,row.fields.account_id)
    return preview
  }
  return {payload,preview:await validatePayload(),at}
}
// Writes the title, bio and Vinted fields of a draft already locked as "running". The batch ends "ready" (ready to post)
// or "review"; any failure is recorded on the draft so the studio shows it.
async function fillLockedDraft(db,user,row,payload,version,writer=null){
  try{return await prepareQuickDraft(db,user,null,{...row,payload,version},null,reviewMetadata,null,writer)}
  catch(error){
    const batch={...payload.batch,status:'error',missing:[error.message||'Le remplissage a été interrompu.']}
    checked(await db.from('listing_drafts').update({payload:{...payload,batch},version:version+1,updated_at:now()}).eq('owner_id',user.id).eq('id',row.id).eq('state','draft').eq('version',version))
    throw error
  }
}
// After the photo deposit of a preparation: its draft is written at once, as its owner, so it lands in "ready to post".
export async function fillPreparedDraft(db,id){
  if(!isId(id))fail('Fiche invalide.')
  const row=checked(await db.from('listing_drafts').select(draftCols+',payload').eq('id',id).maybeSingle())
  if(!row||row.state!=='draft')return {skipped:'absent'}
  const batch=row.payload?.batch
  if(batch?.status==='ready'||batch?.status==='review')return {skipped:batch.status}
  if(batch?.status==='running'&&Date.now()-Date.parse(batch.started)<600000)return {skipped:'running'}
  if(!row.photos?.length||!row.fields?.account_id)return {skipped:'incomplete'}
  await requireWorkspaceAccount(db,row.fields.account_id)
  const started=now(),version=row.version+1,user={id:row.owner_id}
  const payload={...row.payload,scalency_source:'stock-vinted',batch:{...batch,status:'running',started}}
  const locked=checked(await db.from('listing_drafts').update({payload,version,updated_at:started}).eq('owner_id',user.id).eq('id',row.id).eq('state','draft').eq('version',row.version).select('id').maybeSingle())
  if(!locked)return {skipped:'changed'}
  const saved=await fillLockedDraft(db,user,row,payload,version)
  return {id:row.id,status:saved.missing?.length?'review':'ready',missing:saved.missing||[]}
}
async function getDraft(db,user,id){
  const row=checked(await db.from('listing_drafts').select(draftCols+',payload').eq('id',remoteId(id)).eq('owner_id',user.id).maybeSingle())
  if(!row)fail('Brouillon introuvable.',404)
  return row
}
async function drafts(db,user,q){
  const page=Math.max(0,parseInt(q.page,10)||0)
  const r=beyond(await db.from('listing_drafts').select('id,version,state,fields,updated_at',{count:'exact'}).eq('owner_id',user.id).eq('state','draft').order('updated_at',{ascending:false}).range(page*pageSize,(page+1)*pageSize-1))
  checked(r);return {rows:r.data,total:r.count,page,pageSize}
}
const pushActions=['push','push-on','push-off','push-test']
// Les listes courtes de l'accueil (aussi lues par le résumé du matin envoyé au téléphone).
export async function readHome(db,role){
  const groups=role==='admin'?['orders','items','jobs','accounts','conversations']:['orders','items']
  const [pages,sync,toSend]=await Promise.all([
    Promise.all(groups.map(k=>collectionPage(db,k,{filter:({orders:'prepare',items:'withdraw',jobs:'failed',conversations:'unread'})[k]},5))),
    db.from('scalency_sync').select('*').in('kind',groups),
    // Même nombre que l'écran Ventes ; en cas d'échec, l'ancien décompte reste affiché.
    readSalesToSend(db).catch(()=>null)
  ])
  if(toSend)Object.assign(pages[0],toSend)
  const stamps=new Map(checked(sync).map(row=>[row.kind,row]))
  return {connected:!!process.env.SCALENCY_API_KEY,groups:Object.fromEntries(groups.map((k,i)=>[k,{total:pages[i].total,rows:pages[i].rows,...(pages[i].next?{pack:pages[i].pack,waiting:pages[i].waiting,late:pages[i].late,next:pages[i].next}:{}),sync:stamps.get(k)||null}]))}
}
export async function scalencyHandler(req,res,{db,user,role}){
  const q=req.query, b=req.body||{}, action=req.method==='GET'?q.view:b.action
  if(role!=='admin'&&!['shop-board','shop-refresh','home','day','orders','items','order','label','pack','unpack','stock','stock-photos','link','relations','product',...pushActions].includes(action)&&!(action==='sync'&&['orders','items'].includes(b.kind)))fail('Réservé à l’administrateur.',403)
  // Résumé du matin : chacun abonne ou désabonne son propre téléphone.
  if(pushActions.includes(action))return (await import('./morning-summary.js')).pushHandler(req,res,{db,user,role})
  if(req.method==='GET'){
    if(action==='shop-board')return res.json(await readShopBoard(db,user,role==='admin'))
    if(action==='server-status')return res.json(await readServerMemory(db))
    if(action==='stock-photos')return res.json(await (await import('./stock-photos.js')).readStockPhotos(db))
    if(action==='hidden-listings'){res.setHeader('Cache-Control','private, no-store');return res.json(await (await import('./listing-guard.js')).hiddenCases())}
    if(action==='shop-refresh')return res.json(await refreshShopPage(db,q.source,q.cursor||'',q.force==='1'))
    if(action==='daily-publications'){
      if(!validDay(q.day))fail('Choisis un jour valide.',400)
      res.setHeader('Cache-Control','private, no-store')
      let syncDelayed=false
      if(q.reconcile==='1'&&q.day===parisDay()){
        try{await syncPage(db,'jobs')}catch{syncDelayed=true}
      }
      const report=checked(await db.rpc('scalency_publications_on_day',{p_day:q.day}))
      return res.json({...report,syncDelayed})
    }
    if(action==='sku-feed'||action==='sku-references'){
      res.setHeader('Cache-Control','private, no-store')
      return res.json(action==='sku-feed'?await skuFeed(q.feed,q.cursor||''):await skuReferences(db,user))
    }
    if(action==='cadence'){
      res.setHeader('Cache-Control','private, no-store')
      // quick: what the database already knows, at once. The page asks for the full report at the same time,
      // which waits for Scalency (up to several seconds) and replaces it.
      if(q.quick==='1')return res.json(await cadenceReport(db,user.id))
      const [rows,counts]=await Promise.all([
        syncPage(db,'jobs').then(()=>cadenceReport(db,user.id)),activePublicationCounts()
      ])
      return res.json(rows.map(row=>({...row,queued:counts?(counts.get(row.account)??0):null})))
    }
    if(action==='publication-planning'){
      if(!validDay(q.day)||!['planned','added'].includes(q.filter))fail('Choisis une date et un filtre valides.',400)
      res.setHeader('Cache-Control','private, no-store')
      let syncDelayed=false
      const params={p_owner:user.id,p_day:q.day,p_filter:q.filter,p_account:q.account?remoteId(q.account):null,
        p_page:Math.min(100000,Math.max(0,parseInt(q.page,10)||0))}
      // all : toutes les lignes du jour, pour compter par compte. La base les donne par pages de 40.
      const page=async n=>checked(await db.rpc('scalency_publication_planning',{...params,p_page:n}))
      const read=async()=>{
        if(q.all!=='1')return page(params.p_page)
        const first=await page(0),more=Math.min(25,Math.ceil(first.total/first.pageSize))-1
        const rest=more>0?await Promise.all(Array.from({length:more},(_,n)=>page(n+1))):[]
        // Une annonce arrivée entre deux pages peut y figurer deux fois : elle n'est comptée qu'une fois.
        const rows=[...new Map([first,...rest].flatMap(p=>p.rows).map(r=>[r.account+'/'+r.id,r])).values()]
        return {...first,rows}
      }
      if(q.quick==='1')return res.json({...await read(),syncDelayed:false,quick:true})
      const [report,counts]=await Promise.all([
        syncPage(db,'jobs').catch(()=>{syncDelayed=true}).then(read),
        activePublicationCounts()
      ])
      const accounts=report.accounts.map(row=>({...row,queued:counts?(counts.get(row.account)??0):null}))
      return res.json({...report,accounts,syncDelayed:syncDelayed||!counts})
    }
    if(action==='lot-capacity'){
      if(!validDay(q.day))fail('Choisis un jour valide.',400)
      res.setHeader('Cache-Control','private, no-store')
      return res.json(capacityResult(await db.rpc('scalency_daily_capacity',{p_account:remoteId(q.account),p_day:q.day})))
    }
    if(action==='batch-drafts')return res.json(await batchDrafts(db,user,q))
    if(action==='publication-lots')return res.json(await publicationLots(db,user,q,saveRecords))
    if(action==='publication-tracking')return res.json(await publicationTracking(db,user,q))
    if(action==='account-health'){
      res.setHeader('Cache-Control','private, no-store')
      if(q.account)return res.json(await requireWorkspaceAccount(db,q.account))
      return res.json(q.quick==='1'?await readStoredHealth(db):await readAccountHealth(db))
    }
    if(action==='title-ai'){
      const {titleAiStatus,writeAiTitle}=await import('./listing-ai-title.js')
      res.setHeader('Cache-Control','private, no-store')
      // Both titles of one listing side by side. Nothing is saved.
      if(q.draft){
        const row=await getDraft(db,user,q.draft),product=row.catalog_product_id?await catalogProduct(db,row.catalog_product_id):null
        const fields={...row.fields,title:''},facts=listingFacts(product,fields.size_text||'')
        const site=generateListingText({fields},[],[],listingColors,{quick:true,shein:facts}).title
        const {title,model,failed}=await writeAiTitle(db,{facts,fields,draft:site,loadCover:async()=>(await batchImages(db,user.id,row.photos.slice(0,1)))[0]})
        return res.json({current:row.fields.title,site,ai:title||null,model:model||null,failed:failed||null})
      }
      return res.json(await titleAiStatus(db))
    }
    if(action==='quick-profiles')return res.json({...await quickProfiles(db,user),private_gemini:privateGeminiAvailable(user)})
    if(action==='relations')return res.json(await connectedRecords(db,user,role,q))
    if(action==='product')return res.json(await catalogProduct(db,q.id))
    if(action==='draft-source')return res.json(await draftSource(db,q.piece,q.product,q.sku))
    if(action==='orders'&&q.filter==='archive'){
      const page=Math.max(0,parseInt(q.page)||0)
      let read=db.from('workspace_sales').select('id,source,account_login,actual_cost,notes,location,sale_date,order_status,listing_photo_url',{count:'exact'}).gte('sale_date',salesStart)
      if(q.focus)read=read.eq('id',value(q,'focus'))
      const result=beyond(await read.order('sale_date',{ascending:false}).order('id').range(page*pageSize,(page+1)*pageSize-1))
      checked(result)
      return res.json({page,pageSize,total:result.count,rows:result.data.map(x=>({remote_id:x.id,account:x.account_login,payload:{archive:true,id:x.id,title:x.source?.title,account:x.account_login,status_fr:x.order_status,photo_url:x.listing_photo_url,actual_cost:x.actual_cost,notes:x.notes,location:x.location,date:x.sale_date}}))})
    }
    if(collections.includes(action))return res.json(await list(db,action,q))
    if(action==='day'){
      res.setHeader('Cache-Control','private, no-store')
      return res.json(await (await import('./day-board.js')).readDay(db,user,role))
    }
    if(action==='home')return res.json(await readHome(db,role))
    if(action==='stock'){
      const page=Math.max(0,parseInt(q.page,10)||0)
      let read=db.from('items').select('id,category,size,photo_url,emplacement,status,shein_url',{count:'exact'}).is('deleted_at',null).eq('status','en_stock')
      if(q.search)read=read.ilike('emplacement','%'+value(q,'search')+'%')
      const r=beyond(await read.order('emplacement').order('id').range(page*pageSize,(page+1)*pageSize-1));checked(r)
      return res.json({rows:r.data,total:r.count,page,pageSize})
    }
    if(action==='order')return res.json(await orderDetails(db,remoteId(q.id),q.account))
    if(action==='label'){const id=remoteId(q.id),order=await remote('orders/'+id);if(orderClosure(order))fail('Cette vente est annulée ou en incident.',409);const pdf=await remote('orders/'+id+'/label',{pdf:true});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="bordereau.pdf"');return res.send(pdf)}
    if(action==='thread'){
      const id=remoteId(q.id),account=remoteId(q.account)
      const thread=await remote('conversations/'+id,{query:{account_id:account}})
      const listing=thread.item?.vinted_id||thread.item?.id||thread.item_id
      if(listing&&(!thread.account_id||String(thread.account_id)===account))
        checked(await db.from('scalency_thread_items').upsert({account,thread:id,listing:remoteId(listing)}))
      return res.json(thread)
    }
    if(action==='real-articles'||action==='real-article'||action==='drop-articles'){
      const {realArticles,realArticle,dropArticles}=await import('./real-articles.js')
      res.setHeader('Cache-Control','private, no-store')
      return res.json(action==='real-article'?await realArticle(db,user,q.id,photosFor):action==='drop-articles'?await dropArticles(db,user,undefined,{day:q.day}):await realArticles(db,user))
    }
    if(action==='drafts')return res.json(await drafts(db,user,q))
    if(action==='draft'){
      const {payload,...row}=await getDraft(db,user,q.id)
      return res.json({...row,urls:await photosFor(db,row.photos,3600)})
    }
    if(action==='catalogs')return res.json(await remote('catalogs',{query:{limit:100,cursor:q.cursor}}))
    if(action==='catalog-tree')return res.json({data:await listingCatalogs(db)})
    if(action==='catalog-choices')return res.json({data:catalogChoices(await listingCatalogs(db))})
    if(action==='category')return res.json(await workspaceCategoryOptions(db,q.id))
    if(action==='connection')return res.json({configured:!!process.env.SCALENCY_API_KEY,...await (await import('./scalency-webhook.js')).webhookState(db)})
    fail('Vue inconnue.',404)
  }
  if(req.method!=='POST')fail('Méthode invalide.',405)
  if(action==='listing-sku')return res.json(await saveListingSku(db,b))
  if(action==='stock-photos-save')return res.json(await (await import('./stock-photos.js')).saveStockPhotos(db,b))
  if(action==='listing-unmask')return res.json(await (await import('./listing-guard.js')).unmaskCase(b))
  if(action==='sku-link')return res.json(await linkSku(db,b))
  if(action==='cadence-save')return res.json(await setCadence(db,b))
  if(action==='account-start'){const {saveStart}=await import('./account-start.js');return res.json(await saveStart(db,b))}
  if(action==='account-kind'){const {saveKind}=await import('./account-kind.js');return res.json(await saveKind(db,b))}
  if(action==='account-retire'){const {retireAccount}=await import('./account-retire.js');return res.json(await retireAccount(db,user,b))}
  if(action==='account-steps'){const {followSteps}=await import('./account-steps.js');return res.json(await followSteps(db))}
  if(['real-photo','real-create','real-save','real-send','real-move','real-check','real-return','real-delete','drop-create','drop-photos','drop-source','drop-go'].includes(action)){
    const real=await import('./real-articles.js')
    if(action==='real-photo')return res.json(await real.checkPhoto(db,user,b))
    if(action==='real-return')return res.json(await real.returnReal(db,user,b,{saveRecords,sentKey:id=>requestId('publish',id)}))
    if(action==='real-check')return res.json(await real.checkReal(db,user,b,{saveRecords,sentKey:id=>requestId('publish',id)}))
    if(action==='real-move')return res.json(await real.moveReal(db,user,b,{saveRecords}))
    if(action==='real-create')return res.json(await real.createReal(db,user,b))
    if(action==='drop-create')return res.json(await real.createDrop(db,user,b))
    if(action==='drop-photos')return res.json(await real.dropPhotos(db,user,b))
    if(action==='drop-source')return res.json(await real.saveDropSource(db,user,b))
    if(action==='drop-go')return res.json(await real.sendPlanned(db,user,b,{photosFor,queueListing}))
    if(action==='real-save')return res.json(await real.saveReal(db,user,b))
    if(action==='real-delete')return res.json(await real.removeReal(db,user,b))
    return res.json(await real.sendReal(db,user,b,{photosFor,queueListing}))
  }
  if(action==='account-works')return res.json(await putAccountBack(db,b.account,b.seen))
  if(action==='manage-publication')return res.json(await managePublication(db,user,b,saveRecords))
  if(action==='move-publications')return res.json(await reschedulePublications(db,user,b,saveRecords))
  if(action==='accept-lot')return res.json(await acceptPublicationLot(db,user,b))
  if(action==='transmit-lot')return res.json(await transmitPublicationLot(db,user,b.lot,prepareScalencyPublication,saveRecords))
  if(action==='retry-lot-entry')return res.json(await retryLotEntry(db,user,b))
  if(action==='settle-lot-entry')return res.json(await settleLotEntry(db,user,b,saveRecords))
  if(action==='resume-lot-entry')return res.json(await resumeFailedEntry(db,user,b))
  if(action==='lot-duplicates')return res.json(await reviewDuplicates(db,user,b))
  if(action==='lot-review-edit'){
    const row=await getDraft(db,user,b.id)
    checkBatchSubmission(row,b.account)
    if(row.state!=='draft'||row.version!==b.version)fail('La fiche a changé. Actualise le récapitulatif.',409)
    await requireWorkspaceAccount(db,row.fields.account_id)
    const price=String(b.price??'').trim().replace(',','.'),typed=String(b.size??'').trim()
    if(!/^\d{1,5}(?:\.\d{1,2})?$/.test(price)||Number(price)<=0||!typed||typed.length>60)fail('Vérifie le prix et la taille.')
    const size=typed===row.fields.size_text?typed:listingSizeLabel(typed)
    const options=await catalogConditions(db,row.fields),fields={...row.fields,price}
    if(size!==fields.size_text){
      const sizeId=matchingSize(size,options)
      if(!sizeId)fail('Choisis une taille proposée pour cette catégorie dans le formulaire détaillé.')
      const source=await draftSource(db,row.stock_item_id,row.catalog_product_id,fields.sku)
      const measures=listingFacts(source.product,size)?.measures||[]
      Object.assign(fields,updateSeoDetails(fields,{size,measures}),{size_text:size,size_id:sizeId})
    }
    await verifyQuickFields(db,fields,options)
    const saved=checked(await db.from('listing_drafts').update({version:row.version+1,fields,updated_at:now()})
      .eq('id',row.id).eq('owner_id',user.id).eq('state','draft').eq('version',row.version).select('id,version,fields').maybeSingle())
    if(!saved)fail('La fiche a changé. Actualise le récapitulatif.',409)
    return res.json(saved)
  }
  if(action==='cost'){
    const id=remoteId(b.id), line=remoteLine(b.line),order=await orderDetails(db,id,b.account)
    if(!order.items.some(i=>String(i.id)===line))fail('Article introuvable.',404)
    const cost=b.cost===''?null:Number(b.cost)
    if(cost!==null&&(!Number.isFinite(cost)||cost<0||cost>99999999)||typeof b.notes!=='string'||b.notes.length>2000)fail('Coût ou note invalide.')
    const patch={order_id:id,line_id:line,actual_cost:cost,notes:b.notes}
    for(const [field,property] of [['fees','fees_amount'],['refund','refund_amount']]){
      if(!Object.hasOwn(b,field))continue
      const amount=b[field]===''?null:Number(b[field])
      if(amount!==null&&(!Number.isFinite(amount)||amount<0||amount>99999999))fail('Montant invalide.')
      patch[property]=amount
    }
    if(b.confirmed===true&&(cost===null||patch.fees_amount==null||patch.refund_amount==null))fail('Renseigne le coût, les frais et les remboursements, y compris les montants à zéro.')
    patch.finance_confirmed=b.confirmed===true
    checked(await db.from('scalency_sale_costs').upsert(patch))
    return res.json({saved:true})
  }
  if(action==='sync'){
    return res.json(await syncPage(db,b.kind,{older:b.older===true,force:b.force===true}))
  }
  if(action==='link'){
    const result=await db.rpc('scalency_set_piece',{p_account:remoteId(b.account),p_listing:remoteId(b.id),p_item:b.item===null?null:remoteId(b.item),p_previous:b.previous?remoteId(b.previous):null})
    if(result.error?.message==='link_changed')fail('L’association a changé. Actualise la fiche.',409)
    checked(result)
    return res.json({saved:true})
  }
  if(action==='pack'){
    const id=remoteId(b.id), order=await remote('orders/'+id)
    if(orderClosure(order))fail('Cette vente est annulée ou en incident. Actualise les ventes.',409)
    // Printing the label or the « Emballé » button of Ventes is the confirmation: no per-item check then.
    if(!order.packed_at&&!b.label&&b.confirmed!==true&&(!Array.isArray(order.items)||!order.items.length||!order.items.every(i=>closedLine(i)||b.checks?.[i.id]==='visual')))fail('Vérifie chaque pièce avant de confirmer.')
    let local=false
    if(!order.packed_at){
      try{await remote('orders/'+id+'/pack',{method:'POST',body:{checks:Object.fromEntries((order.items||[]).map(i=>[i.id,'visual']))}})}
      catch(error){
        // Scalency refuse tant que l'article n'est pas reçu dans son stock (« pas réservés en stock »), ou pour une autre
        // raison métier. Le colis est confirmé ici (bordereau imprimé, bouton ou pièces vérifiées) : la vente est notée emballée
        // sur Stock Vinted quel que soit le texte du refus. Accès refusé, vente inconnue, limite ou panne : l'erreur remonte.
        if(!(error instanceof ScalencyError)||error.status<400||error.status>=500||[401,403,404,408,429].includes(error.status))throw error
        checked(await db.from('scalency_settings').upsert({id:localPackPrefix+id,value:{at:new Date().toISOString(),reason:String(error.message).slice(0,200)}},{onConflict:'id'}))
        local=true
        // Le bordereau est noté imprimé chez Scalency ; une limite ou une panne se réessaie, un refus métier est ignoré.
        if(b.label===true&&!order.printed_at)await remote('orders/'+id+'/label/printed',{method:'POST',body:{}}).catch(e=>{if(!(e instanceof ScalencyError)||e.status===429||e.status>=500)throw e})
      }
    }
    await saveRecords(db,'orders',[await remote('orders/'+id)])
    return res.json({packed:true,...(local?{local:true}:{})})
  }
  // Impression ratée ou clic par erreur : la vente revient dans « À emballer ».
  if(action==='unpack'){
    const id=remoteId(b.id),order=await remote('orders/'+id)
    if(order.packed_at)fail('Scalency a enregistré ce colis comme emballé : la correction se fait dans Scalency.',409)
    checked(await db.from('scalency_settings').delete().eq('id',localPackPrefix+id))
    return res.json({packed:false})
  }
  if(action==='webhook'){
    const {enableWebhook}=await import('./scalency-webhook.js')
    return res.json(await enableWebhook(db))
  }
  if(action==='batch-discard'){
    const drafts=b.drafts,account=remoteId(b.account)
    if(!Array.isArray(drafts)||!drafts.length||drafts.some(d=>!d||!isId(d.id)||!Number.isSafeInteger(d.version)||d.version<1)
      ||new Set(drafts.map(d=>d.id)).size!==drafts.length)fail('Sélection de brouillons invalide.',400)
    const result=await db.rpc('scalency_discard_ready_drafts',{p_owner:user.id,p_account:account,p_drafts:drafts.map(({id,version})=>({id,version}))})
    if(result.error?.code==='P0001'&&result.error.message==='ready_draft_changed')fail('La sélection a changé. Actualise la liste avant de supprimer les annonces.',409)
    return res.json({removed:checked(result)})
  }
  if(action==='quick-size')return res.json(await saveQuickSize(db,b.account,b.size))
  if(action==='quick-brand')return res.json(await saveQuickBrand(db,b.account,b.name))
  if(action==='save'||action==='save-review'||action==='batch-create'){
    if(action==='batch-create'&&(b.owner!==user.id||b.version!=null))fail('Session différente. Rouvre l’atelier avec le compte d’origine.',409)
    const id=remoteId(b.id), input=listingFields(b.fields,{scalency:true})
    if(input.account_id||action==='batch-create')await requireWorkspaceAccount(db,input.account_id)
    const [options,photos]=await Promise.all([
      catalogConditions(db,input).catch(error=>{
        if(error instanceof CatalogTemporarilyUnavailable&&action!=='batch-create')return null
        throw error
      }),
      verifiedPhotos(db,user.id,b.photos)
    ])
    const fields=completeDraftOptions(applyCondition(input,options),options)
    if(input.catalog_id&&!options)fields.status_id=input.status_id
    if(action==='batch-create'){
      if(!isId(id))fail('Identifiant de brouillon invalide.',400)
      const saved=checked(await db.rpc('scalency_create_batch_draft',{p_id:id,p_owner:user.id,p_fields:fields,p_photos:photos}).select(draftCols+',payload').maybeSingle())
      if(!saved)return res.json({id,state:'discarded',batch:null})
      const {payload,...draft}=saved
      return res.json({...draft,batch:payload?.batch||null})
    }
    // Une fiche corrigée n'affiche plus le motif de son dernier retour de lot.
    const row={fields,photos,updated_at:now(),message:null}
    const previous=b.version==null?null:catalogOnly(await getDraft(db,user,id))
    const relink=Object.hasOwn(b,'piece')||Object.hasOwn(b,'product')
    const refreshMeasures=fields.description&&(
      previous?.fields.size_text!==fields.size_text||previous?.fields.sku!==fields.sku||previous?.payload?.batch||relink)
    if(relink||refreshMeasures&&(previous?.catalog_product_id||fields.sku)){
      const source=await draftSource(db,relink?b.piece:previous?.stock_item_id,relink?b.product:previous?.catalog_product_id,fields.sku)
      if(relink){row.stock_item_id=source.stock?.id||null;row.catalog_product_id=source.product?.id||null}
      if(refreshMeasures&&source.product)Object.assign(fields,syncDraftMeasures(fields,listingFacts(source.product,fields.size_text),{sameArticle:!relink&&previous?.fields.sku===fields.sku}))
    }
    if(action==='save-review'||previous?.payload?.batch){
      const review=await reviewEditedDraft(db,fields,photos,options)
      const batch={...review,...describeDraftCatalogIssues(fields,options,review.missing)}
      if(previous?.payload?.batch?.ai_model)batch.ai_model=previous.payload.batch.ai_model
      if(previous?.payload?.batch?.writing)batch.writing=previous.payload.batch.writing
      row.payload={...previous?.payload,scalency_source:'stock-vinted',batch}
    }
    let result=b.version==null?await db.from('listing_drafts').insert({payload:{scalency_source:'stock-vinted'},...row,id,owner_id:user.id}).select(draftCols).single():
      await db.from('listing_drafts').update({...row,version:b.version+1}).eq('id',id).eq('owner_id',user.id).eq('state','draft').eq('version',b.version).select(draftCols).maybeSingle()
    if(!checked(result))fail('Ce brouillon a changé. Rouvre-le avant de continuer.',409)
    return res.json({...result.data,batch:row.payload?.batch})
  }
  if(action==='fill-colors'){
    const {fillMissingColors}=await import('./fill-colors.js')
    return res.json(await fillMissingColors(db,user,{skip:b.skip}))
  }
  if(['generate','autofill','autopost','validate','publish','quick-publish','batch-generate','batch-submit'].includes(action)){
    let row=catalogOnly(await getDraft(db,user,b.id))
    if(row.version!==b.version||row.state!=='draft')fail('Ce brouillon a changé. Actualise avant de continuer.',409)
    if(['generate','autofill','autopost','batch-generate'].includes(action))await requireWorkspaceAccount(db,row.fields.account_id)
    if(action==='batch-generate'){
      const useGemini=b.writer==='gemini-free-test'
      if(useGemini&&!privateGeminiAvailable(user))fail('Essai Gemini réservé au propriétaire.',403)
      const writer=useGemini?args=>writePrivateGemini({...args,loadCover:async()=>(await batchImages(db,user.id,args.row.photos.slice(0,1)))[0]}):null
      const batch=row.payload?.batch
      const titleOnly=useGemini&&needsSearchTitle(batch?.writing)&&(batch.status==='ready'||batch.title_refresh===true)
      const started=now(),version=row.version+1
      const payload={...row.payload,scalency_source:'stock-vinted',batch:{...batch,status:'running',started,...(titleOnly?{title_refresh:true}:{})}}
      if(row.payload?.batch?.status==='running'&&Date.now()-Date.parse(row.payload.batch.started)<600000)fail('Cette annonce est déjà en cours de remplissage.',409)
      const locked=checked(await db.from('listing_drafts').update({payload,version,updated_at:started}).eq('owner_id',user.id).eq('id',row.id).eq('state','draft').eq('version',row.version).select('id').maybeSingle())
      if(!locked)fail('Le brouillon a changé. Actualise la liste.',409)
      if(titleOnly){
        const {started:_started,title_refresh:_refresh,title_error:_error,...previous}=batch
        const ready=hasSizeMeasures(row.fields.description,row.fields.size_text)?{...previous,status:'ready'}:{...previous,status:'review',missing:[...new Set([...(previous.missing||[]),'Mesures de la taille dans la bio'])]}
        const finish=patch=>db.from('listing_drafts').update({...patch,version:version+1,updated_at:now()})
          .eq('owner_id',user.id).eq('id',row.id).eq('state','draft').eq('version',version).select('id,fields,version').maybeSingle()
        let result
        try{result=await refreshPrivateGeminiTitle({row})}
        catch(error){
          checked(await finish({payload:{...row.payload,batch:{...ready,title_error:error.message}}}))
          throw error
        }
        const saved=checked(await finish({fields:{...row.fields,title:result.title},payload:{...row.payload,batch:{...ready,writing:result.writing}}}))
        if(!saved)fail('Le brouillon a changé. Actualise la liste.',409)
        return res.json({...saved,missing:ready.missing||[]})
      }
      return res.json(await fillLockedDraft(db,user,row,payload,version,writer))
    }
    if(action==='batch-submit')checkBatchSubmission(row,b.account)
    if(action==='autofill')return res.json(await prepareQuickDraft(db,user,req,row,null))
    if(action==='autopost'){
      const prepared=await prepareQuickDraft(db,user,req,row,null)
      if(prepared.missing.length)return res.json(prepared)
      row={...row,...prepared}
    }
    if(action==='generate'){
      if(!row.photos.length)fail('Ajoute une photo du vêtement.')
      const presets=await readListingSettings(db,row.fields.account_id||null)
      const source=await draftSource(db,null,row.catalog_product_id,row.fields.sku)
      const facts=listingFacts(source.product,row.fields.size_text||'')
      const result=await generateListingText({...row,fields:{...row.fields,seo_condition:bioCondition}},[],await listingCatalogs(db),listingColors,{settings:presets.effective,quick:true,shein:facts})
      return res.json({title:result.title,description:result.description})
    }
    const {payload,preview,at}=await prepareScalencyPublication(db,row,{quick:['quick-publish','autopost','batch-submit'].includes(action),schedule:b.schedule})
    if(action==='validate')return res.json(preview)
    return res.json(await queueListing(db,user,row,payload,at))
  }
  if(action==='reply'||action==='offer'){
    const id=remoteId(b.id),account=remoteId(b.account), thread=await remote('conversations/'+id,{query:{account_id:account}})
    // Une vente appelle souvent une réponse (« c'est parti ? ») : seule une offre demande un article encore en vente.
    if(action==='offer'){
      const itemId=thread.item?.vinted_id||thread.item?.id||thread.item_id
      if(!itemId)fail('Disponibilité de l’article inconnue. Ouvre la conversation dans Scalency.',409)
      const item=await remote('items/'+remoteId(itemId),{query:{account_id:account}})
      if(item.status!=='active'||item.sold!==false)fail('Cet article n’est plus en vente : tu peux répondre, pas faire d’offre.',409)
    }
    const data=action==='reply'?{text:String(b.text||'').trim()}:{price:Number(b.price)}
    if(action==='reply'&&(!data.text||data.text.length>2000)||action==='offer'&&!(data.price>0))fail('Vérifie le contenu de la réponse.')
    const result=await once(db,user,action,[account,id,remoteId(b.request)].join('/'),()=>remote('conversations/'+id+'/'+action,{method:'POST',body:{...data,account_id:account}}))
    return res.json(result)
  }
  fail('Action inconnue.',404)
}

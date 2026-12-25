import {readPicked} from './hand-picked.js'
import {capacityResult} from './scalency-cadence.js'
import {lotDays} from '../src/lib/lotSchedule.js'
import {requireWorkspaceAccount} from './scalency-account-health.js'
import {createHash,randomUUID} from 'node:crypto'
import {remote,remoteId,ScalencyError} from './scalency-api.js'
import {isId} from './dotb.js'
import {ASSET_BUCKET,ownedAsset} from './resources.js'
import {findRequest} from './scalency-unconfirmed.js'
import {beyond} from './pagination.js'

const checked=result=>{if(result.error)throw result.error;return result.data}
const waitMessage='En attente de la confirmation de Scalency. Vérifie la file avant toute nouvelle tentative.'

export function lotKey(owner,account,entries,window=null){
  if(!Array.isArray(entries)||!entries.length||entries.length>100||entries.some(e=>!isId(e?.id)||!Number.isSafeInteger(e.version)||e.version<1)
    ||new Set(entries.map(e=>e.id)).size!==entries.length)throw new ScalencyError('Sélectionne entre 1 et 100 annonces prêtes de ce compte.')
  const versions=entries.map(e=>[e.id,e.version])
  const key=window?[owner,account,versions,window.day,window.from,window.to,...(window.firstCount===undefined?[]:[window.firstCount])]:[owner,account,versions.sort((a,b)=>a[0].localeCompare(b[0]))]
  return createHash('sha256').update(JSON.stringify(key)).digest('hex')
}

export async function acceptPublicationLot(db,user,body){
  const account=remoteId(body.account),entries=body.entries
  const id=lotKey(user.id,account,entries,body.window)
  let plan
  if(body.window!=null){
    try{plan=lotDays(body.window,entries.length).flatMap(group=>group.times.map(at=>({at,until:group.end})))}catch(error){throw new ScalencyError(error.message)}
  }
  try{await requireWorkspaceAccount(db,account)}
  catch(error){
    // A retry may arrive after its lot was already accepted, even if the account is now restricted.
    const existing=checked(await db.from('scalency_publication_lots').select('id').eq('id',id).eq('owner_id',user.id).maybeSingle())
    if(existing)return {id,count:entries.length}
    throw error
  }
  // Register delivery before committing the lot so a closed tab cannot strand it.
  const {scheduleLotTransfer}=await import('./scalency-delivery.js')
  await scheduleLotTransfer(user.id,id)
  const accepted=await db.rpc('scalency_accept_limited_lot',{p_lot:id,p_owner:user.id,p_account:account,
    p_entries:entries.map(({id,version},i)=>plan?{id,version,...plan[i]}:{id,version})})
  if(accepted.error?.message==='lot_window')throw new ScalencyError('Choisis un créneau futur dans les 30 prochains jours.',409)
  if(accepted.error?.code==='23505'||['lot_changed','lot_conflict'].includes(accepted.error?.message))throw new ScalencyError('Une fiche a changé ou appartient déjà à un lot. Actualise l’atelier pour relire la sélection.',409)
  capacityResult(accepted)
  return {id,count:entries.length}
}

export async function retryLotEntry(db,user,{id}){
  if(!isId(id))throw new ScalencyError('Annonce inconnue.')
  const item=checked(await db.from('scalency_lot_entries').select('draft_id,reviewed_version,status,scheduled_for,lot:scalency_publication_lots!inner(owner_id,account)')
    .eq('id',id).eq('lot.owner_id',user.id).maybeSingle())
  if(!item||item.status!=='failed')throw new ScalencyError('Cette annonce doit être vérifiée dans son suivi.',409)
  if(item.scheduled_for)throw new ScalencyError('Choisis un nouveau créneau depuis l’atelier.',409)
  return acceptPublicationLot(db,user,{account:item.lot.account,entries:[{id:item.draft_id,version:item.reviewed_version+2}]})
}

// « À vérifier » : la réponse de Scalency s'est perdue. Sa propre liste tranche. Retrouvée, l'annonce reprend son suivi ;
// jamais reçue, sa fiche redevient un brouillon prêt. Rien n'est envoyé ici.
export async function settleLotEntry(db,user,{id},saveRecords,request){
  if(!isId(id))throw new ScalencyError('Annonce inconnue.')
  const item=checked(await db.from('scalency_lot_entries').select('draft_id,reviewed_version,status,job_id,sku,title,next_attempt,lot:scalency_publication_lots!inner(owner_id,account)')
    .eq('id',id).eq('lot.owner_id',user.id).maybeSingle())
  if(!item||item.status!=='uncertain'||item.job_id)throw new ScalencyError('Cette annonce n’est plus à vérifier. Actualise le suivi.',409)
  const draft=checked(await db.from('listing_drafts').select('id,state,version,payload').eq('id',item.draft_id).eq('owner_id',user.id).maybeSingle())
  if(!draft||draft.state!=='attention'||draft.payload?.scalency_job_id)throw new ScalencyError('La fiche a changé depuis cet envoi. Ouvre-la dans Annonces.',409)
  const job=await findRequest(db,{draft:draft.id,account:item.lot.account,sku:item.sku,title:item.title,since:item.next_attempt},request)
  const change=patch=>db.from('listing_drafts').update(patch).eq('id',draft.id).eq('owner_id',user.id).eq('state','attention').eq('version',draft.version).select('id').maybeSingle().then(checked)
  const close=patch=>db.from('scalency_lot_entries').update(patch).eq('id',id).eq('status','uncertain').is('job_id',null).then(checked)
  if(job){
    if(!await change({state:'scheduled',message:'En file Scalency',payload:{...draft.payload,scalency_job_id:String(job.id)}}))throw new ScalencyError('La fiche vient de changer. Actualise le suivi.',409)
    await close({status:'queued',job_id:String(job.id),message:null})
    await saveRecords(db,'jobs',[job])
    return {found:true,job:String(job.id)}
  }
  const message='Scalency n’a jamais reçu cette annonce. Tu peux la relancer.'
  if(!await change({state:'draft',message}))throw new ScalencyError('La fiche vient de changer. Actualise le suivi.',409)
  await close({status:'failed',message})
  return {found:false}
}

export function variantKey(sku,size){
  return sku&&size?JSON.stringify([String(sku).trim().toUpperCase(),String(size).trim().toUpperCase()]):null
}

export async function reviewDuplicates(db,user,{account,ids}){
  remoteId(account)
  if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>!isId(id)))throw new ScalencyError('Sélection invalide.')
  const selected=checked(await db.from('listing_drafts').select('id,fields').eq('owner_id',user.id).eq('state','draft')
    .eq('fields->>account_id',account).in('id',ids))
  const skus=[...new Set(selected.map(r=>r.fields.sku).filter(Boolean))]
  if(!skus.length)return {}
  const [history,inventory]=await Promise.all([
    // Tout le compte, quel que soit l'utilisateur qui a envoyé la fiche : l'acheteur, lui, voit deux fois la même robe.
    db.from('listing_drafts').select('id,fields,state,payload,vinted_id').eq('fields->>account_id',account)
      .in('state',['preparing','scheduled','published','attention']).in('fields->>sku',skus),
    db.from('scalency_inventory').select('remote_id,size,payload').eq('account',account).eq('payload->>status','active')
      .eq('payload->>sold','false').is('payload->>replaced_by',null).in('payload->>sku',skus)
  ])
  const known=new Map()
  function add(key,notice){
    if(!key)return
    const entries=known.get(key)||[]
    if(!entries.some(e=>e.url===notice.url&&e.label===notice.label))entries.push(notice)
    known.set(key,entries)
  }
  const past=checked(history)
  // Une publication que Scalency a déclarée en échec, sans annonce Vinted, n'est pas un doublon : sa reprise en
  // brouillon doit pouvoir partir. Une annonce réellement en ligne reste signalée par le dressing ci-dessous.
  const receipts=past.filter(d=>d.state==='attention'&&d.payload?.scalency_job_id).map(d=>String(d.payload.scalency_job_id))
  const lost=new Set(receipts.length?checked(await db.from('scalency_records').select('remote_id,payload').eq('kind','jobs').eq('account',account).in('remote_id',receipts))
    .filter(r=>failedJob(r.payload)).map(r=>String(r.remote_id)):[])
  // Vendue ou retirée de Vinted : cette ancienne annonce n'est plus en ligne, la même robe peut repartir sur ce compte.
  const live=past.filter(d=>d.state==='published'&&/^\d+$/.test(d.vinted_id||'')).map(d=>String(d.vinted_id)),over=new Set()
  for(let i=0;i<live.length;i+=100)for(const r of checked(await db.from('scalency_inventory').select('remote_id,payload').eq('account',account).in('remote_id',live.slice(i,i+100))))
    if(r.payload?.sold===true||r.payload?.status==='deleted'||r.payload?.replaced_by)over.add(String(r.remote_id))
  for(const d of past){
    if(d.state==='attention'&&lost.has(String(d.payload?.scalency_job_id)))continue
    if(d.state==='published'&&over.has(String(d.vinted_id)))continue
    const link=d.vinted_id&&/^\d+$/.test(d.vinted_id)?'https://www.vinted.fr/items/'+d.vinted_id:
      d.payload?.scalency_job_id?'#publication?job='+encodeURIComponent(d.payload.scalency_job_id):'#publication?account='+encodeURIComponent(account)
    add(variantKey(d.fields.sku,d.fields.size_text),{label:d.state==='published'?'Déjà publiée depuis ce compte (même SKU et taille).':'Autre envoi enregistré pour ce SKU et cette taille.',url:link})
  }
  for(const item of checked(inventory))if(/^\d+$/.test(item.remote_id)){
    add(variantKey(item.payload.sku,item.size),{label:'Même SKU et taille dans le dressing de ce compte.',url:'https://www.vinted.fr/items/'+item.remote_id})
  }
  // Choisie à la main : la personne la remet exprès sur ce compte.
  const matches={},picked=known.size?await readPicked(db,selected.map(r=>r.id)):new Set()
  for(const row of selected){
    const key=variantKey(row.fields.sku,row.fields.size_text)
    if(!key)continue
    const notices=picked.has(row.id)?[]:[...(known.get(key)||[])]
    if(selected.some(r=>r.id!==row.id&&variantKey(r.fields.sku,r.fields.size_text)===key))notices.push({label:'Ce SKU et cette taille figurent deux fois dans ta sélection.'})
    if(notices.length)matches[row.id]=notices
  }
  return matches
}

export const priceWaitMessage='Relevé SHEIN demandé : nouvel essai dans 5 min.'
// Refus qui porte sur la fiche elle-même (taille, mesures, photo, texte refusé par Scalency) : à corriger avant tout nouvel envoi.
// Compte bloqué, accès refusé, cadence, relevé SHEIN attendu, créneau dépassé ou panne : la fiche n'a rien à corriger.
// Refus de Scalency qui parle du compte, de l'agent ou de la cadence : la fiche n'y est pour rien et reste prête.
export const accountRefusal=error=>/\b(?:compte|agent|session|connexion|abonnement|plafond|quota|en pause)\b/i.test(error?.message||'')
export const needsCorrection=error=>error instanceof ScalencyError&&error.status>=400&&error.status<500
  &&![401,403,408,423,429].includes(error.status)&&!error.priceCheck&&!error.keepReady
export async function runLotEntry({prepare,authorizeSend,publish,finish,attempt=1,waitable=true}){
  let payload
  try{
    payload=await prepare()
  }catch(error){
    if(error.priceCheck&&waitable&&attempt<6)return finish('pending',priceWaitMessage,300)
    if(error.retryAfterSeconds||((!error.status||error.status>=500)&&attempt<5))
      return finish('pending',error.retryAfterSeconds?'Scalency demande une pause.':'Vérification temporairement indisponible.',error.retryAfterSeconds||60)
    return finish('failed',error instanceof ScalencyError?error.message:'Impossible de vérifier la fiche après plusieurs essais.',60,null,needsCorrection(error))
  }
  if(!await authorizeSend())return
  let result
  try{
    result=await publish(payload)
  }catch(error){
    if(error.retryAfterSeconds)return finish('pending','Scalency demande une pause.',error.retryAfterSeconds)
    // 409 « compte_indisponible » (compte hors ligne ou non relié) : Scalency n'a rien mis en file. Ce n'est pas un envoi
    // incertain à vérifier à la main : la fiche reste prête et repartira. Les autres 409 (« déjà en file ») restent à vérifier.
    const offline=error.code==='compte_indisponible'
    if(error instanceof ScalencyError&&error.status>=400&&error.status<500&&(offline||![408,409].includes(error.status)))
      return finish('failed',error.message,60,null,!offline&&needsCorrection(error)&&!accountRefusal(error))
    return finish('uncertain',waitMessage)
  }
  if(!result?.job?.id)return finish('uncertain',waitMessage)
  // Persist the receipt separately from the network call. An ambiguous database error must never replay the POST.
  for(let tries=0;;tries++){
    try{await finish('queued',null,0,String(result.job.id));break}
    catch(error){
      if(tries>=2)throw error
      await new Promise(done=>setTimeout(done,400*(tries+1)))
    }
  }
  return result.job
}

export async function consumeLotTicket(db,{id,ticket,fromConfirmation=false},preparePublication,saveRecords){
  if(!isId(id)||!isId(ticket))throw new ScalencyError('Accès refusé.',403)
  const entry=checked(await db.from('scalency_lot_entries').update({status:'working'})
    .eq('id',id).eq('token',ticket).eq('status','dispatched').gt('lease_until',new Date().toISOString())
    .select('draft_id,reviewed_version,lot_id,attempts,scheduled_for,window_end').maybeSingle())
  if(!entry)return false
  // Heure dépassée de peu alors que le créneau choisi est encore ouvert (« Ce soir » : premier départ à la minute
  // suivante) : l'annonce part tout de suite au lieu de revenir en brouillon. Créneau fini : refus, comme avant.
  // Même chose à moins de 90 s de l'heure : elle passerait pendant la vérification de la fiche.
  const due=entry.scheduled_for&&Date.parse(entry.scheduled_for)<=Date.now()
  const soon=entry.scheduled_for&&Date.parse(entry.scheduled_for)<=Date.now()+90000
  const windowOpen=entry.window_end&&Date.parse(entry.window_end)>Date.now()
  const schedule=entry.scheduled_for&&!(soon&&windowOpen)&&(fromConfirmation||!due)?entry.scheduled_for:null
  // Un créneau dépassé se reprogramme : la fiche reste prête.
  const late=message=>Object.assign(new ScalencyError(message),{keepReady:true})
  function checkWindow(){
    if(entry.window_end&&Date.parse(entry.window_end)<=Date.now())
      throw late('Créneau terminé. Choisis un nouveau créneau pour ce brouillon.')
    if(schedule&&Date.parse(schedule)<=Date.now())
      throw late('L’heure prévue est passée. Choisis un nouvel horaire pour ce brouillon.')
  }
  // Fiche relue par ce ticket, connue dès que ses contrôles commencent.
  let fiche=null
  const finish=async(status,message,delay=60,job=null,fix=false)=>{
    const saved=checked(await db.rpc('scalency_finish_lot_entry',{p_id:id,p_token:ticket,p_status:status,p_message:message,p_delay:delay,p_job:job}))
    if(!saved){
      // The receipt may already be written by a first call whose answer was lost.
      if(status==='queued'&&job){
        const kept=checked(await db.from('scalency_lot_entries').select('status,job_id').eq('id',id).maybeSingle())
        if(kept?.status==='queued'&&String(kept.job_id)===String(job))return
      }
      throw new Error('lot_lease_expired')
    }
    // La base rend la fiche refusée au brouillon en la laissant « prête » : elle repartirait au prochain
    // « Poster tous les comptes ». Si le refus porte sur la fiche, elle passe « À compléter » avec son motif.
    // L'enregistrement de la fiche corrigée la revalide ; rien d'autre ne la remet dans cet état.
    if(status==='failed'&&fix&&fiche?.payload?.batch){
      try{
        checked(await db.from('listing_drafts').update({version:entry.reviewed_version+3,
          payload:{...fiche.payload,batch:{...fiche.payload.batch,status:'review',missing:[String(message).slice(0,1000)]}}})
          .eq('id',entry.draft_id).eq('state','draft').eq('version',entry.reviewed_version+2))
      }catch{/* Le retour en brouillon est déjà enregistré ; le motif reste affiché sur la fiche. */}
    }
  }
  const job=await runLotEntry({
    attempt:entry.attempts+1,finish,waitable:!entry.scheduled_for||Date.parse(entry.scheduled_for)-Date.now()>360000,
    prepare:async()=>{
      checkWindow()
      checked(await db.from('scalency_lot_entries').update({attempts:entry.attempts+1}).eq('id',id).eq('token',ticket))
      const lot=checked(await db.from('scalency_publication_lots').select('owner_id,account').eq('id',entry.lot_id).single())
      const owner=checked(await db.from('profiles').select('role').eq('id',lot.owner_id).maybeSingle())
      if(owner?.role!=='admin')throw new ScalencyError('Le propriétaire du lot ne peut plus publier.',403)
      const row=checked(await db.from('listing_drafts').select('id,version,state,fields,photos,payload,stock_item_id,catalog_product_id')
        .eq('id',entry.draft_id).eq('owner_id',lot.owner_id).maybeSingle())
      if(!row||row.state!=='preparing'||row.version!==entry.reviewed_version+1||row.fields.account_id!==lot.account||row.payload?.batch?.status!=='ready')
        throw new ScalencyError('La fiche a changé depuis la validation du lot.',409)
      fiche=row
      if(!row.photos?.length)throw new ScalencyError('Ajoute une photo avant de relancer cette annonce.')
      return (await preparePublication(db,row,{quick:true,schedule})).payload
    },
    authorizeSend:async()=>!!checked(await db.from('scalency_lot_entries').update({status:'sending',lease_until:new Date(Date.now()+150000).toISOString()})
      .eq('id',id).eq('token',ticket).eq('status','working').gt('lease_until',new Date().toISOString()).select('id').maybeSingle()),
    publish:body=>{checkWindow();return remote('items',{method:'POST',body})}
  })
  if(job){
    if(schedule)checked(await db.from('listing_drafts').update({scheduled_at:job.not_before||schedule})
      .eq('id',entry.draft_id).eq('state','scheduled').eq('payload->>scalency_job_id',String(job.id))
      .eq('version',entry.reviewed_version+2))
    await saveRecords(db,'jobs',[job])
  }
  return true
}

export function canTransmitEntry(entry,now=Date.now()){
  if(entry.job_id)return false
  if(entry.status==='pending')return entry.attempts===0||Date.parse(entry.next_attempt)<=now
  return ['working','dispatched'].includes(entry.status)&&Date.parse(entry.lease_until)<now
}

const priceWait=e=>e.status==='pending'&&e.attempts>0&&e.message===priceWaitMessage
export function nextTransferDelay(entries,now=Date.now()){
  // Finished entries (failed, uncertain, stopped) no longer need a wake-up.
  const open=entries.filter(e=>!e.job_id&&['pending','working','dispatched','sending'].includes(e.status))
  const waiting=open.filter(priceWait),remaining=open.filter(e=>!priceWait(e))
  const deadlines=remaining.map(e=>{
    if(e.status==='pending'&&e.attempts>0)return Date.parse(e.next_attempt)
    if(['working','dispatched','sending'].includes(e.status))return Date.parse(e.lease_until)
    return 0
  })
  const wait=Math.max(0,...deadlines)-now
  if(wait>0)return Math.ceil(wait/1000)
  if(remaining.some(e=>canTransmitEntry(e,now)))return 1
  return waiting.length?Math.max(1,Math.ceil((Math.min(...waiting.map(e=>Date.parse(e.next_attempt)))-now)/1000)):null
}

export async function transmitPublicationLot(db,user,id,prepare,saveRecords){
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw new ScalencyError('Lot inconnu.',404)
  const owned=checked(await db.from('scalency_publication_lots').select('id').eq('id',id).eq('owner_id',user.id).maybeSingle())
  if(!owned)throw new ScalencyError('Lot introuvable.',404)
  const read=async()=>checked(await db.from('scalency_lot_entries')
    .select('id,status,attempts,next_attempt,lease_until,token,job_id,scheduled_for,message').eq('lot_id',id).order('position'))
  const entries=await read()
  const summarize=(rows,more=false)=>{
    const retryAfterSeconds=nextTransferDelay(rows)
    return {total:rows.length,received:rows.filter(e=>e.job_id).length,more,...(retryAfterSeconds==null?{}:{retryAfterSeconds})}
  }
  for(const row of entries.filter(e=>e.status==='sending'&&!e.job_id&&Date.parse(e.lease_until)<Date.now())){
    checked(await db.rpc('scalency_finish_lot_entry',{p_id:row.id,p_token:row.token,p_status:'uncertain',p_message:waitMessage,p_delay:60,p_job:null}))
  }
  if(entries.some(e=>['working','dispatched','sending'].includes(e.status)&&Date.parse(e.lease_until)>=Date.now()))return summarize(entries)
  if(entries.some(e=>e.status==='pending'&&e.attempts>0&&!priceWait(e)&&Date.parse(e.next_attempt)>Date.now()))return summarize(entries)
  const entry=entries.find(e=>canTransmitEntry(e))
  if(!entry)return summarize(entries)
  const ticket=randomUUID(),now=Date.now()
  let claim=db.from('scalency_lot_entries').update({status:'dispatched',token:ticket,lease_until:new Date(now+150000).toISOString()})
    .eq('id',entry.id).eq('lot_id',id).eq('status',entry.status).eq('next_attempt',entry.next_attempt).is('job_id',null)
  claim=entry.scheduled_for?claim.eq('scheduled_for',entry.scheduled_for):claim.is('scheduled_for',null)
  if(entry.status!=='pending')claim=claim.eq('token',entry.token).lt('lease_until',new Date(now).toISOString())
  const claimed=checked(await claim.select('id').maybeSingle())
  if(claimed)await consumeLotTicket(db,{id:entry.id,ticket,fromConfirmation:true},prepare,saveRecords)
  const updated=await read()
  const result=updated.find(e=>e.id===entry.id)
  // A provider cooldown applies to the rest of this transfer as well.
  return summarize(updated,!!claimed&&result?.status!=='pending'&&updated.some(e=>canTransmitEntry(e)))
}

// Échec rendu au brouillon : relance directe sans horaire, sinon nouveau créneau depuis l'atelier.
export function lotEntryActions(entry,draft,reviewedVersion){
  const returned=entry.status==='failed'&&draft?.state==='draft'&&draft.version===reviewedVersion+2
  return {editable:draft?.state==='draft',retryable:returned&&!entry.scheduled_for,reschedulable:returned&&!!entry.scheduled_for}
}

export async function publicationLots(db,user,q,saveRecords){
  const page=Math.max(0,parseInt(q.page,10)||0),pageSize=5
  let read=db.from('scalency_publication_lots').select('id,account,created_at,entries:scalency_lot_entries(id,position,draft_id,reviewed_version,sku,title,size_text,cover_path,status,job_id,message,next_attempt,scheduled_for,window_end)',{count:'exact'}).eq('owner_id',user.id)
  if(q.account)read=read.eq('account',remoteId(q.account))
  if(q.lot)read=read.eq('id',remoteId(q.lot))
  const result=beyond(await read.order('created_at',{ascending:false}).order('id').range(page*pageSize,(page+1)*pageSize-1))
  const lots=checked(result),items=lots.flatMap(l=>l.entries)
  const jobAccounts=new Map(lots.flatMap(l=>l.entries.filter(e=>e.job_id).map(e=>[String(e.job_id),l.account])))
  const ids=[...jobAccounts.keys()]
  const cached=ids.length?checked(await db.from('scalency_records').select('remote_id,payload,seen_at').eq('kind','jobs').in('remote_id',ids)):[]
  const byJob=new Map(cached.filter(c=>String(c.payload.account_id)===jobAccounts.get(String(c.remote_id))).map(c=>[String(c.remote_id),c]))
  const stale=ids.filter(id=>{
    const hit=byJob.get(id)
    if(!hit)return true
    const old=Date.now()-Date.parse(hit.seen_at)>60000
    // A job done without its Vinted link is read again for a day: the link can arrive after the first answer.
    if(hit.payload.status==='done'&&!hit.payload.new_item_id)return old&&Date.now()-Date.parse(hit.payload.done_at||hit.payload.updated_at||hit.payload.created_at||0)<86400000
    return !['done','failed','cancelled','skipped'].includes(hit.payload.status)&&old
  }).sort((a,b)=>String(byJob.get(a)?.seen_at||'').localeCompare(String(byJob.get(b)?.seen_at||'')))
  // Bound remote reads on busy accounts. Least recently checked jobs are refreshed first.
  const batch=stale.slice(0,100)
  let jobs=[],syncDelayed=false,syncedAt=null
  if(batch.length){
    try{
      const page=await remote('jobs',{query:{ids:batch.join(','),limit:batch.length}})
      jobs=(page.data||[]).filter(j=>j.type==='publish'&&String(j.account_id)===jobAccounts.get(String(j.id))&&batch.includes(String(j.id)))
    }catch{
      // Keep the last known receipt when Scalency is unavailable, and say so: the statuses shown date from
      // the last successful reading (the oldest one among the publications that could not be read again).
      syncDelayed=true
      const seen=batch.map(id=>Date.parse(byJob.get(id)?.seen_at)).filter(Number.isFinite)
      if(seen.length)syncedAt=new Date(Math.min(...seen)).toISOString()
    }
  }
  const ended=job=>['done','failed','cancelled','skipped'].includes(job?.status)
  if(jobs.length){
    await saveRecords(db,'jobs',jobs)
    // A late answer never hides a result already known.
    for(const job of jobs)if(ended(job)||!ended(byJob.get(String(job.id))?.payload))byJob.set(String(job.id),{payload:job})
  }
  const covers=[...new Set(items.map(e=>e.cover_path).filter(p=>ownedAsset(p,user.id)))]
  const links=covers.length?await db.storage.from(ASSET_BUCKET).createSignedUrls(covers,900):{data:[]}
  const photos=new Map((links.data||[]).map(p=>[p.path,p.signedUrl]))
  const failedIds=items.filter(e=>e.status==='failed').map(e=>e.draft_id)
  const drafts=failedIds.length?checked(await db.from('listing_drafts').select('id,state,version').eq('owner_id',user.id).in('id',failedIds)):[]
  const byDraft=new Map(drafts.map(d=>[d.id,d]))
  const accounts=lots.length?checked(await db.from('scalency_records').select('remote_id,payload').eq('kind','accounts').in('remote_id',[...new Set(lots.map(l=>l.account))])):[]
  const logins=new Map(accounts.map(a=>[a.remote_id,a.payload.login]))
  // Publication acceptée puis déclarée en échec par Scalency : reprise possible en brouillon, une seule fois par reçu.
  const lostItems=items.filter(e=>e.status==='queued'&&failedJob(byJob.get(String(e.job_id))?.payload)),lost=lostItems.map(e=>String(e.job_id))
  // The copy is found by its receipt, or by its identifier once a send has rewritten its payload.
  const guessed=new Map(lostItems.map(e=>[resumeDraftId(e.draft_id,String(e.job_id)),String(e.job_id)]))
  const copies=lost.length?[
    ...checked(await db.from('listing_drafts').select('id,state').eq('owner_id',user.id).in('id',[...guessed.keys()])).map(c=>({...c,job:guessed.get(c.id)})),
    ...checked(await db.from('listing_drafts').select('id,state,job:payload->>resumed_job').eq('owner_id',user.id).in('payload->>resumed_job',lost))]:[]
  const byReceipt=new Map(copies.map(c=>[String(c.job),c]))
  return {lots:lots.map(l=>({...l,login:logins.get(l.account)||l.account,entries:l.entries.sort((a,b)=>a.position-b.position).map(e=>{
    const {cover_path,reviewed_version,...row}=e,d=byDraft.get(e.draft_id),copy=byReceipt.get(String(e.job_id))
    return {...row,photo:photos.get(cover_path)||null,job:byJob.get(String(e.job_id))?.payload,
      ...lotEntryActions(e,d,reviewed_version),...(e.status==='uncertain'&&!e.job_id?{checkable:true}:{}),
      ...(!lost.includes(String(e.job_id))?{}:copy?{resumed:{id:copy.id,draft:copy.state==='draft'}}:{resumable:true})}
  })})),total:result.count,pageSize,syncDelayed,...(syncDelayed?{syncedAt}:{})}
}

// Scalency a accepté l'annonce puis déclaré la publication en échec, sans annonce Vinted : la fiche d'origine garde
// son reçu et ne peut plus repartir. La reprise en fait une copie (champs et photos) à corriger dans l'atelier.
// Elle n'écrit qu'un brouillon sur Stock Vinted : rien n'est envoyé à Scalency.
export const failedJob=job=>['failed','cancelled','skipped'].includes(job?.status)&&!job.new_item_id
const lostReason={failed:'Échec chez Scalency',cancelled:'Annulée dans Scalency',skipped:'Ignorée par Scalency'}
export function resumeDraftId(draft,job,turn=0){
  const h=createHash('sha256').update(['reprise',draft,job,turn].join(':')).digest('hex')
  return [h.slice(0,8),h.slice(8,12),'4'+h.slice(13,16),'8'+h.slice(17,20),h.slice(20,32)].join('-')
}
export async function resumeFailedEntry(db,user,{id}){
  if(!isId(id))throw new ScalencyError('Annonce inconnue.')
  const refuse=()=>{throw new ScalencyError('Cette annonce n’est pas en échec chez Scalency. Actualise le suivi du lot.',409)}
  const item=checked(await db.from('scalency_lot_entries').select('draft_id,status,job_id,lot:scalency_publication_lots!inner(owner_id,account)')
    .eq('id',id).eq('lot.owner_id',user.id).maybeSingle())
  if(!item||item.status!=='queued'||!item.job_id)refuse()
  const receipt=String(item.job_id)
  const records=checked(await db.from('scalency_records').select('payload').eq('kind','jobs').eq('remote_id',receipt))
  const job=records.find(r=>String(r.payload?.account_id)===String(item.lot.account))?.payload
  if(!failedJob(job))refuse()
  const source=checked(await db.from('listing_drafts').select('id,state,fields,photos,payload,stock_item_id,catalog_product_id,vinted_id')
    .eq('id',item.draft_id).eq('owner_id',user.id).maybeSingle())
  if(!source||String(source.payload?.scalency_job_id)!==receipt||source.state==='published'||source.vinted_id
    ||source.fields?.account_id!==item.lot.account)refuse()
  const existing=checked(await db.from('listing_drafts').select('id,state').eq('owner_id',user.id).eq('payload->>resumed_job',receipt))[0]
  if(existing)return {id:existing.id,state:existing.state}
  // L'identifiant découle du reçu : deux clics ne créent qu'un brouillon. Un brouillon de reprise supprimé garde
  // son reçu de suppression, la reprise suivante prend donc l'identifiant suivant.
  let copy
  for(let turn=0;turn<20;turn++){
    copy=resumeDraftId(source.id,receipt,turn)
    if(!checked(await db.from('scalency_commands').select('request_id').eq('request_id','discard-draft-'+copy).maybeSingle()))break
  }
  const reason=lostReason[job.status]+' · '+String(job.reason||'annonce jamais mise en ligne').slice(0,900)
  // « À compléter » : la reprise attend une relecture de la fiche avant de pouvoir repartir dans un lot.
  const created=await db.from('listing_drafts').insert({id:copy,owner_id:user.id,fields:source.fields,photos:source.photos,
    stock_item_id:source.stock_item_id||null,catalog_product_id:source.catalog_product_id||null,message:reason,
    payload:{scalency_source:'stock-vinted',resumed_job:receipt,batch:{...source.payload.batch,status:'review',missing:[reason]}}})
  if(created.error){
    if(created.error.code!=='23505')throw created.error
    // Already created (second click, or a copy sent since): answer with its real state.
    const kept=checked(await db.from('listing_drafts').select('state').eq('id',copy).eq('owner_id',user.id).maybeSingle())
    return {id:copy,state:kept?.state||'draft'}
  }
  return {id:copy,state:'draft'}
}

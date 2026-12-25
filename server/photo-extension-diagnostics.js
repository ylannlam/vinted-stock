import {AppError,isId} from './dotb.js'

const table='scalency_settings'
const prefix='photo-extension-diagnostic:'
const retention=14*86400000
const maxStored=48
const allowed=words=>new Set(words.split(' '))
const steps=allowed('run tab editor price level prompt attachments button reservation send ack generation deposit finish')
const outcomes=allowed('start ok blocked timeout changed clicked error check closed')
const states=allowed('running submitted sent depositing generated check blocked error prepared')
const reasons=allowed('control_missing menu_missing choice_missing value_unchanged level_unknown editor_missing existing_draft prompt_changed prompt_missing files_changed upload_timeout button_missing button_disabled button_covered generation_active price_unavailable reservation_denied draft_changed no_ack user_message generation_started tab_open_failed source_closed other_sku other_thread route_pending operator_stopped generation_error voice_returned image_ready operator_confirmed chat_closed chat_stalled prompt_identity_pending result_files_pending result_verify_pending view_read view_upload commit_start deposit_confirmed completion_marker wrong_finish_marker series_visible view_saved result_read_error source_reloaded chat_reloaded browser_restart editor_timeout result_timeout first_resource_unavailable photo_unavailable auto_retry usage_limit')
const levels=allowed('extra high medium low other unknown')
const modes=allowed('extra high medium')
const terminalFailures=allowed('blocked timeout error check closed')
const invalid=()=>new AppError('Données du journal photo invalides.')
const checked=r=>{if(r.error)throw r.error;return r.data}
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max
const time=(n,now)=>Number.isSafeInteger(n)&&n>0&&n<=now+86400000

function eventDetails(value){
  const out={}
  if(!value||typeof value!=='object')return out
  for(const key of ['present','enabled','covered','busy','match','ordered','foreground','userSeen'])if(typeof value[key]==='boolean')out[key]=value[key]
  for(const key of ['expected','observed','replyCount','candidates','view','imageNodes','canvasNodes','frameNodes','viewButtons'])if(integer(value[key],0,200))out[key]=value[key]
  if(['slider','choice','none'].includes(value.control))out.control=value.control
  if(['empty','matching','same_sku','other_stock','custom','saved_custom'].includes(value.draftKind))out.draftKind=value.draftKind
  if(modes.has(value.requested))out.requested=value.requested
  if(levels.has(value.actual))out.actual=value.actual
  if(reasons.has(value.reason))out.reason=value.reason
  return out
}

export function sanitizeAttempt(input,now=Date.now()){
  if(!input||!isId(input.attemptId)||!isId(input.taskId)||typeof input.version!=='string'||!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(input.version)||
    !time(input.startedAt,now)||!time(input.updatedAt,now)||input.updatedAt<input.startedAt||!modes.has(input.mode)||!integer(input.expected,2,200)||
    !states.has(input.state)||!Array.isArray(input.events)||!input.events.length||input.events.length>80)throw invalid()
  let previous=0
  const events=input.events.map(e=>{
    if(!e||!integer(e.seq,previous+1,1000000)||!time(e.at,now)||!steps.has(e.step)||!outcomes.has(e.outcome))throw invalid()
    previous=e.seq
    const firstCheckAt=e.step==='generation' && e.outcome==='start' && time(e.firstCheckAt,now) && e.firstCheckAt>=input.startedAt && e.firstCheckAt<=e.at?e.firstCheckAt:undefined
    return {seq:e.seq,at:e.at,step:e.step,outcome:e.outcome,details:eventDetails(e.details),...(firstCheckAt?{firstCheckAt}:{})}
  })
  return {attemptId:input.attemptId.toLowerCase(),taskId:input.taskId.toLowerCase(),version:input.version,startedAt:input.startedAt,
    updatedAt:input.updatedAt,mode:input.mode,expected:input.expected,state:input.state,events}
}

function authorizeActor(auth){
  if(!isId(auth?.user?.id)||!['admin','stock'].includes(auth.role))throw new AppError('Accès au journal photo refusé.',403)
  return auth.user.id
}

function assertBinding(record,actor,attempt){
  if(record&&(record.actor!==actor||record.attempt.taskId!==attempt.taskId||record.attempt.startedAt!==attempt.startedAt||
    record.attempt.mode!==attempt.mode||record.attempt.expected!==attempt.expected||record.attempt.version!==attempt.version))
    throw new AppError('Cette tentative est déjà attribuée.',409)
}

function merge(existing,incoming){
  if(!existing)return incoming
  const events=new Map(existing.events.map(e=>[e.seq,e]))
  for(const event of incoming.events)if(!events.has(event.seq))events.set(event.seq,event)
  const ordered=[...events.values()].sort((a,b)=>a.seq-b.seq)
  const sorted=ordered.filter((e,i)=>{
    const next=ordered[i+1]
    return !(next?.firstCheckAt && next.firstCheckAt===(e.firstCheckAt||e.at) && next.step===e.step && next.outcome===e.outcome && next.details.reason===e.details.reason)
  })
  const retained=sorted.length<=80?sorted:[...sorted.slice(0,4),...sorted.slice(-76)]
  const oldSeq=existing.events.at(-1).seq,newSeq=incoming.events.at(-1).seq
  const newer=newSeq>oldSeq||newSeq===oldSeq&&incoming.updatedAt>existing.updatedAt
  const state=newer&&(existing.state==='running'||incoming.state!=='running')?incoming.state:existing.state
  return {...existing,updatedAt:Math.max(existing.updatedAt,incoming.updatedAt),state,events:retained}
}

function logChange(attempt,old,logger){
  const terminal=attempt.state!=='running'&&old?.state!==attempt.state
  const oldSeq=old?.events.at(-1)?.seq??0
  const decisive=attempt.events.findLast(e=>(terminalFailures.has(e.outcome)||e.outcome==='changed')&&e.details.reason)||
    attempt.events.findLast(e=>terminalFailures.has(e.outcome))
  const latest=attempt.events.at(-1)
  if(old&&!terminal&&latest.seq<=oldSeq)return
  const failed=['check','blocked','error'].includes(attempt.state)
  const event=decisive&&(failed||attempt.state==='running'&&decisive.seq>oldSeq)?decisive:latest
  const emit=e=>logger({attemptId:attempt.attemptId,taskId:attempt.taskId,sku:attempt.sku,version:attempt.version,
    state:attempt.state,seq:e.seq,at:e.at,firstCheckAt:e.firstCheckAt,step:e.step,outcome:e.outcome,details:e.details})
  // Several photos may be transferred between two journal syncs. Log their observed
  // times so that a later server receipt does not hide the start of the transfer.
  for(const e of attempt.events){
    if(e.seq>oldSeq && e.seq!==event.seq && (e.step==='deposit'||['completion_marker','series_visible'].includes(e.details.reason)))emit(e)
  }
  emit(event)
}

async function saveOne(db,actor,input,sku,initial,now,logger){
  const id=prefix+input.attemptId
  let row=initial
  for(let retry=0;retry<6;retry++){
    assertBinding(row,actor,input)
    const attempt={...merge(row?.attempt,input),sku}
    // JSONB reorders object keys. Compare the canonical forms before writing or emitting a log.
    if(row&&JSON.stringify({...sanitizeAttempt(row.attempt,now),sku:row.attempt.sku})===JSON.stringify({...sanitizeAttempt(attempt,now),sku}))return false
    const value={actor,revision:(row?.revision||0)+1,receivedAt:new Date(now).toISOString(),attempt}
    if(row){
      const updated=checked(await db.from(table).update({value}).eq('id',id).eq('value->>revision',String(row.revision)).select('id'))
      if(updated.length){logChange(attempt,row.attempt,logger);return true}
    }else{
      const inserted=await db.from(table).insert({id,value})
      if(!inserted.error){logChange(attempt,null,logger);return true}
      if(inserted.error.code!=='23505')throw inserted.error
    }
    row=checked(await db.from(table).select('value').eq('id',id).maybeSingle())?.value
  }
  throw new AppError('Le journal est en cours de synchronisation. Réessaie dans un instant.',503)
}

async function prune(db,actor,now){
  // Restrict cleanup to this namespace. Reads never mutate operational records.
  const scoped=()=>db.from(table).delete().like('id',prefix+'%')
  checked(await scoped().lt('value->>receivedAt',new Date(now-retention).toISOString()))
  const rows=checked(await db.from(table).select('id,received:value->>receivedAt').like('id',prefix+'%').eq('value->>actor',actor)
    .order('value->>receivedAt',{ascending:false}).order('id').range(maxStored,maxStored+80))
  if(rows.length)checked(await scoped().eq('value->>actor',actor).in('id',rows.map(r=>r.id)).lte('value->>receivedAt',rows[0].received))
}

const imageKey=(id,sku)=>'photo-generated:'+id+':'+sku
// « Refaire les photos » : noté sur la robe jusqu’à sa nouvelle génération. Le PC qui a fait l’ancienne série la tient
// encore pour « Images générées » : ce repère lui dit de l’oublier, et empêche son ancien journal de la re-marquer.
export const redoKey=id=>'photo-redo:'+id
export async function markRedo(db,ids,at=new Date().toISOString()){
  if(ids.length)checked(await db.from(table).upsert(ids.map(id=>({id:redoKey(id),value:{at}})),{onConflict:'id'}))
}
async function markGenerated(db,id,sku){
  checked(await db.from(table).upsert({id:imageKey(id,sku),value:{generated:true}},{onConflict:'id',ignoreDuplicates:true}))
  checked(await db.from(table).delete().eq('id',redoKey(id)))
}
export async function confirmGeneratedPhotos(db,auth,{id,sku}){
  authorizeActor(auth)
  if(!isId(id)||typeof sku!=='string')throw invalid()
  const task=checked(await db.from('shein_preparations').select('id,sku').eq('id',id).maybeSingle())
  if(!task||task.sku!==sku)throw new AppError('La fiche a changé. Actualise la file.',409)
  await markGenerated(db,id,sku)
  return {generated:true}
}
export async function addGenerationStatus(db,rows){
  if(!rows.length)return rows
  const keys=rows.map(row=>imageKey(row.id,row.sku))
  const [records,redos]=await Promise.all([db.from(table).select('id').in('id',keys).then(checked),
    db.from(table).select('id,value').in('id',rows.map(row=>redoKey(row.id))).then(checked)])
  const generated=new Set(records.map(row=>row.id)),redo=new Map(redos.map(r=>[r.id,r.value?.at]))
  return rows.map((row,i)=>{
    const done=generated.has(keys[i]),at=done?null:redo.get(redoKey(row.id))
    return {...row,images_generated:done,...(typeof at==='string'?{redo_at:at}:{})}
  })
}

const emitLog=entry=>console.info('photo-extension-diagnostic '+JSON.stringify(entry))
export async function savePhotoDiagnostics(db,auth,body,{now=Date.now(),logger=emitLog}={}){
  const actor=authorizeActor(auth)
  if(!Array.isArray(body?.attempts)||body.attempts.length>12||!body.attempts.length)throw invalid()
  const input=[],discarded=new Set(),seen=new Set()
  for(const raw of body.attempts){
    let attempt
    try{attempt=sanitizeAttempt(raw,now)}catch(error){
      if(!(error instanceof AppError))throw error
      if(isId(raw?.attemptId))discarded.add(raw.attemptId.toLowerCase())
      continue
    }
    if(attempt.updatedAt<now-retention){discarded.add(attempt.attemptId);continue}
    if(seen.has(attempt.attemptId))throw invalid()
    input.push(attempt);seen.add(attempt.attemptId)
  }
  if(!input.length)return {saved:0,discarded:[...discarded]}
  const ids=[...new Set(input.map(a=>a.taskId))]
  const [tasks,existing,redos]=await Promise.all([
    db.from('shein_preparations').select('id,sku').in('id',ids).then(checked),
    db.from(table).select('id,value').in('id',input.map(a=>prefix+a.attemptId)).then(checked),
    db.from(table).select('id,value').in('id',ids.map(redoKey)).then(checked),
  ])
  const redone=new Map(redos.map(r=>[r.id,Date.parse(r.value?.at)]))
  const byTask=new Map(tasks.map(t=>[t.id,t]))
  const byId=new Map(existing.map(r=>[r.id,r.value]))
  const changes=await Promise.all(input.map(async a=>{
    const record=byId.get(prefix+a.attemptId),task=byTask.get(a.taskId)
    if(!task&&!record){discarded.add(a.attemptId);return false}
    const value=task?task.sku:record.attempt.sku
    const sku=typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value)?value:null
    try{
      const changed=await saveOne(db,actor,a,sku,record,now,logger)
      // Une série faite avant « Refaire les photos » ne re-marque pas la robe : seule une nouvelle génération compte.
      const made=Math.max(0,...a.events.filter(e=>e.step==='generation' && e.outcome==='ok').map(e=>e.at))
      if(task && a.state==='generated' && made && (!record || record.attempt.sku===sku) && !(redone.get(redoKey(a.taskId))>=made)) await markGenerated(db,a.taskId,sku)
      return changed
    }catch(error){
      if(!(error instanceof AppError)||error.status!==409)throw error
      discarded.add(a.attemptId);return false
    }
  }))
  const saved=changes.filter(Boolean).length
  if(saved)await prune(db,actor,now)
  return {saved,discarded:[...discarded]}
}

export async function readPhotoDiagnostics(db,auth,query={},now=Date.now()){
  const actor=authorizeActor(auth)
  for(const key of ['taskId','attemptId'])if(query[key]!==undefined&&!isId(query[key]))throw invalid()
  let q=db.from(table).select('value').like('id',prefix+'%').gte('value->>receivedAt',new Date(now-retention).toISOString())
  if(auth.role!=='admin')q=q.eq('value->>actor',actor)
  if(query.taskId)q=q.eq('value->attempt->>taskId',query.taskId.toLowerCase())
  if(query.attemptId)q=q.eq('id',prefix+query.attemptId.toLowerCase())
  const rows=checked(await q.order('value->>receivedAt',{ascending:false}).order('id').limit(20))
  return {attempts:rows.map(r=>r.value.attempt)}
}

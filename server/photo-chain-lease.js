import {AppError,isId} from './dotb.js'

// Only one open Stock Vinted page drives the automatic generation: two computers must never send the same robe twice.
// The page holding the lease renews it every 30 s; a page closed for 90 s frees it for the next one.
const key='photo-chain-lease',ttl=90000
const read=async db=>{const {data,error}=await db.from('scalency_settings').select('value').eq('id',key).maybeSingle();if(error)throw error;return data?.value||null}
export async function claimChainLease(db,{holder,release}={},now=Date.now()){
  if(!isId(holder))throw new AppError('Poste de génération invalide.')
  const current=await read(db)
  if(release){
    if(current?.holder===holder){const {error}=await db.from('scalency_settings').delete().eq('id',key).eq('value->>holder',holder);if(error)throw error}
    return {mine:false}
  }
  // Generation stopped by hand: no page of any computer takes the lead until someone starts it again.
  const stopped=await stopOrder(db)
  if(stopped)return {mine:false,stopped}
  if(current&&current.holder!==holder&&now-Date.parse(current.at)<ttl)return {mine:false}
  // since: when this page took the lead (kept across its renewals) — the phone counts a stall from there.
  const at=new Date(now).toISOString(),since=current?.holder===holder&&current.since&&now-Date.parse(current.at)<ttl?current.since:at
  const {error}=await db.from('scalency_settings').upsert({id:key,value:{holder,at,since}},{onConflict:'id'})
  if(error)throw error
  // Two pages claiming in the same instant: the last write wins and the other one learns it here.
  return {mine:(await read(db))?.holder===holder}
}

// Restart from another device (a phone): the PC page driving the generation sees the request and reloads itself,
// exactly like a manual refresh. The status tells the phone whether a PC page is alive and when the last robe left.
const restartKey='photo-chain-restart'
// Stop and start share one row: the last request wins. A stop stays until the generation is started again.
async function stopOrder(db){
  const {data,error}=await db.from('scalency_settings').select('value').eq('id',restartKey).maybeSingle()
  if(error)throw error
  return data?.value?.stop_at||null
}
export async function requestChainStop(db,{ack,resume}={},now=Date.now()){
  if(resume){
    const {error}=await db.from('scalency_settings').delete().eq('id',restartKey).not('value->>stop_at','is',null)
    if(error)throw error
    return {stop_at:null}
  }
  if(ack!==undefined){
    if(typeof ack!=='string'||Number.isNaN(Date.parse(ack)))throw new AppError('Arrêt inconnu.')
    const {error}=await db.from('scalency_settings').update({value:{stop_at:ack,stop_ack:new Date(now).toISOString()}}).eq('id',restartKey).eq('value->>stop_at',ack)
    if(error)throw error
    return {ok:true}
  }
  const stop_at=new Date(now).toISOString()
  const {error}=await db.from('scalency_settings').upsert({id:restartKey,value:{stop_at}},{onConflict:'id'})
  if(error)throw error
  // Nobody drives any more: the phone sees it at once instead of after 90 s.
  const freed=await db.from('scalency_settings').delete().eq('id',key)
  if(freed.error)throw freed.error
  return {stop_at}
}
// ack: the reloaded PC page confirms it took the request (only that same request).
export async function requestChainRestart(db,{ack}={},now=Date.now()){
  if(ack!==undefined){
    if(typeof ack!=='string'||Number.isNaN(Date.parse(ack)))throw new AppError('Relance inconnue.')
    const {error}=await db.from('scalency_settings').update({value:{at:ack,ack_at:new Date(now).toISOString()}}).eq('id',restartKey).eq('value->>at',ack)
    if(error)throw error
    return {ok:true}
  }
  const at=new Date(now).toISOString()
  const {error}=await db.from('scalency_settings').upsert({id:restartKey,value:{at}},{onConflict:'id'})
  if(error)throw error
  return {restart_at:at}
}
// No page is generating: the Windows robot, always running, opens it. A request is handed to one PC only, once,
// and expires after 30 min so that a PC switched on later does not start on its own.
const openFor=30*60000
export async function claimChainOpen(db,now=Date.now()){
  const {data,error}=await db.from('scalency_settings').select('value').eq('id',restartKey).maybeSingle()
  if(error)throw error
  const value=data?.value
  if(!value?.at||value.opened_at||value.ack_at||now-Date.parse(value.at)>openFor)return false
  const lease=await read(db)
  if(lease?.at&&now-Date.parse(lease.at)<ttl)return false
  const taken=await db.from('scalency_settings').update({value:{...value,opened_at:new Date(now).toISOString()}})
    .eq('id',restartKey).eq('value->>at',value.at).is('value->>opened_at',null).select('id').maybeSingle()
  if(taken.error)throw taken.error
  return !!taken.data
}
// The PC pages only need the request date: one read every 20 s.
export async function chainRestartAt(db){
  const {data,error}=await db.from('scalency_settings').select('value').eq('id',restartKey).maybeSingle()
  if(error)throw error
  return {restart_at:data?.value?.at||null,stop_at:data?.value?.stop_at||null}
}
export async function chainStatus(db,now=Date.now()){
  const [lease,restart,last,pending,robots]=await Promise.all([
    read(db),
    db.from('scalency_settings').select('value').eq('id',restartKey).maybeSingle(),
    db.from('shein_preparations').select('submitted_at').not('submitted_at','is',null).order('submitted_at',{ascending:false}).limit(1).maybeSingle(),
    db.from('shein_preparations').select('id',{head:true,count:'exact'}).is('submitted_at',null),
    db.from('scalency_settings').select('value').like('id','collector-status:%'),
  ])
  for(const r of [restart,last,pending,robots])if(r.error)throw r.error
  const age=lease?.at?now-Date.parse(lease.at):null
  return {active:age!=null&&age<ttl,lease_at:lease?.at||null,active_since:lease?.since||null,restart_at:restart.data?.value?.at||null,restart_ack:restart.data?.value?.ack_at||null,opened_at:restart.data?.value?.opened_at||null,
    stop_at:restart.data?.value?.stop_at||null,stop_ack:restart.data?.value?.stop_ack||null,
    // The robot notes its contact every 5 minutes.
    pc_ready:(robots.data||[]).some(r=>r.value?.photos===true&&now-Date.parse(r.value.seen_at)<8*60000),
    
    last_deposit:last.data?.submitted_at||null,waiting:pending.count??null}
}

// Which computer is generating which robe. The extension and its chats belong to one browser: a robe sent from there must
// not leave a second time from another computer, even after its page was closed. A claim ends with the deposit
// (the robe is no longer to prepare), when it is given back, or after an hour.
const claimsKey='photo-claims',claimFor=3600000
export async function claimPhotos(db,{station,ids=[],release=[]}={},now=Date.now()){
  if(!isId(station))throw new AppError('Poste de génération invalide.')
  for(const list of [ids,release])if(!Array.isArray(list)||list.length>100||!list.every(isId))throw new AppError('Sélection de robes incorrecte.')
  // Two computers writing in the same instant: the revision tells the second one to read again.
  for(let turn=0;turn<5;turn++){
    const {data,error}=await db.from('scalency_settings').select('value').eq('id',claimsKey).maybeSingle()
    if(error)throw error
    const before=data?.value,robes={},taken=[]
    for(const [id,c] of Object.entries(before?.robes||{}))if(now-Date.parse(c.at)<claimFor)robes[id]=c
    for(const id of release)if(robes[id]?.station===station)delete robes[id]
    for(const id of ids){
      if(robes[id]&&robes[id].station!==station)taken.push(id)
      else robes[id]={station,at:new Date(now).toISOString()}
    }
    const value={rev:(before?.rev||0)+1,robes}
    const saved=before?await db.from('scalency_settings').update({value}).eq('id',claimsKey).eq('value->>rev',String(before.rev)).select('id').maybeSingle()
      :await db.from('scalency_settings').insert({id:claimsKey,value}).select('id').maybeSingle()
    if(saved.error&&saved.error.code!=='23505')throw saved.error
    if(saved.data)return {taken}
  }
  throw new AppError('Deux ordinateurs lancent des photos en même temps. Réessaie.',409)
}

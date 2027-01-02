import {remote,remoteId,ScalencyError} from './scalency-api.js'
import {readStarts,rememberStarts} from './account-start.js'
import {readKinds} from './account-kind.js'
import {creationSteps,vintedLogin} from '../src/lib/accountTracking.js'

import {readBoardRows} from './team-board.js'

const unavailable='État du compte indisponible. Actualise pour réessayer avant de préparer une annonce.'
const labels={banned:'Compte banni',temporary:'Bannissement temporaire',restricted:'Compte restreint',blocked:'Compte bloqué',
  review:'Fin du blocage · compte à vérifier',shadowban:'Shadowban signalé (onglet Comptes)',publication:'Publication suspendue',unlinked:'Compte non relié',unknown:'État indisponible',starter:'Compte neuf : articles réels seulement',articles:'Compte Articles : pas de robes du Catalogue'}
// One state per account, read the same way everywhere: the strongest block wins.
const strength={banned:9,temporary:8,blocked:7,review:6,restricted:5,shadowban:4,publication:3,unlinked:2,unknown:1}
const strongest=(...blocks)=>blocks.filter(Boolean).sort((a,b)=>(strength[b.kind]||0)-(strength[a.kind]||0))[0]||null
const normalize=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[_-]+/g,' ').trim()
const date=value=>{
  if(!value)return null
  const stamp=typeof value==='number'?value*(value<1e11?1000:1):Date.parse(value)
  return Number.isFinite(stamp)?stamp:null
}
function signal(value,fallbackUntil,now){
  if(!value)return null
  const fields=typeof value==='object'?value:{reason:value}
  if(fields.active===false||fields.enabled===false||fields.paused===false)return null
  const reason=[fields.reason,fields.reason_code,fields.code,fields.type,fields.kind,fields.status,fields.message,fields.label]
    .filter(v=>typeof v==='string').map(normalize).join(' ')
  if(/\b(?:cleared|resolved|expired|inactive|unbanned|unrestricted|lifted|disabled|unpaused|false|off|none)\b|\b(?:aucune?|sans|pas de) (?:restriction|blocage|bannissement)|\b(?:restriction|suspension|pause) (?:levee|terminee|expiree)/.test(reason))return null
  const standaloneEnd=typeof value==='number'||(typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value))?value:null
  const end=date(fields.until||fields.paused_until||fields.expires_at||fields.ends_at||standaloneEnd||fallbackUntil)
  if(end!==null&&end<=now)return null
  return {reason,until:end===null?null:new Date(end).toISOString()}
}
const ban=/\b(?:ban|banned|banni(?:e|s|es)?|bannissement)\b|\b(?:permanent(?:ly)? blocked|definitivement bloque)\b/
const restriction=/\b(?:restrict(?:ed|ion|ions)|restreint(?:e)?|suspend(?:ed|u|ue))\b/
const routine=/\b(?:manual|manuelle?|rest|repos|night|nuit|schedule|quota|rate limit|cooldown|rythme|horaire|limit reached|daily limit)\b/
const publication=/\b(?:publish|publication|publier|create listing|listing create|item create)\b/
function block(kind,until=null){return {kind,label:labels[kind],until}}
// La clé API du site ne reçoit pas toujours « banned ». Sur un compte bloqué par Vinted, Scalency arrête alors
// tout, lectures comprises, sans pause demandée : aucune pause ordinaire n'arrête ces quatre actions à la fois.
const everything=['publish_item','sync_items','send_message','edit_item']
const stopped=agent=>Array.isArray(agent.paused_actions)&&!agent.paused&&!agent.manual_control&&everything.every(action=>agent.paused_actions.includes(action))
// Preuve que Scalency utilise ce compte normalement : allumé, rien d'arrêté, un profil connecté.
const working=(row,found)=>!found&&row.banned!==true&&(row.banned===false||row.agent?.active===true&&!row.agent.paused&&
  Array.isArray(row.agent.paused_actions)&&!row.agent.paused_actions.length&&(row.agent.profiles||[]).some(p=>p?.online===true))
const readAccount=(row,now)=>{
  const found=accountBlock(row,now)
  return {block:found,works:working(row,found),...(row.banned===false?{cleared:true}:{})}
}
export function accountBlock(row,now=Date.now()){
  const agent=row.agent||{}
  const profileBan=row.agent?.state?.vinted_ban||row.state?.vinted_ban
  if(profileBan?.status==='banned')return block('banned')
  const signals=[signal(row.status,null,now),signal(agent.paused,agent.paused_until,now),signal(agent.publication_pause,null,now)].filter(Boolean)
  if(row.banned===true||row.is_banned===true||row.banned!==false&&stopped(agent))return block('banned')
  const banned=signals.find(s=>ban.test(s.reason)&&!(/\b(?:chat|listing|item|buyer)\b/.test(s.reason)&&!(/\b(?:compte|account)\b/.test(s.reason))))
  if(banned)return block('banned',banned.until)
  if(row.restricted===true||row.is_restricted===true)return block('restricted')
  const restricted=signals.find(s=>restriction.test(s.reason)&&!routine.test(s.reason)&&!(/\b(?:chat|messages?|messaging)\b/.test(s.reason)&&!publication.test(s.reason)))
  if(restricted)return block('restricted',restricted.until)
  const blocked=signals.find(s=>/\b(?:account (?:is )?blocked|compte bloque|vinted blocked|blocked account)\b/.test(s.reason))
  if(blocked)return block('blocked',blocked.until)
  if(!row.linked)return block('unlinked')
  if(!row.agent||!['paused','publication_pause','paused_actions'].some(key=>Object.hasOwn(agent,key)))return block('unknown')
  const pause=signal(agent.publication_pause,null,now)
  if(pause&&!routine.test(pause.reason))return block('publication',pause.until)
  for(const item of Array.isArray(agent.paused_actions)?agent.paused_actions:[]){
    const action=typeof item==='string'?item:item?.action||item?.name||item?.type
    const detail=signal(item,null,now)
    if(detail&&publication.test(normalize(action))&&!routine.test(detail.reason))return block('publication',detail.until)
  }
  return null
}

// Share one complete read across parallel photo transfers and requests on this instance.
export function createHealthReader(request=remote,clock=Date.now){
  let cached=null,expires=0,pending=null
  async function read(){
    const accounts=[],cursors=new Set()
    let cursor=null
    do{
      const page=await request('accounts',{query:{limit:100,cursor}})
      if(!Array.isArray(page?.data))throw Error('Invalid account list')
      for(const item of page.data){
        if(item?.id==null||typeof item.linked!=='boolean')throw Error('Invalid account')
        accounts.push({id:String(item.id),login:item.login||String(item.id),linked:item.linked,...readAccount(item,clock())})
      }
      cursor=page.has_more?page.next_cursor:null
      if(page.has_more&&(!cursor||cursors.has(cursor)))throw Error('Incomplete account list')
      if(cursor)cursors.add(cursor)
    }while(cursor)
    return {checkedAt:new Date(clock()).toISOString(),accounts}
  }
  // The Scalency list takes seconds. Fresh for a minute; afterwards, up to maxStale, the last list is
  // answered at once while a new one is read in the background. A check before publishing asks maxStale:0.
  const refresh=()=>{
    if(!pending)pending=read().then(value=>{cached=value;expires=clock()+60000;return value})
      .catch(()=>{throw new ScalencyError(unavailable,503)}).finally(()=>{pending=null})
    return pending
  }
  return async function({maxStale=5*60000}={}){
    const now=clock()
    if(cached&&now<expires)return cached
    if(cached&&now<expires+maxStale){refresh().catch(()=>{});return cached}
    return refresh()
  }
}
const readPublicAccounts=createHealthReader()

// The state of an account gathers every source:
// - Scalency (pauses, restrictions) and what the robot saw on the Vinted profile (profile-ban / profile-restriction);
// - the Comptes tab: Banni déf., Banni temp. (with its déban date), Suspendu, creation blocked, shadowban.
// A block with an end date is never lifted alone: once the date passes, the account waits for a human check.
export function nativeBlock(native,now=Date.now()){
  if(!native||native.deleted_at)return null
  if(native.statut==='banni_def')return block('banned')
  if(native.statut==='banni_temp'){
    const end=date(native.deban_at)
    if(end!==null&&end<=now)return {...block('review',new Date(end).toISOString()),detail:'Le bannissement temporaire est terminé : vérifie le compte puis passe-le en Actif dans l’onglet Comptes.'}
    return block('temporary',end===null?null:new Date(end).toISOString())
  }
  if(native.statut==='suspendu'||native.creation_stage==='blocked')return block('blocked')
  if(native.is_shadowbanned)return block('shadowban')
  return null
}
const latest=(...rows)=>rows.filter(r=>r&&r.status!=='cleared'&&date(r.checked_at)!==null).map(r=>r.checked_at).sort((a,b)=>date(b)-date(a))[0]||null
export function observedBlock(ban,restriction,now=Date.now()){
  const found=observedOnly(ban,restriction,now)
  return found&&{...found,observedLatest:latest(ban,restriction)}
}
function observedOnly(ban,restriction,now){
  if(ban?.status==='banned')return {...block('banned'),observedAt:ban.checked_at,observed:true}
  if(restriction?.status!=='restricted')return null
  const end=date(restriction.until)
  if(end!==null&&end<=now)return {...block('review',restriction.until),observedAt:restriction.checked_at,observed:true,
    detail:'La restriction annoncée est terminée : vérifie le compte dans Vinted, puis confirme qu’il fonctionne.'}
  return {...block('restricted',restriction.until||null),observedAt:restriction.checked_at,observed:true}
}
const username=value=>vintedLogin(value).toLowerCase()
// « Retirer de partout » : un compte banni retiré à la main (scalency_settings « account-retired:<compte> »).
export const retiredPrefix='account-retired:'
// Un compte noté banni à la main n'est remis en service qu'après ce délai.
const manualDelay=3600000
// The accounts as last copied from Scalency, for a display that does not wait for it (the live list can take 5 to 10 s).
// Marked partial: the page asks for the live one at the same time, and no check before preparing or publishing reads this.
export async function readStoredHealth(db){
  const report=await readAccountHealth(db,async()=>{
    const [rows,stamp]=await Promise.all([
      db.from('scalency_records').select('remote_id,payload').eq('kind','accounts').eq('payload->>linked','true').order('remote_id'),
      db.from('scalency_sync').select('updated_at').eq('kind','accounts').maybeSingle(),
    ])
    if(rows.error||stamp.error||!stamp.data)throw new ScalencyError(unavailable,503)
    return {checkedAt:stamp.data.updated_at,accounts:rows.data.map(r=>({id:String(r.remote_id),login:r.payload.login||String(r.remote_id),linked:true,...readAccount(r.payload,Date.now())}))}
  },{record:false})
  return {...report,partial:true}
}
export async function readAccountHealth(db,read=readPublicAccounts,{record=true}={}){
  const getRecords=prefix=>db.from('scalency_settings').select('id,value').like('id',prefix+':%')
  const registered=readBoardRows(()=>db.from('vinted_accounts').select('id,pseudo,statut,creation_stage,creation_next_at,deban_at,blocked_at,is_shadowbanned,deleted_at',{count:'exact'})
    .is('deleted_at',null).order('id'))
  const [report,bans,restrictions,starts,natives,kinds,retired]=await Promise.all([read(),getRecords('profile-ban'),getRecords('profile-restriction'),getRecords('account-start'),registered,getRecords('account-kind'),
    db.from('scalency_settings').select('id,value').like('id',retiredPrefix+'%')])
  if(bans.error||restrictions.error||starts.error||kinds.error||retired.error)throw new ScalencyError(unavailable,503)
  const observations=new Map([...bans.data,...restrictions.data].map(row=>[row.id,row.value]))
  const byId=new Map(natives.map(row=>[row.id,row])),byName=new Map()
  for(const row of natives){
    const name=username(row.pseudo)
    // Two fiches with the same pseudo: the strongest status of the two counts.
    if(name)byName.set(name,byName.has(name)?[...byName.get(name),row]:[row])
  }
  const now=Date.now(),toSync=[],toRemember=[],toBan=[],toRestore=[]
  const gone=new Map((retired.data||[]).filter(r=>r.id.startsWith(retiredPrefix)).map(r=>[r.id.slice(retiredPrefix.length),r.value]))
  const starting=readStarts(starts.data,report.accounts,natives),articles=readKinds(kinds.data)
  const profileIds=new Set(report.accounts.map(a=>a.id)),logins=new Map()
  for(const a of report.accounts)logins.set(username(a.login),(logins.get(username(a.login))||0)+1)
  const result={...report,accounts:report.accounts.map(({works,cleared,...account})=>{
    const byLogin=(byName.get(username(account.login))||[]).filter(f=>!profileIds.has(f.id)||f.id===account.id)
    const fiches=byId.has(account.id)?[byId.get(account.id)]:byLogin
    const certain=byId.has(account.id)||logins.get(username(account.login))===1
    let ban=observations.get('profile-ban:'+account.id)
    // Un bannissement annoncé par Scalency est retenu avec sa date, puis recopié dans l'onglet Comptes.
    const live=account.block?.kind==='banned'&&!account.block.until
    if(live&&ban?.status!=='banned'&&!(date(ban?.checked_at)>=date(report.checkedAt))){
      const found={status:'banned',checked_at:report.checkedAt,source:'scalency'}
      toBan.push({id:'profile-ban:'+account.id,value:found,stored:ban})
      ban=found
    }
    // Written in the Comptes tab only when one fiche is certain: by its id, or a pseudo shared by no other fiche.
    if(ban?.status==='banned'&&fiches.length===1&&certain)toSync.push({account:account.id,fiche:fiches[0],ban})
    // A dated restriction announced by Scalency is remembered: when Scalency stops showing it, the account waits for a check.
    if(['restricted','blocked'].includes(account.block?.kind)&&account.block.until)toRemember.push({account:account.id,until:account.block.until,
      stored:observations.get('profile-restriction:'+account.id),seenAt:report.checkedAt})
    const chosen=strongest(account.block,observedBlock(observations.get('profile-ban:'+account.id),observations.get('profile-restriction:'+account.id),now),...fiches.map(f=>nativeBlock(f,now)))
    const start=starting.starters.get(account.id)
    // « Pas encore prêt » : sa fiche est à une étape connue de la préparation (jour 1, jour 2, fin de l'isolement).
    // Sans fiche, ou avec une étape vide ou inconnue, rien n'est dit : la page Publication le laisse affiché.
    const preparing=fiches.length>0&&fiches.every(f=>creationSteps.includes(f.creation_stage))
    const extra={...(fiches.length?{}:{without_fiche:true}),...(start?{start}:{}),...(articles.has(account.id)?{kind:'articles'}:{}),...(preparing?{preparing:true}:{})}
    // Scalency se sert du compte alors que le site le dit banni : il est remis tout seul dans l'état d'avant (consigne du 31/12/2026).
    // Un ban constaté autrement que par Scalency n'est mis en doute que si Scalency répond clairement « pas banni ».
    if(works&&chosen?.kind==='banned'&&(ban?.status!=='banned'||ban.source==='scalency'||cleared)){
      const banned=fiches.filter(f=>f.statut==='banni_def'),read=date(report.checkedAt)
      // Il faut une réponse de Scalency plus récente que le bannissement ; noté à la main, une heure de plus : Scalency peut le voir après toi.
      const newer=(ban?.status!=='banned'||read>date(ban.checked_at))&&banned.every(f=>!date(f.blocked_at)||read>date(f.blocked_at)+(ban?.status==='banned'?0:manualDelay))
      if(newer&&banned.length<=1&&(certain||!banned.length)&&!gone.has(account.id))toRestore.push({account:account.id,ban,fiche:banned[0],
        after:strongest(observedBlock(null,observations.get('profile-restriction:'+account.id),now),...fiches.map(f=>f===banned[0]?f.is_shadowbanned?block('shadowban'):null:nativeBlock(f,now)))
          ||(start?block('starter'):articles.has(account.id)?block('articles'):null)})
      return {...account,...extra,block:{...block('review'),label:'Noté banni, mais actif chez Scalency',observed:true,
        observedLatest:latest(ban,observations.get('profile-restriction:'+account.id)),
        detail:'Scalency utilise ce compte normalement. Vérifie-le dans Vinted, puis confirme qu’il fonctionne : il repassera en Actif.'}}
    }
    // Un compte neuf se bloque comme un autre pour tout le catalogue : seule la page « Articles réels » passe outre.
    return {...account,...extra,block:live&&ban?.status==='banned'?{...chosen,observedAt:ban.checked_at}:chosen||(start?block('starter'):articles.has(account.id)?block('articles'):null)}
  })}
  // La fiche ne change que si le bannissement est bien enregistré : sinon le prochain passage recommence.
  const kept=!record||!toBan.length||await rememberBans(db,toBan).then(()=>true,()=>false)
  const back=new Set(toRestore.map(r=>r.account)),banned=toSync.filter(r=>!back.has(r.account))
  if(record&&kept&&banned.length)await syncObservedBans(db,banned).catch(()=>{})
  if(record)for(const row of toRestore){
    // Échec ou bannissement plus récent : le compte reste signalé, le prochain passage recommence.
    if(await restoreAccount(db,row).catch(()=>false)){const seen=result.accounts.find(a=>a.id===row.account);seen.block=row.after}
  }
  if(record&&toRemember.length)await rememberRestrictions(db,toRemember).catch(()=>{})
  if(record&&(starting.seed||starting.created.length))await rememberStarts(db,starting,report.accounts).catch(()=>{})
  // Un compte retiré de partout n'est plus dans « accounts » : aucun écran ne le liste ni ne lui donne de robe.
  // Il reste à part dans « retired », pour l'afficher sur ses anciennes annonces et pouvoir le remettre.
  if(!result.accounts.some(a=>gone.has(a.id)))return result
  return {...result,accounts:result.accounts.filter(a=>!gone.has(a.id)),
    retired:result.accounts.filter(a=>gone.has(a.id)).map(a=>({...a,retired_at:gone.get(a.id)?.at||null}))}
}
// L'état d'une fiche avant ce bannissement-là : celui gardé quand le site l'a notée bannie, sinon Actif et Prêt.
const outStates=['banni_def','banni_temp','suspendu']
function stateBefore(fiche,ban,synced){
  const before=ban?.status==='banned'&&synced?.checked_at===ban.checked_at&&synced.fiche===fiche.id&&synced.before||{}
  const statut=before.statut&&!outStates.includes(before.statut)?before.statut:'actif'
  if(fiche.creation_stage!=='blocked')return {statut}
  return before.creation_stage&&before.creation_stage!=='blocked'?{statut,creation_stage:before.creation_stage,creation_next_at:before.creation_next_at||null}
    :{statut,creation_stage:'ready',creation_next_at:null}
}
const syncedBan=async(db,account)=>check(await db.from('scalency_settings').select('id,value').in('id',['profile-ban-synced:'+account]))[0]?.value
const backInService=async(db,account,fiche,ban)=>check(await db.from('vinted_accounts').update(stateBefore(fiche,ban,await syncedBan(db,account)))
  .eq('id',fiche.id).eq('statut','banni_def').is('deleted_at',null).select('id'))
// La fiche d'abord : si la suite échoue, le bannissement reste noté et le prochain passage recommence.
// Écritures conditionnelles : un bannissement enregistré entre-temps n'est jamais effacé.
async function restoreAccount(db,{account,ban,fiche}){
  if(fiche&&!(await backInService(db,account,fiche,ban)).length)return false
  if(ban?.status==='banned'){
    const saved=check(await db.from('scalency_settings').update({value:{status:'cleared',checked_at:new Date().toISOString(),source:'scalency'}})
      .eq('id','profile-ban:'+account).eq('value->>checked_at',ban.checked_at).select('id'))
    if(!saved.length)return false
  }
  return true
}
// A ban seen by the robot is written once in the Comptes tab (Banni déf.). If someone then puts the account
// back to Actif by hand, that choice stays until the robot sees a newer ban.
export async function rememberRestrictions(db,rows){
  for(const {account,until,stored,seenAt} of rows){
    if(stored?.status==='restricted'&&stored.until===until)continue
    // A Scalency answer read before the last observation or check never overrides it.
    if(stored&&date(stored.checked_at)!==null&&date(stored.checked_at)>=date(seenAt))continue
    // Conditional write: a check or an observation stored meanwhile is never overwritten.
    const id='profile-restriction:'+account,value={status:'restricted',until,checked_at:seenAt,source:'scalency'}
    if(stored){check(await db.from('scalency_settings').update({value}).eq('id',id).eq('value->>checked_at',stored.checked_at))}
    else{const created=await db.from('scalency_settings').insert({id,value});if(created.error&&created.error.code!=='23505')throw created.error}
  }
}
export async function rememberBans(db,rows){
  for(const {id,value,stored} of rows){
    if(stored){check(await db.from('scalency_settings').update({value}).eq('id',id).eq('value->>checked_at',stored.checked_at));continue}
    const created=await db.from('scalency_settings').insert({id,value})
    if(created.error&&created.error.code!=='23505')throw created.error
  }
}
export async function syncObservedBans(db,rows){
  const keys=rows.map(r=>'profile-ban-synced:'+r.account)
  const done=new Map(check(await db.from('scalency_settings').select('id,value').in('id',keys)).map(r=>[r.id,r.value?.checked_at]))
  for(const {account,fiche,ban} of rows){
    const key='profile-ban-synced:'+account
    if(done.get(key)===ban.checked_at)continue
    const changed=!outStates.includes(fiche.statut)
    if(changed)
      check(await db.from('vinted_accounts').update({statut:'banni_def',creation_stage:'blocked',creation_next_at:null}).eq('id',fiche.id).eq('statut',fiche.statut).is('deleted_at',null))
    check(await db.from('scalency_settings').upsert({id:key,value:{checked_at:ban.checked_at,fiche:fiche.id,...(changed?{before:{statut:fiche.statut||null,creation_stage:fiche.creation_stage||null,creation_next_at:fiche.creation_next_at||null}}:{})}},{onConflict:'id'}))
  }
}
// After a check in Vinted: the account works again. Only what the robot observed is cleared, and only
// observations not newer than the one shown (seen): a restriction recorded meanwhile stays.
// A status of the Comptes tab is changed in the Comptes tab.
export async function confirmAccountWorks(db,value,seen=null){
  const id=remoteId(value)
  if(!id)throw new ScalencyError('Compte invalide.',400)
  const limit=date(seen),at=new Date().toISOString()
  const rows=check(await db.from('scalency_settings').select('id,value').in('id',['profile-ban:'+id,'profile-restriction:'+id]))
  for(const row of rows){
    if(row.value?.status==='cleared')continue
    const observed=date(row.value?.checked_at)
    if(limit===null||observed===null||observed>limit)throw new ScalencyError('Un nouveau blocage a été constaté depuis : actualise et vérifie de nouveau le compte.',409)
  }
  for(const row of rows){
    if(row.value?.status==='cleared')continue
    const saved=check(await db.from('scalency_settings').update({value:{status:'cleared',checked_at:at,source:'manual'}})
      .eq('id',row.id).eq('value->>checked_at',row.value.checked_at).select('id'))
    if(!saved.length)throw new ScalencyError('Un nouveau blocage a été constaté depuis : actualise et vérifie de nouveau le compte.',409)
  }
  return {account:id,cleared_at:at}
}
// « Le compte fonctionne » : l'observation est levée et la fiche « Banni déf. » de l'onglet Comptes repasse en Actif.
// Refusé tant que Scalency voit encore le compte banni.
export async function putAccountBack(db,value,seen=null,read=()=>readPublicAccounts({maxStale:0})){
  const id=remoteId(value),report=await readAccountHealth(db,read,{record:false}),account=report.accounts.find(a=>a.id===id)
  if(account?.block?.kind==='banned'&&!account.block.observed)throw new ScalencyError('Scalency voit toujours ce compte banni par Vinted. Il reste bloqué.',409)
  const fiches=check(await db.from('vinted_accounts').select('id,pseudo,statut,creation_stage').is('deleted_at',null).eq('statut','banni_def'))
    .filter(f=>f.id===id||account&&username(f.pseudo)===username(account.login))
  if(fiches.length>1)throw new ScalencyError('Deux fiches portent ce nom dans l’onglet Comptes : remets la bonne en Actif là-bas.',409)
  const ban=check(await db.from('scalency_settings').select('id,value').in('id',['profile-ban:'+id]))[0]?.value,done=await confirmAccountWorks(db,id,seen)
  for(const fiche of fiches)await backInService(db,id,fiche,ban)
  return {...done,restored:fiches.length}
}
const check=result=>{if(result.error)throw result.error;return result.data}

// real : réservé aux articles réels. Sans lui, un compte neuf refuse tout ce qui vient du catalogue.
export function requireWorkspaceAccount(db,value,{real=false,articles=false}={}){
  return requireListingAccount(value,options=>readAccountHealth(db,()=>readPublicAccounts(options)),{real,articles})
}
export async function requireListingAccount(value,read,{real=false,articles=false}={}){
  if(!value)throw new ScalencyError('Choisis le compte de publication.',409)
  const id=remoteId(value)
  // Before preparing or publishing, never an answer older than the fresh minute.
  const report=await read({maxStale:0})
  const account=report.accounts.find(a=>a.id===id)
  // keepReady: an account incident is not a fault of the listing, which stays ready for the next lot.
  if(!account)throw Object.assign(new ScalencyError('Compte introuvable dans Scalency. Préparation suspendue.',409),{keepReady:true})
  if(account.block?.kind==='starter'&&!real)throw Object.assign(new ScalencyError(account.login+' est un compte neuf : il ne reçoit que tes articles réels. Passe-le en normal dans Comptes › Articles réels pour lui donner des robes.',423),{keepReady:true})
  // Un compte Articles ne reçoit que les articles repris des concurrents : jamais une robe.
  if(account.block?.kind==='articles'&&!articles)throw Object.assign(new ScalencyError(account.login+' est un compte Articles : il ne reçoit pas de robes du Catalogue. Ses annonces viennent de l’onglet Concurrents.',423),{keepReady:true})
  if(account.block&&!['starter','articles'].includes(account.block.kind)){
    if(account.block.kind==='unknown')throw new ScalencyError(unavailable,503)
    throw new ScalencyError(account.login+' · '+account.block.label+'. Préparation et mise en file bloquées.',423)
  }
  return {checkedAt:report.checkedAt,...(account.start?{start:account.start}:{}),...(account.kind?{kind:account.kind}:{})}
}

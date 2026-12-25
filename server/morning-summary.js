// Résumé du matin sur le téléphone : une notification par jour avec ce qu'il y a à faire, les mêmes lignes que
// l'accueil. Tout est rangé dans scalency_settings (lisible par le serveur seulement) : la clé du serveur, créée ici
// au premier abonnement, et un abonnement par appareil. Rien n'est envoyé tant qu'aucun téléphone n'est abonné.
import {createHash} from 'node:crypto'
import {AppError} from './dotb.js'
import {newVapidKeys,sendPush,validSubscription} from './web-push.js'
import {todayLines} from '../src/lib/today.js'
import {parisDay} from '../src/lib/publications.js'

const keysId='push-keys-v1',devicePrefix='push-device:',sentId='morning-summary-v1',most=10
const subject='https://vinted-stock.vercel.app'
const check=r=>{if(r.error)throw r.error;return r.data}
const deviceId=endpoint=>devicePrefix+createHash('sha256').update(String(endpoint)).digest('hex').slice(0,40)

// Vercel appelle cette adresse une fois par jour. Avec un secret (CRON_SECRET) il est exigé ; sans lui, l'appel est
// reconnu à sa signature. Un appel imité ne peut qu'avancer le résumé du jour : il ne part qu'une fois, aux abonnés.
export function cronAllowed(req,env=process.env,now=Date.now()){
  const secret=env.CRON_SECRET
  if(secret)return req.headers?.authorization==='Bearer '+secret
  // Sans secret : la signature de Vercel, et seulement autour de l'heure prévue (5 h à 9 h, temps universel) ; le
  // reste de la journée, l'adresse refuse sans rien lire dans la base.
  const hour=new Date(now).getUTCHours()
  return req.headers?.['user-agent']==='vercel-cron/1.0'&&hour>=5&&hour<9
}

export async function pushKeys(db,create=false){
  const read=async()=>check(await db.from('scalency_settings').select('value').eq('id',keysId).maybeSingle())?.value
  const known=await read()
  if(known?.publicKey&&known?.privateKey)return known
  if(!create)return null
  // Changer de clé couperait tous les abonnements : la première enregistrée reste, un second appel la relit.
  const made=await db.from('scalency_settings').insert({id:keysId,value:newVapidKeys()})
  const kept=await read()
  if(!kept?.publicKey)throw made.error||new Error('Clé de notification illisible.')
  return kept
}
export async function readDevices(db){
  return check(await db.from('scalency_settings').select('id,value').like('id',devicePrefix+'%')).filter(row=>validSubscription(row.value)&&row.value.user)
}
export async function saveDevice(db,user,role,subscription,now=new Date().toISOString()){
  if(!validSubscription(subscription))throw new AppError('Ce téléphone n’a pas donné d’abonnement valable. Réessaie.')
  const id=deviceId(subscription.endpoint)
  const mine=(await readDevices(db)).filter(row=>row.value.user===user.id&&row.id!==id)
  if(mine.length>=most)throw new AppError('Trop d’appareils abonnés. Désactive le résumé sur un ancien appareil.')
  check(await db.from('scalency_settings').upsert({id,value:{endpoint:String(subscription.endpoint),keys:{p256dh:String(subscription.keys.p256dh),auth:String(subscription.keys.auth)},user:user.id,role,at:now}}))
  return {on:true,devices:mine.length+1}
}
export async function removeDevice(db,user,endpoint){
  const id=deviceId(endpoint)
  const row=check(await db.from('scalency_settings').select('id,value').eq('id',id).maybeSingle())
  // Seul l'abonnement de cet utilisateur : l'adresse d'un autre appareil ne suffit pas à le désabonner.
  if(row?.value?.user===user.id)check(await db.from('scalency_settings').delete().eq('id',id))
  return {on:false}
}

const say=line=>line.n+' '+line.title
export function morningText({now,later},at=Date.now()){
  const date=new Date(at).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',weekday:'long',day:'numeric',month:'long'})
  if(!now.length)return {title:'Rien d’urgent ce matin',body:(later.length?'En attente : '+later.slice(0,3).map(say).join(' · '):'Rien à envoyer, rien en attente.')+'\n'+date}
  const shown=now.slice(0,5),rest=now.length-shown.length
  return {title:now.length>1?now.length+' choses à faire ce matin':'1 chose à faire ce matin',body:shown.map(say).join('\n')+(rest?'\net '+rest+' autre'+(rest>1?'s':''):'')}
}
// Les mêmes lectures que l'accueil. Si rien n'est lisible (base éteinte), aucun texte : mieux vaut pas de message
// qu'un « rien à faire » faux.
export async function composeMorning(db,user,role,{now=Date.now(),day,home,health}={}){
  const admin=role==='admin'
  day||=async(...args)=>(await import('./day-board.js')).readDay(...args)
  home||=async(...args)=>(await import('./scalency-workspace.js')).readHome(...args)
  // État des comptes tel que la base le connaît (compte banni, à vérifier, places libres) : lu sans rien écrire.
  health||=async base=>(await import('./scalency-account-health.js')).readStoredHealth(base)
  const [today,board,report]=await Promise.all([day(db,user,role).catch(()=>null),home(db,role).catch(()=>null),admin?health(db).catch(()=>null):null])
  if(!today&&!board)return null
  return morningText(todayLines({day:today,groups:board?.groups||{},health:report?{report}:null,admin,at:now}),now)
}

// force : essai demandé par l'utilisateur (ne compte pas comme le résumé du jour) ; only : ses appareils seulement.
export async function sendMorning(db,{now=Date.now(),force=false,only=null,send=sendPush,compose=composeMorning}={}){
  const devices=(await readDevices(db)).filter(row=>!only||row.value.user===only)
  if(!devices.length)return {sent:0,failed:0,devices:0}
  const day=parisDay(new Date(now)),stamp=new Date(now).toISOString()
  if(!force){
    const last=check(await db.from('scalency_settings').select('value').eq('id',sentId).maybeSingle())?.value
    if(last?.day===day)return {sent:0,failed:0,devices:devices.length,already:true}
    // Posé avant l'envoi : un second appel le même jour ne renvoie rien.
    check(await db.from('scalency_settings').upsert({id:sentId,value:{day,at:stamp}}))
  }
  const keys=await pushKeys(db)
  if(!keys)return {sent:0,failed:devices.length,devices:devices.length}
  // Un seul texte par personne, même avec plusieurs téléphones ; puis tous les envois partent ensemble.
  const texts=new Map()
  for(const device of devices){
    const who=device.value.user+' '+device.value.role
    if(!texts.has(who))texts.set(who,await compose(db,{id:device.value.user},device.value.role,{now}).catch(()=>null))
  }
  const preview=[...texts.values()].find(Boolean)||null
  const results=await Promise.all(devices.map(async device=>{
    const text=texts.get(device.value.user+' '+device.value.role)
    if(!text)return false
    try{
      const result=await send(device.value,{title:text.title,body:text.body,url:'/#accueil',tag:'matin'},keys,{subject,now})
      // L'appareil n'est plus abonné (application retirée, autorisation enlevée) : son inscription ne sert plus.
      if(!result.ok&&result.gone)await db.from('scalency_settings').delete().eq('id',device.id)
      return !!result.ok
    }catch{return false}
  }))
  const sent=results.filter(Boolean).length,failed=results.length-sent
  if(!force)await db.from('scalency_settings').upsert({id:sentId,value:{day,at:stamp,sent,failed}})
  console.log('morning-summary',JSON.stringify({day,sent,failed,devices:devices.length,force}))
  return {sent,failed,devices:devices.length,...(only&&preview?{preview}:{})}
}

export async function pushHandler(req,res,{db,user,role},{compose=composeMorning}={}){
  res.setHeader('Cache-Control','private, no-store')
  const action=req.method==='GET'?req.query?.view:req.body?.action
  if(req.method==='GET'&&action==='push'){
    const [keys,devices]=await Promise.all([pushKeys(db,true),readDevices(db)])
    return res.json({publicKey:keys.publicKey,devices:devices.filter(row=>row.value.user===user.id).length})
  }
  if(req.method!=='POST')throw new AppError('Action inconnue.')
  const body=req.body||{}
  if(action==='push-on'){await pushKeys(db,true);return res.json(await saveDevice(db,user,role,body.subscription))}
  if(action==='push-off')return res.json(await removeDevice(db,user,body.endpoint))
  if(action==='push-test'){
    // Sans appareil abonné, l'essai rend quand même le texte : on voit ce que dirait le résumé.
    const result=await sendMorning(db,{force:true,only:user.id,compose})
    return res.json(result.preview?result:{...result,preview:await compose(db,user,role).catch(()=>null)})
  }
  throw new AppError('Action inconnue.')
}

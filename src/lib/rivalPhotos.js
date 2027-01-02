// Bouton « Poster » des Concurrents : lance la création des photos dans ChatGPT par l'extension photo, et la suit.
// L'extension n'a pas changé : le site choisit les fichiers joints, le texte, et l'endroit où les photos sont déposées.
import {authenticatedFetch} from './api'
import {act,query} from './scalency'
import {photoFile} from './photoRobot'
import {registerExtensionPhotos,requestPhotoExtension,watchPhotoExtension} from './chatPhotoExtension'
import {authorizePhotoDeposit,forgetPhotoDeposit} from './generatedPhotoDeposit'
import {readRivalJobs,saveRivalJob,rivalEngine,rivalFilesIssue,rivalPhotoCount,rivalRequest,rivalExtension,shotsOf} from './rivalPost'
import {clearMuseHalt,museHalt,museWaiting,runMuse} from './rivalMuse'
import {goExpected,goSure} from './rivalGo'

const setting=(name,fallback)=>{try{const v=JSON.parse(localStorage.getItem(name));return v??fallback}catch{return fallback}}
async function base64(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer())
  let text=''
  for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000))
  return btoa(text)
}
// Les photos passent par le serveur : Vinted et Temu ne les donnent pas à une autre page.
async function readPhoto(url){
  const response=await authenticatedFetch('/api/catalog?'+new URLSearchParams({view:'rival-image',url}),{signal:AbortSignal.timeout(40000)})
  if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'Une photo est inaccessible. Réessaie.')
  const {blob,ext}=await photoFile(await response.blob())
  if(blob.size>20*1024*1024)throw Error('Une photo dépasse 20 Mo.')
  return {ext,base64:await base64(blob)}
}

let version=null,states={},timer=null,polling=false,wired=false
const listeners=new Set(),nextRecovery=new Map()
const usable=()=>!!version&&version.localeCompare(rivalExtension,'en',{numeric:true})>=0
const snapshot=()=>({extension:version,usable:usable(),jobs:readRivalJobs(),states})
const tell=()=>{const now=snapshot();listeners.forEach(notify=>notify(now))}
// Les créations ChatGPT encore suivies : tant que l'autorisation de dépôt n'est pas rendue. Celles de Muse ont leur propre file.
const open=()=>Object.entries(readRivalJobs()).filter(([,job])=>!job.closed&&job.by!=='muse').map(([id])=>id)
const forget=id=>{const {[id]:gone,...rest}=states;states=rest;nextRecovery.delete(id)}
// Photos déposées et confirmées : l'autorisation de dépôt est rendue.
function close(id){
  const job=readRivalJobs()[id]
  if(!job||job.closed)return
  forgetPhotoDeposit(job.token)
  saveRivalJob(id,{...job,deposited:job.deposited||Date.now(),closed:true})
}
async function poll(){
  if(polling)return
  polling=true
  try{
    const ids=open()
    if(!ids.length||!usable()){stop();return}
    const next=await requestPhotoExtension({action:'status',ids:ids.slice(0,100)})
    states={...states,...next}
    for(const id of ids){
      const remote=next?.[id],job=readRivalJobs()[id]
      if(!job)continue
      // L'extension confirme le dépôt ; ou bien le site l'a reçu depuis deux minutes : elle ne le renverra plus.
      if(remote?.deposited||job.deposited&&Date.now()-job.deposited>120000){close(id);continue}
      if(job.deposited||!remote)continue
      // Navigateur redémarré ou onglet du chat fermé : le dépôt reprend seul si le chat est encore ouvert.
      if(remote.needsDepositRecovery&&Date.now()>=(nextRecovery.get(id)||0)){nextRecovery.set(id,Infinity);void recoverRivalPhotos(id,true)}
    }
  }catch{/* extension muette : nouvel essai au prochain tour */}finally{polling=false;tell()}
}
// Un onglet resté en arrière-plan est endormi par le navigateur (Edge : « onglets en veille »), et les photos n'arrivent
// plus : c'est cette page qui lit les photos jointes et reçoit le dépôt (panne du 02/01/2027). Le navigateur n'endort pas une
// page qui tient un verrou : elle en tient un, à elle seule, tant qu'une création est suivie.
let awake=null
function keepAwake(){
  const locks=globalThis.navigator?.locks
  if(awake||!locks)return
  const held=new Promise(resolve=>{awake=resolve})
  Promise.resolve().then(()=>locks.request('stock-vinted-photos-'+crypto.randomUUID(),()=>held)).catch(()=>{})
}
function letSleep(){if(awake){awake();awake=null}}
function start(){if(!timer&&typeof window!=='undefined'){timer=setInterval(poll,4000);keepAwake();void poll()}}
function stop(){if(timer){clearInterval(timer);timer=null}letSleep()}
// Les photos viennent d'arriver sur l'annonce (generatedPhotoDeposit) : la liste se recharge.
function deposited(event){
  const id=event.detail?.id,job=id&&readRivalJobs()[id]
  if(job&&!job.deposited)saveRivalJob(id,{...job,deposited:Date.now()})
  tell()
  // Annonce répartie : elle part sur son compte sans attendre qu'on rouvre la page Concurrents.
  if(job?.planned)void goSure(id,act,gone)
}
const gone=id=>window.dispatchEvent(new CustomEvent('stock-vinted:rival-sent',{detail:{id}}))
function wire(){
  if(wired||typeof window==='undefined')return
  wired=true
  window.addEventListener('stock-vinted:rival-deposited',deposited)
  watchPhotoExtension(found=>{version=found;if(open().length)start();tell()})
}
// La file de Muse : les photos déposées suivent le même chemin que celles de ChatGPT (liste relue, annonce répartie envoyée).
const muse=()=>runMuse({changed:tell,done:(id,count)=>{
  window.dispatchEvent(new CustomEvent('stock-vinted:rival-deposited',{detail:{id,count,expected:readRivalJobs()[id]?.shots||rivalPhotoCount}}))
  close(id);tell()
}})
// À l'ouverture du site : les créations en cours reprennent leur suivi, et les départs restés sans réponse sont redemandés,
// quelle que soit la page affichée.
export function resumeRivalPhotos(){wire();void goExpected(act,gone);if(open().length&&usable())start();if(museWaiting())muse()}
export function watchRivalPhotos(notify){
  wire();listeners.add(notify);notify(snapshot())
  if(open().length&&usable())start()
  return ()=>{listeners.delete(notify)}
}

// Lance la création des photos d'une annonce préparée (de 1 à 3, comme l'annonce vendue). Une création précédente de la même annonce est d'abord oubliée par
// l'extension (elle refuse si son message est en train de partir : rien n'est alors changé).
// ChatGPT ou Muse, selon le choix gardé dans ce navigateur. series : annonce suivante d'une même répartition.
export async function startRivalPhotos(article,{series=false}={}){
  wire()
  const id=article.id,source=article.fields?.drop?.source,issue=rivalFilesIssue(source)
  if(issue)throw Error(issue)
  if(rivalEngine()==='muse')return startMuse(article,series)
  if(!version)throw Error('L’extension photo pour ChatGPT n’est pas détectée dans ce navigateur. Ouvre Stock Vinted dans le navigateur où elle est installée.')
  if(!usable())throw Error('L’extension photo est trop ancienne ('+version+'). Mets-la à jour depuis la page Préparation.')
  await requestPhotoExtension({action:'reset',id})
  const old=readRivalJobs()[id]
  if(old){forgetPhotoDeposit(old.token);saveRivalJob(id,null)}
  forget(id)
  const token=crypto.randomUUID(),reference=crypto.randomUUID()
  const {files,sku,count,request}=rivalRequest({id,title:article.fields.title,source,mode:setting('photo-level','medium'),tabLimit:setting('photo-chat-tab-limit',4),token,reference})
  authorizePhotoDeposit(token,{kind:'rival',id,sku,reference,minimum:count})
  // planned : annonce répartie, qui part seule à l'arrivée de ses photos.
  saveRivalJob(id,{token,reference,sku,shots:count,at:Date.now(),...(article.fields?.drop?.plan?{planned:true}:{})})
  // Juste avant l'envoi : l'annonce doit toujours attendre dans la réserve.
  const confirm=async()=>{
    const now=await query('real-article',{id})
    if(now.state!=='draft')throw Error('Cette annonce est déjà partie : ses photos ne changent plus.')
    return true
  }
  const read=async index=>{
    if(!Number.isInteger(index)||index<0||index>=files.length)throw Error('Photo inconnue.')
    return readPhoto(files[index])
  }
  const reader=registerExtensionPhotos(token,id,read,confirm)
  try{
    const result=await requestPhotoExtension(request)
    if(result?.state==='running')reader.started();else reader.release()
    states={...states,[id]:result};start();tell()
    return result
  }catch(error){
    reader.release();forgetPhotoDeposit(token);saveRivalJob(id,null);forget(id);tell()
    throw error
  }
}
async function startMuse(article,series){
  const id=article.id,old=readRivalJobs()[id],source=JSON.stringify(article.fields.drop.source)
  if(!series)clearMuseHalt()
  else if(museHalt())throw Error(museHalt())
  // Création ChatGPT en cours sur la même annonce : l'extension l'oublie d'abord (elle refuse si son message part).
  if(old&&old.by!=='muse'){
    if(usable())await requestPhotoExtension({action:'reset',id})
    forgetPhotoDeposit(old.token)
  }
  forget(id)
  // Reprise après un échec : les photos déjà reçues, et déjà payées, sont gardées.
  const photos=old?.by==='muse'&&old.failed&&old.source===source?old.photos:null
  saveRivalJob(id,{by:'muse',token:'muse',reference:crypto.randomUUID(),at:Date.now(),source,shots:shotsOf(article.fields.drop.source),...(photos?{photos}:{}),...(article.fields.drop.plan?{planned:true}:{})})
  tell();muse()
  return {state:'running'}
}
// Annonce supprimée ou création annulée : l'extension l'oublie aussi.
export async function cancelRivalPhotos(id){
  wire()
  const job=readRivalJobs()[id]
  // Même si l'extension refuse (message en train de partir), le dépôt n'est plus autorisé : rien n'arrivera sur l'annonce.
  try{if(usable()&&job?.by!=='muse')await requestPhotoExtension({action:'reset',id})}
  finally{
    if(job)forgetPhotoDeposit(job.token)
    saveRivalJob(id,null);forget(id);tell()
  }
}
// Le chat existe encore dans ChatGPT : l'extension y retourne chercher les photos.
export async function recoverRivalPhotos(id,automatic=false){
  const job=readRivalJobs()[id]
  try{
    if(!job)throw Error('Cette création a été lancée depuis un autre navigateur. Reprends-la là-bas, ou refais les photos.')
    const next=await requestPhotoExtension({action:'recover-deposit',openExistingOnly:automatic,id,sku:job.sku,token:job.token,reference:job.reference,minimum:job.shots||rivalPhotoCount})
    states={...states,[id]:next};start();tell()
    return next
  }catch(error){
    if(!automatic)throw error
  }finally{nextRecovery.set(id,Date.now()+30000)}
}

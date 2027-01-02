// Photos des annonces des Concurrents créées par Muse. La file est gardée dans le navigateur (rival-jobs) : page rechargée ou
// fermée, elle reprend à l'ouverture suivante, sans refaire (ni repayer) les photos déjà reçues. Un seul onglet y travaille.
import {authenticatedFetch,uploadListingPhoto} from './api'
import {act} from './scalency'
import {siteDown} from './siteDown.js'
import {patient} from './musePhotos.js'
import {readRivalJobs,rivalPhotoCount,saveRivalJob} from './rivalPost'

const lock='stock-vinted-rival-muse',parallel=3
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const waiting=()=>Object.entries(readRivalJobs()).filter(([,job])=>job.by==='muse'&&!job.failed&&!job.deposited&&!job.closed)
export const museWaiting=()=>waiting().length>0

// Crédit épuisé, plafond du jour, clé absente : toute la file s'arrête, et la répartition en cours avec elle.
let halt=''
export const museHalt=()=>halt
export const clearMuseHalt=()=>{halt=''}

async function ask(body,options){
  const once=()=>patient(async()=>{
    const response=await authenticatedFetch('/api/catalog',{method:'POST',body:JSON.stringify({action:'rival-muse',...body}),signal:AbortSignal.timeout(170000)})
    const result=await response.json().catch(()=>({}))
    if(!response.ok)throw Object.assign(new Error(result.error||'Muse est indisponible. Réessaie.'),{status:response.status,down:siteDown(response,result)})
    return result
  },options)
  for(let turn=0;;turn++){
    try{return await once()}
    catch(error){
      // Trop de demandes à la fois : la même attend une minute. Réponse perdue : une seconde demande, une seule.
      const busy=error.status===429&&/Attends une minute/.test(error.message)
      if(error.down||options.stopped()||turn>=(busy?3:1)||!(busy||error.transient||[502,504].includes(error.status)))throw Object.assign(error,{muse:true})
      if(busy)await options.wait(60000)
    }
  }
}
const blobOf=({base64,mime})=>new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:mime})

async function make(id,reference,{changed,done,wait}){
  // Annulée, supprimée ou relancée entre-temps : cette création-ci s'arrête sans rien écrire.
  const live=()=>{const job=readRivalJobs()[id];return job?.by==='muse'&&job.reference===reference&&!job.failed?job:null}
  const save=change=>{const job=live();if(job){saveRivalJob(id,{...job,...change});changed()}}
  const options={wait,stopped:()=>!live()}
  const shot=async view=>{
    if(live()?.photos?.[view])return
    const image=blobOf(await ask({id,view,...(view>1?{scene:live()?.photos?.[1]}:{})},options))
    // Image payée : son envoi est retenté avant d'abandonner.
    for(let turn=0;live();turn++){
      try{const {path}=await uploadListingPhoto(image);save({photos:{...live()?.photos,[view]:path}});return}
      catch(error){if(turn>=3)throw error;await wait(3000*(turn+1))}
    }
  }
  try{
    await shot(1)
    if(!live())return
    const rest=await Promise.allSettled(Array.from({length:(live().shots||rivalPhotoCount)-1},(_,i)=>shot(i+2))),failed=rest.find(r=>r.status==='rejected')
    if(failed)throw failed.reason
    if(!live())return
    const paths=Object.keys(live().photos).sort().map(view=>({path:live().photos[view]}))
    const result=await patient(()=>act('drop-photos',{id,photos:paths}).catch(error=>{throw Object.assign(error,{down:error.down||error.transient})}),options)
    if(!result?.deposited)throw Error('Stock Vinted n’a pas confirmé le dépôt.')
    save({deposited:Date.now()})
    done(id,result.count)
  }catch(error){
    const text=error?.message||'La création des photos s’est arrêtée.'
    if(error?.status===404)saveRivalJob(id,null)
    else save({failed:text})
    if(error?.muse&&[402,429,503].includes(error.status)){
      halt=text
      for(const [other,job] of waiting())saveRivalJob(other,{...job,failed:text})
    }
    changed()
  }
}

// La file : trois annonces à la fois, dans l'onglet qui tient le verrou. Un second onglet attend son tour et prend la suite.
let active=0,held=false,asked=false,release=null
const busy=new Set()
function feed(hooks){
  while(held&&active<parallel){
    const found=waiting().find(([id,job])=>!busy.has(id+job.reference))
    if(!found)break
    const [id,{reference}]=found
    active++;busy.add(id+reference)
    make(id,reference,hooks).catch(()=>{}).finally(()=>{active--;busy.delete(id+reference);feed(hooks)})
  }
  if(held&&!active){held=false;release()}
}
export function runMuse({changed=()=>{},done=()=>{},wait=pause}={}){
  const hooks={changed,done,wait}
  if(held)return feed(hooks)
  if(asked||!museWaiting())return
  asked=true
  const work=()=>new Promise(resolve=>{asked=false;held=true;release=resolve;feed(hooks)})
  const locks=globalThis.navigator?.locks
  Promise.resolve(locks?locks.request(lock,work):work()).catch(()=>{asked=false}).then(()=>{if(!held&&!asked&&locks&&museWaiting())runMuse(hooks)})
}

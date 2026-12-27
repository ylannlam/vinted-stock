// Génération des photos par Muse, pilotée par la page : pour chaque robe, deux images demandées au serveur
// (face et dos), puis déposées sur l'annonce par le même chemin que l'extension ChatGPT.
import {MUSE_VIEWS} from './musePrompt.js'

export const MUSE_PARALLEL=3,MUSE_PHOTOS=MUSE_VIEWS.length
// Crédit épuisé, plafond du jour atteint, clé absente : inutile d'essayer les robes suivantes.
const stops=[402,429,503]
// Coupure ou réponse perdue : une seconde demande, une seule.
const again=error=>!!error?.transient||[502,504].includes(error?.status)

async function oneImage(api,request){
  try{return await api.generate(request)}
  catch(error){
    if(!again(error))throw error
    return api.generate(request)
  }
}
export async function museRobe(row,api){
  const detail=await api.getTask(row.id)
  if(detail.draft||detail.submitted_at||row.submitted_at)return {state:'skipped',text:'Déjà traitée.'}
  if(detail.sku!==row.sku||detail.size!==row.size_label)return {state:'skipped',text:'Le SKU ou la taille a changé. Actualise la file.'}
  if(detail.rule_reason)return {state:'skipped',text:detail.rule_warning||'Cette attribution a changé.'}
  if(!row.account||!detail.product?.id)return {state:'skipped',text:'Fiche incomplète : compte ou produit manquant.'}
  // Vérifié avant toute dépense. Sans photo de dos (cas fréquent sur SHEIN), le dos est déduit de la face, comme avec ChatGPT.
  const views=await api.getViews(row.id)
  if(!views?.front)return {state:'skipped',text:'Aucune photo SHEIN pour cette robe.'}
  const expected={sku:row.sku,size:row.size_label,account:row.account,productId:detail.product.id}
  const made=await Promise.allSettled(MUSE_VIEWS.map(view=>oneImage(api,{id:row.id,view,expected})))
  const paid=made.filter(result=>result.status==='fulfilled').length,failed=made.find(result=>result.status==='rejected')
  if(failed)throw Object.assign(failed.reason instanceof Error?failed.reason:Error('Génération interrompue.'),{paid})
  try{await api.deposit({...expected,id:row.id},made.map(result=>result.value))}
  catch(error){throw Object.assign(error instanceof Error?error:Error('Dépôt interrompu.'),{paid,status:undefined})}
  return {state:'done',text:MUSE_PHOTOS+' photos déposées',paid,guessed:!views.back}
}

// État du lancement, gardé hors de l'écran : il survit à un changement de compte, d'onglet du site ou à un rechargement de la liste.
const empty={busy:false,chain:false,stopping:false,order:[],robes:{},halted:'',images:0,runs:0}
let state=empty,controller=null,chainStop=false
// Robes déjà tentées pendant cette visite : la génération sur tous les comptes ne les reprend pas, pour qu'une robe
// refusée ne se paie pas en boucle. Un clic sur « Tous les comptes » les remet en jeu.
const tried=new Set()
const listeners=new Set()
function set(change){
  state={...state,...change}
  for(const listener of listeners)listener()
}
export const museStore={get:()=>state,subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener)}}
export function museStop(){
  if(!(state.busy||state.chain)||state.stopping)return
  chainStop=true
  controller?.abort()
  set({stopping:true})
}
// rows : les robes à faire. skipped : celles écartées avant le départ (déjà en cours ailleurs), affichées avec leur raison.
// keep : le lot s'ajoute au précédent à l'écran (suite d'une génération sur tous les comptes).
export async function museRun(rows,api,{skipped=[],parallel=MUSE_PARALLEL,keep=false}={}){
  if(state.busy)return state
  const mine=controller=new AbortController()
  const label=row=>({sku:row.sku,size:row.size_label})
  const fresh=[...rows,...skipped.map(s=>s.row)].map(row=>row.id)
  set({busy:true,stopping:state.chain&&state.stopping,halted:'',images:keep?state.images:0,order:[...(keep?state.order.filter(id=>!fresh.includes(id)):[]),...fresh],
    robes:{...(keep?state.robes:{}),...Object.fromEntries(rows.map(row=>[row.id,{...label(row),state:'waiting',text:''}])),
      ...Object.fromEntries(skipped.map(s=>[s.row.id,{...label(s.row),state:'skipped',text:s.text}]))}})
  const update=(row,value)=>set({robes:{...state.robes,[row.id]:{...label(row),...value}},images:state.images+(value.paid||0)})
  const queue=[...rows]
  let halted=''
  await Promise.all(Array.from({length:Math.max(1,Math.min(parallel,queue.length))},async()=>{
    for(;;){
      // Arrêt demandé ou génération bloquée : les robes en cours se terminent, les suivantes ne partent pas.
      if(halted||mine.signal.aborted)return
      const row=queue.shift()
      if(!row)return
      update(row,{state:'running',text:'Création de la face et du dos…'})
      try{update(row,await museRobe(row,api))}
      catch(error){
        if(stops.includes(error?.status)){
          halted=halted||error.message
          update(row,{state:'waiting',text:'',paid:error.paid})
        }else update(row,{state:'error',text:error?.message||'Génération interrompue.',paid:error?.paid})
      }
    }
  }))
  const robes=Object.fromEntries(Object.entries(state.robes).map(([id,robe])=>[id,robe.state==='waiting'?{...robe,state:'left',text:''}:robe]))
  set({busy:false,stopping:state.chain&&state.stopping,halted,robes,runs:state.runs+1})
  return state
}
// Un lot complet : les robes déjà parties vers ChatGPT ou lancées sur un autre ordinateur sont laissées là-bas
// (api.claim rend leurs identifiants), et celles qui n'ont pas abouti sont rendues à la fin (api.release).
export async function museLot(rows,api,options={}){
  if(state.busy)return state
  for(const row of rows)tried.add(row.id)
  // Ce contrôle n'empêche jamais un lancement.
  const taken=api.claim?await Promise.resolve().then(()=>api.claim(rows.map(row=>row.id))).then(list=>list||[]).catch(()=>[]):[]
  const batch=rows.filter(row=>!taken.includes(row.id))
  const skipped=rows.filter(row=>taken.includes(row.id)).map(row=>({row,text:'Déjà en cours avec ChatGPT ou sur un autre ordinateur.'}))
  const result=await museRun(batch,api,{...options,skipped})
  // Pas lancées (arrêt, plafond) : elles repartiront à la prochaine génération.
  for(const row of batch)if(result.robes[row.id]?.state==='left')tried.delete(row.id)
  const release=batch.filter(row=>result.robes[row.id]?.state!=='done').map(row=>row.id)
  if(release.length&&api.release)void Promise.resolve().then(()=>api.release(release)).catch(()=>{})
  return result
}
// Toutes les robes à préparer, compte après compte : load(accept) rend le lot suivant, tant qu'il en reste.
// again : clic de l'utilisateur, les robes déjà tentées repartent. Rend {error} si la lecture des robes a échoué.
export async function museChain(load,api,{again=false,keep=false}={}){
  if(state.busy||state.chain)return {}
  if(again)tried.clear()
  chainStop=false
  set({chain:true,stopping:false})
  let error=''
  try{
    for(;;){
      const rows=(await load(row=>!tried.has(row.id))).filter(row=>!tried.has(row.id)).slice(0,100)
      if(!rows.length||chainStop)break
      await museLot(rows,api,{keep})
      if(state.halted||chainStop)break
      keep=true
    }
  }catch(failure){error=failure?.message||'Lecture des robes interrompue.'}
  set({chain:false,stopping:false})
  return {error}
}
// Pour les essais : repartir d'un état vide.
export function museReset(){controller=null;chainStop=false;tried.clear();state=empty}

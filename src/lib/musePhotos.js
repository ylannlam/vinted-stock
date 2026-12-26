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
const empty={busy:false,stopping:false,order:[],robes:{},halted:'',images:0,runs:0}
let state=empty,controller=null
const listeners=new Set()
function set(change){
  state={...state,...change}
  for(const listener of listeners)listener()
}
export const museStore={get:()=>state,subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener)}}
export function museStop(){
  if(!state.busy||state.stopping)return
  controller?.abort()
  set({stopping:true})
}
// rows : les robes à faire. skipped : celles écartées avant le départ (déjà en cours ailleurs), affichées avec leur raison.
export async function museRun(rows,api,{skipped=[],parallel=MUSE_PARALLEL}={}){
  if(state.busy)return state
  const mine=controller=new AbortController()
  const label=row=>({sku:row.sku,size:row.size_label})
  set({busy:true,stopping:false,halted:'',images:0,order:[...rows,...skipped.map(s=>s.row)].map(row=>row.id),
    robes:{...Object.fromEntries(rows.map(row=>[row.id,{...label(row),state:'waiting',text:''}])),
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
  set({busy:false,stopping:false,halted,robes,runs:state.runs+1})
  return state
}
// Pour les essais : repartir d'un état vide.
export function museReset(){controller=null;state=empty}

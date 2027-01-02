// Répartition des Concurrents : une annonce répartie part seule sur son compte dès que ses photos sont là. La demande est
// faite à l'arrivée des photos (quelle que soit la page affichée) et à chaque ouverture de la liste des annonces préparées.
const flying=new Map()
// Une seule demande à la fois par annonce : la seconde attend la réponse de la première. null : panne passagère, à redemander.
// send : l'appel au site (act).
export function goPlanned(id,send){
  if(!flying.has(id))flying.set(id,Promise.resolve().then(()=>send('drop-go',{id})).catch(()=>null).finally(()=>flying.delete(id)))
  return flying.get(id)
}
// À l'arrivée des photos : le départ attendu est noté dans ce navigateur jusqu'à la réponse du site. Scalency demande une
// pause (10 envois par minute), coupure, page fermée : il est redemandé toutes les 70 secondes, quelle que soit la page.
// told(id) : l'annonce est partie, ou sa répartition est arrêtée.
const key='stock-vinted:rival-go',twoDays=2*86400000
function expected(){
  try{const v=JSON.parse(localStorage.getItem(key)||'{}');return Object.fromEntries(Object.entries(v||{}).filter(([,at])=>Date.now()-at<twoDays))}catch{return {}}
}
function note(id,at){
  const all=expected()
  if(at)all[id]=at;else delete all[id]
  try{localStorage.setItem(key,JSON.stringify(all))}catch{/* navigation privée : la page ouverte suffit */}
}
let later=null
export async function goSure(id,send,told=()=>{},wait=70000){
  note(id,expected()[id]||Date.now())
  // Annonce supprimée entre-temps : plus rien à faire partir.
  const result=await goPlanned(id,(action,body)=>send(action,body).catch(error=>{if([400,404].includes(error?.status))return {sent:false};throw error}))
  if(result){note(id);if(result.sent||result.stopped)told(id);return result}
  if(!later){later=setTimeout(()=>{later=null;void goExpected(send,told,wait)},wait);later.unref?.()}
  return null
}
// Une annonce après l'autre : Scalency limite les envois.
export async function goExpected(send,told,wait){for(const id of Object.keys(expected()))await goSure(id,send,told,wait)}
// « Programmer les N » : Scalency accepte 10 envois par minute. S'il demande une pause (429), le même envoi est redemandé
// après l'attente qu'il indique (20 secondes sinon, 70 au plus), 4 fois au plus. Tout autre refus est rendu tel quel.
// paused(n) : une pause commence. sleep : l'attente, remplacée dans les essais.
export async function sendPatient(send,{tries=4,wait=20000,sleep=ms=>new Promise(r=>setTimeout(r,ms)),paused=()=>{}}={}){
  for(let turn=0;;turn++){
    try{return await send()}catch(error){
      if(error?.status!==429||turn>=tries)throw error
      paused(turn+1)
      await sleep(Math.min(70000,error.retryAfterSeconds>0?error.retryAfterSeconds*1000:wait))
    }
  }
}
// Les annonces réparties qui n'attendent plus rien : photos arrivées, fiche complète.
export const plannedReady=articles=>(articles||[]).filter(a=>a.state==='draft'&&a.ready&&a.fields?.drop?.plan&&!a.fields.drop.plan.stopped)
// Vrai quand au moins une annonce a changé (partie, ou répartition arrêtée) : la liste est à relire.
export async function goAll(articles,send){
  let changed=false
  for(const a of plannedReady(articles)){const r=await goPlanned(a.id,send);if(r?.sent||r?.stopped)changed=true}
  return changed
}

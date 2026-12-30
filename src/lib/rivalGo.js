// Répartition des Concurrents : une annonce répartie part seule sur son compte dès que ses photos sont là. La demande est
// faite à l'arrivée des photos (quelle que soit la page affichée) et à chaque ouverture de la liste des annonces préparées.
const flying=new Map()
// Une seule demande à la fois par annonce : la seconde attend la réponse de la première. null : panne passagère, à redemander.
// send : l'appel au site (act).
export function goPlanned(id,send){
  if(!flying.has(id))flying.set(id,Promise.resolve().then(()=>send('drop-go',{id})).catch(()=>null).finally(()=>flying.delete(id)))
  return flying.get(id)
}
// Les annonces réparties qui n'attendent plus rien : photos arrivées, fiche complète.
export const plannedReady=articles=>(articles||[]).filter(a=>a.state==='draft'&&a.ready&&a.fields?.drop?.plan&&!a.fields.drop.plan.stopped)
// Vrai quand au moins une annonce a changé (partie, ou répartition arrêtée) : la liste est à relire.
export async function goAll(articles,send){
  let changed=false
  for(const a of plannedReady(articles)){const r=await goPlanned(a.id,send);if(r?.sent||r?.stopped)changed=true}
  return changed
}

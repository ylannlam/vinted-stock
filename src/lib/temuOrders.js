// Écran « Commandes Temu » : les textes, écrits à partir de ce que le robot a lu sur Temu (server/temu-orders.js).
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const states={processing:['En préparation chez Temu','wait'],shipped:['En route','transit'],delivered:['Livrée','arrived'],refunded:['Remboursée','unknown'],cancelled:['Annulée','unknown'],returned:['Retournée','returned'],unpaid:['Paiement en attente','unknown']}
// L'état d'une commande : le texte et la couleur de sa pastille.
export const orderLabel=state=>({text:(states[state]||states.processing)[0],tone:(states[state]||states.processing)[1]})
export const orderLink=sn=>'https://www.temu.com/bgt_order_detail.html?parent_order_sn='+encodeURIComponent(sn)
export const orderTotal=o=>o.total===null||o.total===undefined?'':euros(o.total)
export const itemLine=i=>(i.qty>1?i.qty+' × ':'')+(i.price===null||i.price===undefined?'prix non lu':euros(i.price))+(i.spec?' · '+i.spec:'')
// L'annonce préparée depuis un concurrent qui vend ce produit Temu.
export const itemFor=i=>(i.for||[]).map(d=>d.sku+(d.title?' « '+d.title+' »':'')).join(', ')
// Un colis : transporteur, numéro de suivi, livré ou attendu. day : écrit une date (« 3 janv. »).
export function parcelLine(p,day){
  const head='Colis'+(p.no?' '+p.no:'')+(p.carrier?' · '+p.carrier:'')+(p.tracking?' · suivi '+p.tracking:'')
  if(p.delivered)return head+' · livré'+(p.delivered_at?' le '+day(p.delivered_at):'')
  if(p.eta_from&&p.eta_to)return head+' · arrivée prévue entre le '+day(p.eta_from)+' et le '+day(p.eta_to)
  if(p.eta_to)return head+' · arrivée prévue avant le '+day(p.eta_to)
  return head+(p.status_text?' · '+p.status_text.toLowerCase():'')
}
// « 2026-12-31 » → « 31 décembre ».
export const longDay=d=>new Date(d+'T12:00:00Z').toLocaleDateString('fr-FR',{timeZone:'UTC',day:'numeric',month:'long'})
// Où en est la lecture du robot. when : écrit une date et une heure (« 31 déc. à 09:40 »).
export function ordersLine(s,when){
  if(!s)return ''
  if(!s.on)return 'Suivi des commandes Temu éteint : le robot ne lit pas tes commandes.'
  if(s.waiting==='login')return 'Temu demande une connexion. Sur le PC du robot, connecte-toi dans la fenêtre Temu qu’il a ouverte : il lit tes commandes tout seul ensuite.'
  if(s.waiting==='check')return 'Temu demande une vérification. Le robot n’y touche pas : fais-la dans sa fenêtre Temu, sur son PC, et il lit tes commandes tout seul ensuite.'
  if(s.paused_until){
    const again=' Nouvel essai le '+when(s.paused_until)+'.'
    return s.reason==='login'?'Temu demande une connexion et personne ne s’est connecté : la lecture des commandes est en pause.'+again+' Pour débloquer plus tôt, clique sur « Relire maintenant », puis connecte-toi dans la fenêtre Temu que le robot ouvre sur son PC.'
      :'Temu a demandé une vérification au robot, qui n’y touche pas : la lecture des commandes est en pause.'+again
  }
  const next=s.next_at?' Prochaine lecture le '+when(s.next_at)+'.':''
  if(s.unreadable)return 'Le robot n’arrive pas à lire la page des commandes de Temu : il réessaie tout seul.'+(s.read_at?' Dernière lecture réussie le '+when(s.read_at)+'.':'')
  if(!s.read_at)return 'Le robot n’a pas encore lu tes commandes Temu : première lecture à son prochain passage, PC du robot allumé.'
  const last=s.last||{}
  return 'Dernière lecture le '+when(s.read_at)+' : '+(!s.last&&s.since?'les commandes passées avant le '+longDay(s.since)+' ne sont pas suivies':last.orders?plural(last.orders,'commande lue','commandes lues')+(last.fresh?', dont '+plural(last.fresh,'nouvelle','nouvelles'):'')+(last.moved?', '+plural(last.moved,'a changé d’état','ont changé d’état'):''):s.since?'aucune commande depuis le '+longDay(s.since):'aucune commande sur Temu')+'.'+next
}
export const orderFilters=[['all','Toutes'],['processing','En préparation'],['shipped','En route'],['delivered','Livrées'],['other','Autres']]
export const inFilter=(o,filter)=>filter==='all'||(filter==='other'?!['processing','shipped','delivered'].includes(o.state):o.state===filter)

// Concurrents : ce que la recherche sur Temu et SHEIN a trouvé pour un article vendu, dit en une ligne.
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const dollars=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' $'
const shopName=t=>t?.shop==='shein'?'SHEIN':'Temu'
// Prix vendu sur Vinted moins prix du fournisseur. Inconnue tant que l'un des deux manque.
export const temuMargin=item=>item?.temu?.price&&item.price?Math.round((item.price-item.temu.price)*100)/100:null
// Où en est chaque vente : produit trouvé, ressemblance à vérifier, pas encore cherché, ou cherché sans résultat. Un article vendu plusieurs fois prend
// le meilleur résultat de ses ventes.
export function matchOf(...items){
  const states=items.map(i=>i?.temu?.state)
  return states.includes('found')?'found':states.includes('maybe')?'maybe':states.every(s=>s==='none')?'none':'pending'
}
// Pourquoi un article n'a pas (encore) son lien, en quelques mots. Vide : il l'a.
const reasons={photo:'La photo de l’annonce ne s’ouvre pas',unread:'L’appli n’a pas répondu',ai:'Photos pas encore comparées'}
export function whyNoLink(item){
  const t=item?.temu
  if(!t)return 'Pas encore cherché'
  if(t.state==='waiting')return 'Recherche en attente'
  if(t.state==='none')return reasons[t.why]||(item.clothes?'Pas trouvé sur SHEIN':'Pas trouvé sur Temu ni SHEIN')
  return t.nolink?'Produit trouvé, lien direct pas encore copié':''
}
// « sûr » : l'IA a reconnu le même produit. « probable » : elle hésite. « à vérifier » : aucune comparaison n'a pu être faite.
export function temuNote(item){
  const t=item?.temu
  if(!t)return null
  if(t.state==='waiting')return {text:'Recherche du produit en attente'}
  if(t.state==='none')return {text:whyNoLink(item)}
  if(t.state!=='found'&&t.state!=='maybe')return null
  const margin=temuMargin(item),shop=shopName(t),label=shop+(t.state==='maybe'?', à vérifier : ':t.sure?' : ':', probable : ')+(t.from&&t.price?'dès ':'')
  return {href:t.url,link:label+(t.price?euros(t.price):'prix non lu'),text:margin===null?'':(margin<0?'perte ':'marge ')+euros(Math.abs(margin)),title:t.nolink?whyNoLink(item)+' : ce lien ouvre la recherche '+shop+' de ce produit. '+(t.title||''):t.title||''}
}
const stops={login:'demande une connexion : sur le PC du robot, ouvre « Téléphone du robot » (icône du bureau) et connecte-toi',human_check:'demande une vérification, que le robot ne fait pas',app_missing:'n’est pas installée sur le téléphone du robot',unreadable:'ne se lit plus'}
// La recherche par photo tourne : les deux applis du téléphone du robot.
function phoneLine(t,when){
  const done=t.found+t.none
  return 'Recherche par photo dans les applis SHEIN et Temu. Aujourd’hui : '
    +(done?plural(t.found,'article trouvé','articles trouvés')+' sur '+done+' cherchés':'aucun article cherché pour l’instant')+(t.queue?', '+t.queue+' en attente':'')+'.'
    +(t.phone.off?' Le téléphone du robot ne répond pas : la recherche reprend quand il est rallumé.':'')
    +t.phone.paused.map(p=>' L’appli '+shopName(p)+' '+(stops[p.reason]||'est en pause')+' (nouvel essai le '+when(p.until)+').').join('')
    +(t.ai_late?' La comparaison des photos attend le quota gratuit de Gemini.':'')
    +(t.paid?' L’IA de Meta a comparé '+plural(t.paid.n,'photo','photos')+' ce mois-ci ('+dollars(t.paid.usd)+')'+(t.paid.full?' : plafond de '+dollars(t.paid.cap)+' atteint, elle reprend le mois prochain.':'.'):'')
    // 02/01/2027 : quand Gemini est au quota, Muse regarde aussi les photos des comptes de vêtements (vraies marques ? selfie ?).
    +(t.paid?.looks?' Elle a aussi regardé les photos de '+plural(t.paid.looks,'compte','comptes')+' à la place de Gemini ('+dollars(t.paid.looks_usd)+' sur '+dollars(t.paid.looks_cap)+(t.paid.looks_full?', plafond atteint':'')+').':'')
}
// Où en est la recherche. when : écrit une date (« 28 déc. à 22:00 »).
export function temuLine(t,when){
  if(!t)return ''
  if(!t.on)return 'Recherche des produits éteinte : le robot ne cherche pas les articles vendus sur Temu et SHEIN.'
  if(t.phone)return phoneLine(t,when)
  if(t.waiting==='login')return 'Temu demande une connexion. Sur le PC du robot, connecte-toi dans la fenêtre Temu qu’il a ouverte : il reprend tout seul.'
  if(t.waiting==='check')return 'Temu demande une vérification. Le robot n’y touche pas : fais-la dans sa fenêtre Temu, sur son PC, et il reprend tout seul.'
  if(t.paused_until){
    const again=' Nouvel essai le '+when(t.paused_until)+'.'
    return t.reason==='login'?'Temu demande une connexion et personne ne s’est connecté : la recherche Temu est en pause.'+again+' Pour débloquer plus tôt, clique sur « Réessayer maintenant », puis connecte-toi dans la fenêtre Temu que le robot ouvre sur son PC.'
      :t.reason==='human_check'?'Temu a demandé une vérification au robot, qui n’y touche pas : la recherche Temu est en pause.'+again
      :'Le robot n’arrive plus à lire les pages Temu : la recherche Temu est en pause.'+again
  }
  const done=t.found+t.none
  return 'Recherche Temu : le robot cherche sur Temu chaque article vendu, une page toutes les 35 secondes au plus. Aujourd’hui : '
    +(done?plural(t.found,'article trouvé','articles trouvés')+' sur '+done+' cherchés':'aucun article cherché pour l’instant')+(t.queue?', '+t.queue+' en attente':'')+'.'
    +(t.ai_late?' La comparaison des photos attend le quota gratuit de Gemini.':'')
}

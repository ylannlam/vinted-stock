// Accueil : ce qu'il y a vraiment à faire, le plus pressé en haut. Aucune ligne pour ce qui n'attend rien de l'utilisateur.
const s=n=>n>1?'s':''
const x=(n,one,many)=>n>1?many:one
const few=(names,max=3)=>{const list=[...new Set(names.filter(Boolean))];return list.slice(0,max).join(', ')+(list.length>max?' et '+(list.length-max)+' autre'+s(list.length-max):'')}
// Noms tirés d'une page de résultats (messages, publications) : quand la page ne contient pas tout, le nombre exact des
// « autres » n'est pas connu. 25/12/2026 : « et 1 autre » était écrit alors que quatre autres comptes avaient des messages.
const some=(names,total,max=3)=>{const list=[...new Set(names.filter(Boolean))];return names.length<total&&list.length?list.slice(0,max).join(', ')+'…':few(names,max)}
const euro=n=>n.toLocaleString('fr-FR',{maximumFractionDigits:0})+' €'
const shortDay=day=>day?day.slice(8,10)+'/'+day.slice(5,7):''
// Ce qu'un compte neuf attend maintenant : une annonce à programmer, ou le passage en normal.
export const starterWork=accounts=>({ready:(accounts||[]).filter(a=>a.ready),todo:(accounts||[]).filter(a=>!a.ready&&a.sent<a.target)})
// Un ban se signale deux jours, puis il est connu : une alerte qui reste pour toujours n'est plus lue.
// « Compte neuf » n'est pas un blocage ; « non relié » et « shadowban » sont des choix faits dans l'onglet Comptes.
const banDays=2
export function accountAlerts(health,now=Date.now()){
  const rows=(health?.report?.accounts||[]).filter(a=>a.linked!==false&&a.block)
  const banned=rows.filter(a=>a.block.kind==='banned'&&now-Date.parse(a.block.observedAt)<banDays*86400000).sort((a,b)=>Date.parse(b.block.observedAt)-Date.parse(a.block.observedAt))
  const check=rows.filter(a=>a.block.kind!=='banned'&&(a.block.kind==='review'||a.block.observed))
  return {banned,check,paused:rows.filter(a=>['restricted','temporary','blocked','publication'].includes(a.block.kind)&&!check.includes(a))}
}
export function freePlaces(places,health){
  if(!places||!health?.report||health.error)return null
  const open=new Map(health.report.accounts.filter(a=>a.linked&&(!a.block||a.block.kind==='unknown')).map(a=>[String(a.id),a]))
  const cards=places.filter(p=>open.has(String(p.account)))
  return {free:cards.reduce((n,c)=>n+Math.max(0,c.remaining),0),ready:cards.reduce((n,c)=>n+c.ready,0),posted:cards.reduce((n,c)=>n+c.posted,0),limit:cards.reduce((n,c)=>n+c.limit,0),accounts:cards.filter(c=>c.remaining>0).length}
}
export function todayLines({day,groups={},health,admin,at=Date.now()}){
  const now=[],later=[],add=(list,key,n,title,text,label,href,tone='')=>{if(n>0)list.push({key,n,title,text,label,href,tone})}
  const {orders,conversations,items,jobs}=groups,sales=day?.sales
  if(sales){
    add(now,'late',sales.late,'colis en retard',sales.lateReady===sales.late?'La robe est là : à envoyer tout de suite':sales.lateReady?sales.lateReady+' prêt'+s(sales.lateReady)+' à emballer, les autres attendent leur robe ou leur bordereau':'La robe ou le bordereau manque encore','Voir','ventes?etape=retard','late')
    add(now,'pack',sales.pack,'colis à emballer','La robe est là et le bordereau est prêt','Emballer','ventes?etape=emballer')
    add(now,'risk',sales.risk,x(sales.risk,'vente à envoyer d’ici demain sans sa robe','ventes à envoyer d’ici demain sans leur robe'),'La robe n’est pas encore arrivée : préviens l’acheteur','Voir','ventes?etape=urgent','warn')
  }else if(orders){
    // Achats SHEIN illisibles : l'ancien décompte, sans prétendre savoir où est chaque robe.
    const total=orders.pack??orders.total,late=orders.late||0
    add(now,'late',late,'colis en retard','La date d’envoi est dépassée','Voir','ventes?etape=retard','late')
    add(now,'pack',Math.max(0,(total||0)-late),'colis à emballer','Bordereau prêt','Voir','ventes')
  }
  const cart=day?.cart
  if(cart){
    add(now,'pay',cart.pay,x(cart.pay,'robe à payer sur SHEIN','robes à payer sur SHEIN'),'Déjà dans ton panier : il ne reste que le paiement','Voir le panier','ventes/panier','warn')
    add(now,'sku',cart.sku,x(cart.sku,'robe que le robot ne peut pas acheter','robes que le robot ne peut pas acheter'),'Il manque le SKU ou la taille','Compléter','ventes/panier','warn')
    add(now,'lost',cart.lost,x(cart.lost,'robe sortie du panier sans commande','robes sorties du panier sans commande'),'Si tu l’as payée, sa commande sera lue ; sinon remets-la au panier','Vérifier','ventes/panier','warn')
    add(now,'decide',cart.decide,x(cart.decide,'robe à confirmer avant achat','robes à confirmer avant achat'),'Peut-être déjà chez toi ou déjà commandée : le robot attend ta réponse','Répondre','ventes/panier','warn')
    add(now,'cart-failed',cart.failed,x(cart.failed,'robe refusée par SHEIN','robes refusées par SHEIN'),'Taille épuisée, fiche introuvable ou ajout raté : le détail est dans le panier','Voir','ventes/panier','warn')
  }
  const needs=day?.robots?.shein?.needs
  add(now,'robot',['login_required','human_check'].includes(needs)?1:0,'robot SHEIN bloqué',needs==='login_required'?'Reconnecte-toi à SHEIN dans sa fenêtre, sur le PC portable : achats et retours attendent':'Fais la vérification SHEIN dans sa fenêtre, sur le PC portable : il reprend aussitôt','Voir','catalogue','late')
  add(now,'messages',conversations?.total,x(conversations?.total,'message non lu','messages non lus'),some((conversations?.rows||[]).map(r=>r.payload?.login),conversations?.total)||'Des acheteurs attendent une réponse','Répondre','messages?filter=unread','warn')
  add(now,'withdraw',items?.total,x(items?.total,'annonce à retirer','annonces à retirer'),'Robes déjà vendues, encore en ligne sur un autre compte','Retirer','dressing?filter=withdraw','warn')
  const out=day?.soldOut
  add(now,'soldout',out?.n,x(out?.n,'annonce en ligne que SHEIN n’a plus','annonces en ligne que SHEIN n’a plus'),'Taille épuisée : si elle se vend, tu ne pourras pas l’acheter'+(out?.accounts?.length?' · '+few(out.accounts):''),'Voir','dressing?stock=epuise','warn')
  if(admin){
    const {banned,check,paused}=accountAlerts(health,at)
    add(now,'banned',banned.length,x(banned.length,'compte vient d’être banni','comptes viennent d’être bannis'),few(banned.map(a=>a.login))+' : plus rien n’y sera publié. Ventes à envoyer, robes à remettre ailleurs.','Plan de secours','comptes/scalency','late')
    add(now,'check',check.length,x(check.length,'compte à vérifier','comptes à vérifier'),few(check.map(a=>a.login)),'Vérifier','comptes/scalency','warn')
    add(later,'paused',paused.length,x(paused.length,'compte en pause','comptes en pause'),few(paused.map(a=>a.login+(a.block.until?' jusqu’au '+shortDay(a.block.until):''))),'Voir','comptes/scalency')
    add(now,'failed',jobs?.total,x(jobs?.total,'publication ratée','publications ratées'),some((jobs?.rows||[]).map(r=>r.payload?.title),jobs?.total,2)||'Ces trois derniers jours','Voir','publication?filter=failed','warn')
    const {ready,todo}=starterWork(day?.starters?.accounts)
    add(now,'new-ready',ready.length,x(ready.length,'compte neuf prêt','comptes neufs prêts'),few(ready.map(a=>a.login))+' : isolement terminé, passe-le'+s(ready.length)+' en normal','Voir','comptes/articles')
    add(now,'new-todo',todo.length,x(todo.length,'compte neuf à lancer','comptes neufs à lancer'),few(todo.map(a=>a.login))+(day?.starters?.missing?' · il manque '+day.starters.missing+' article'+s(day.starters.missing)+' en réserve':''),'Programmer','comptes/articles')
    const places=freePlaces(day?.places,health)
    add(now,'places',places?.free,x(places?.free,'place libre aujourd’hui','places libres aujourd’hui'),places?.ready?places.ready+' annonce'+s(places.ready)+' prête'+s(places.ready)+' à programmer':'Aucune annonce prête : répartis des robes, puis génère leurs photos',places?.ready?'Programmer':'Répartir',places?.ready?'publication':'catalogue')
  }
  const returns=day?.returns
  if(returns){
    add(now,'returns-soon',returns.soon,x(returns.soon,'robe à renvoyer sous 7 jours','robes à renvoyer sous 7 jours'),'Après cette date, SHEIN ne rembourse plus','Décider','colis-retours?view=returns','late')
    const auto=returns.auto,inDays=auto?.on&&returns.today?Math.round((Date.parse(auto.on)-Date.parse(returns.today))/86400000):null
    if(auto?.state==='blocked'&&auto.why==='nameless')add(now,'returns-auto-stop',auto.units,x(auto.units,'robe à renvoyer attend','robes à renvoyer attendent'),'Retour automatique en attente : '+auto.nameless+' vente'+s(auto.nameless)+' sans SKU, une de ces robes est peut-être vendue','Compléter','ventes/panier','warn')
    else if(['planned','due'].includes(auto?.state)&&inDays!=null&&inDays<=2)add(now,'returns-auto',auto.units,auto.sends?x(auto.units,'robe repart seule chez SHEIN','robes repartent seules chez SHEIN'):x(auto.units,'robe : retour bientôt préparé','robes : retour bientôt préparé'),(inDays<=0?'Aujourd’hui':inDays===1?'Demain':'Le '+shortDay(auto.on))+(auto.value?' · '+euro(auto.value):'')+' · clique « Garder » sur celles que tu veux conserver','Voir','colis-retours?view=returns')
    add(now,'returns-ok',returns.checked,x(returns.checked,'retour SHEIN prêt, il attend ton oui','retours SHEIN prêts, ils attendent ton oui'),'Le robot a tout vérifié et s’est arrêté avant l’envoi','Envoyer','colis-retours?view=returns','warn')
    add(now,'returns-stop',returns.stopped,x(returns.stopped,'retour SHEIN arrêté','retours SHEIN arrêtés'),'Le robot s’est arrêté avant l’envoi et attend ta décision','Voir','colis-retours?view=returns','late')
    add(now,'returns-drop',returns.drop,x(returns.drop,'colis de retour à déposer','colis de retour à déposer'),'Bon d’envoi prêt : imprime-le et dépose le colis en Mondial Relay','Imprimer','colis-retours?view=returns','warn')
    add(now,'returns-label',returns.noLabel,x(returns.noLabel,'retour accepté sans bon d’envoi','retours acceptés sans bon d’envoi'),'Le robot n’arrive pas à le récupérer : ouvre le retour sur SHEIN et imprime le bon','Voir','colis-retours?view=returns','warn')
    add(now,'refunds',returns.lateRefunds,x(returns.lateRefunds,'remboursement en retard','remboursements en retard'),'Colis bloqué, ou reçu par SHEIN depuis plus de 10 jours','Voir','colis-retours?view=returns','warn')
    add(later,'returns',returns.open-returns.soon,x(returns.open-returns.soon,'robe livrée sans vente','robes livrées sans vente'),'À garder ou à renvoyer'+(returns.value?' · '+euro(returns.value)+' au total':'')+(returns.first?' · première date le '+shortDay(returns.first):''),'Décider','colis-retours?view=returns')
  }
  if(sales){
    add(now,'empty',sales.empty,x(sales.empty,'colis marqué emballé sans sa robe','colis marqués emballés sans leur robe'),'Aucune robe arrivée pour cette vente : vérifie, ou remets-la à emballer','Vérifier','ventes?etape=deposer','warn')
    add(later,'drop',sales.drop,x(sales.drop,'colis fermé à déposer','colis fermés à déposer'),'Emballé, pas encore scanné par le transporteur','Voir','ventes?etape=deposer')
    add(later,'coming',sales.coming,x(sales.coming,'vente attend sa robe','ventes attendent leur robe'),'Commandée chez SHEIN ou en route : rien à faire','Voir','ventes')
    add(later,'buy',Math.max(0,sales.buy-(cart?cart.pay+cart.sku+cart.failed+(cart.lost||0)+(cart.decide||0):0)),x(sales.buy,'vente sans achat retrouvé','ventes sans achat retrouvé'),'Le robot les ajoutera au panier, ou la commande n’est pas encore lue','Voir','ventes/panier')
    add(later,'label',sales.label,x(sales.label,'colis sans bordereau','colis sans bordereau'),'L’article est là, Vinted n’a pas encore donné le bordereau','Voir','ventes?etape=bordereau')
    add(later,'sale-check',sales.check,x(sales.check,'vente payée sans bordereau depuis plus d’une semaine','ventes payées sans bordereau depuis plus d’une semaine'),'Vinted ne l’a pas fait avancer : vérifie-la sur Vinted. Rien n’est acheté pour elle','Voir','ventes?etape=bordereau')
  }
  return {now,later}
}
// Accueil épuré : à gauche ce qu'il y a à faire, à droite ce qui demande un coup d'œil, le reste replié.
// Les messages se traitent dans Scalency (onglet retiré du menu le 31/12/2026) : leur ligne reste dans le résumé du matin.
// Une date limite dépassée se dit sans « en retard » (demande du 31/12/2026) : le colis passe simplement en premier.
const alertKeys=new Set(['risk','lost','cart-failed','robot','soldout','banned','check','failed','returns-auto-stop','returns-stop','returns-label','refunds','empty'])
export function homeBoard({now,later},robots=[]){
  const rows=now.filter(r=>r.key!=='messages').map(r=>r.key==='late'?{...r,title:'colis à envoyer en premier',text:'Date limite d’envoi dépassée · '+r.text,tone:''}:r)
  // Un automatisme arrêté ou en attente est une alerte, sauf si une ligne le dit déjà (robot SHEIN bloqué).
  const stopped=robots.filter(r=>['off','wait'].includes(r.tone)&&!(r.key==='shein'&&rows.some(x=>x.key==='robot')))
    .map(r=>({key:'auto-'+r.key,n:'!',title:r.name,text:r.text,label:'Voir',href:r.href,tone:r.tone==='off'?'late':'warn'}))
  return {todo:rows.filter(r=>!alertKeys.has(r.key)),alerts:[...rows.filter(r=>alertKeys.has(r.key)),...stopped],later}
}
const since=(at,now)=>{const m=Math.max(0,Math.round((now-Date.parse(at))/60000));return m<2?'à l’instant':m<90?'il y a '+m+' min':m<36*60?'il y a '+Math.round(m/60)+' h':'il y a '+Math.round(m/1440)+' jours'}
const cartProblem={refused:'SHEIN refuse les pages pour l’instant : le robot fait une pause et reprendra seul',login_required:'SHEIN demande de te reconnecter, dans la fenêtre du robot',human_check:'SHEIN demande une vérification, dans la fenêtre du robot',cart_unreadable:'Le panier SHEIN n’a pas pu être lu',orders_unread:'Les commandes SHEIN n’ont pas pu être relues'}
// État des automatismes : ce qui tourne, ce qui est arrêté et depuis quand.
export function robotLines({day,health,now=Date.now()}){
  const list=[],robots=day?.robots
  if(robots){
    const {shein,photos}=robots,unread=day.unread||[],problem=cartProblem[shein.needs]||cartProblem[day.cart?.problem]
    if(shein.installed)list.push({key:'shein',name:'Robot SHEIN',tone:!shein.on?'off':problem||unread.length?'wait':'on',text:!shein.on?(shein.seen_at?'Éteint, dernier signe '+since(shein.seen_at,now)+' : rallume le PC portable':'Jamais vu : lance-le sur le PC portable'):problem||(unread.length?unread.length+' commande'+(unread.length>1?'s illisibles':' illisible')+' ('+unread.join(', ')+') : robes peut-être affichées comme non achetées':day.cart?.paused?'En marche, panier automatique en pause':'En marche'),href:'catalogue'})
    if(photos)list.push({key:'photos',name:'Photos des annonces',tone:photos.on?'on':photos.waiting>0?'wait':'idle',text:photos.stopped?'Arrêtées par toi'+(photos.waiting?' · '+photos.waiting+' en attente':''):photos.on?'En cours · '+photos.waiting+' en attente':photos.waiting>0?photos.waiting+' en attente, aucune page ne les génère':'Rien en attente',href:'alicia'})
  }
  if(health?.error)list.push({key:'scalency',name:'Comptes Scalency',tone:'off',text:'État illisible pour l’instant : '+health.error,href:'comptes/scalency'})
  else if(health?.report)list.push({key:'scalency',name:'Comptes Scalency',tone:'on',text:health.report.accounts.filter(a=>a.linked&&a.block?.kind!=='banned').length+' reliés',href:'comptes/scalency'})
  return list
}

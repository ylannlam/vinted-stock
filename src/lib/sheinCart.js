import {isRealSku,isDropSku} from './realArticles.js'
// Même identifiant de ligne de vente à l'écran et côté robot.
export const cartLineKey=(sale,line)=>JSON.stringify([String(sale.accountId||sale.account),String(sale.id),String(line)])
export const sheinCartUrl='https://fr.shein.com/cart'
const failures={size_unavailable:'Taille épuisée chez SHEIN',size_not_found:'Taille absente de la fiche SHEIN',size_not_selected:'Taille non sélectionnée par SHEIN',sku_not_found:'SKU introuvable chez SHEIN',
  sku_mismatch:'SKU différent sur la fiche SHEIN',button_missing:'Bouton d’ajout absent sur SHEIN',page_unavailable:'Fiche SHEIN inaccessible',not_confirmed:'Ajout non confirmé par SHEIN'}
const holds={sku_missing:'SKU manquant : ajoute-le pour que le robot s’en occupe',size_missing:'Taille manquante : le robot attend',stock_check:'Pièce en stock à vérifier : le robot attend',packed:'Marquée emballée, mais aucun achat SHEIN retrouvé',returned:'Robe renvoyée à SHEIN : le robot ne la rachète pas sans ton accord',
  unclear:'Une commande SHEIN de cette robe existe, sans paiement confirmé : vérifie-la avant de racheter',owned:'Déjà achetée sur SHEIN avant cette vente : elle est sans doute chez toi',
  stock_due:'Une robe identique est chez toi, à renvoyer bientôt : affecte-la à cette vente au lieu de la renvoyer',
  shelf:'Tu as déjà cette robe dans ton Stock, même taille'}
const buyLabel={returned:'La racheter',stock_check:'L’acheter quand même',packed:'L’acheter quand même',unclear:'L’acheter quand même',owned:'L’acheter quand même',stock_due:'L’acheter quand même',shelf:'L’acheter quand même'}
export const cartProblems={login_required:'Connecte-toi à SHEIN dans la fenêtre du robot.',human_check:'SHEIN demande une vérification dans la fenêtre du robot.',cart_unreadable:'Le panier SHEIN n’a pas pu être lu. Nouvel essai tout seul.',
  orders_unread:'Tes commandes SHEIN n’ont pas pu être relues : aucun ajout pour éviter un achat en double.'}
// État affiché pour une vente : texte, ton, et l'action possible.
export function cartLineState(memo){
  switch(memo?.status){
    case 'in_cart':return {text:'Dans ton panier SHEIN',tone:'on',action:null}
    case 'gone':return {text:'Sortie du panier : payée ou retirée. Payée, elle quitte cette liste après la lecture de ta commande',brief:'Sortie du panier : payée ou retirée',tone:'wait',action:'retry',label:'Remettre au panier'}
    case 'skipped':return {text:'Non ajoutée, à ta demande',tone:'off',action:'retry',label:'Laisser le robot l’ajouter'}
    // Le compte rendu du robot (tailles vues, ce qui gêne le clic) s'affiche au survol : il sert à comprendre la panne.
    case 'failed':return {text:(failures[memo.code]||'Ajout impossible')+(memo.next_at?'. Nouvel essai automatique':''),brief:(failures[memo.code]||'Ajout au panier impossible')+' : pas au panier',tone:'wait',action:'retry',label:'Réessayer',...(memo.detail&&{hint:'Vu par le robot : '+memo.detail})}
    case 'hold':return {text:(holds[memo.code]||'Le robot attend')+(memo.place?' : rayon '+memo.place:''),tone:'wait',...(buyLabel[memo.code]?{action:'force',label:buyLabel[memo.code]}:{action:null})}
    default:return {text:'Sera ajoutée par le robot',brief:'Le robot va l’ajouter au panier SHEIN',tone:'off',action:'skip',label:'Ne pas ajouter'}
  }
}
const pending=state=>state==='to_order'||state==='unknown_product'
// Sur la page Ventes, le bouton dit ce qu'il fait sans avoir à lire l'étiquette d'à côté.
const addLabel={failed:'Réessayer l’ajout au panier',gone:'Remettre au panier',skipped:'Ajouter au panier',hold:'Ajouter au panier quand même'}
// Page Ventes : ce que le robot a fait de chaque robe encore à acheter, avec le bouton pour l'ajouter au panier.
// Rien pour une robe déjà commandée ou livrée, un article réel ou un SKU manquant : c'est déjà écrit sur la ligne.
// Vente plus récente que le dernier passage du robot : il ne la connaît pas encore, il l'ajoutera au prochain.
// « Ne pas ajouter » reste dans l'onglet Panier : ici, seulement les boutons qui ajoutent.
export function saleCartNotes(row,lines,cart,arrivals){
  if(!cart||cart.paused)return []
  const notes=new Map(),seen=Date.parse(cart.seen_at||'')
  for(const line of lines){
    if(line.id==null||!line.sku||isRealSku(line.sku)||isDropSku(line.sku))continue
    const arrival=arrivals?.get(row.id+'|'+line.id)
    if(arrival&&arrival.state!=='returned')continue
    const id=cartLineKey(row,line.id)
    const fresh=!!line.size&&pending(line.state||row.state)&&!(row.packed||row.localPacked)&&!(Date.parse(row.date)<=seen)
    const memo=cart.lines?.[id]||(fresh?{status:'waiting'}:null)
    if(!memo||memo.status==='extra')continue
    const state=cartLineState(memo),brief=state.brief||state.text,add=state.action&&state.action!=='skip'
    notes.set(brief,{brief,tone:state.tone,hint:state.hint||(brief===state.text?'':state.text),action:add?state.action:null,label:add?addLabel[memo.status]||state.label:'',ids:[...(notes.get(brief)?.ids||[]),id]})
  }
  return [...notes.values()]
}
// Robot en pause, bloqué ou éteint : la page Ventes le dit, sinon une vente sans étiquette « panier » reste un mystère.
export function cartAlert(cart,now=Date.now()){
  if(!cart)return null
  if(cart.paused)return {tone:'wait',text:'Ajout automatique au panier SHEIN en pause : aucune robe n’est ajoutée.'}
  if(cart.problem)return {tone:'bad',text:'Panier SHEIN bloqué : '+(cartProblems[cart.problem.code]||'il est à vérifier.')}
  const seen=Date.parse(cart.seen_at||'')
  if(!Number.isFinite(seen))return {tone:'wait',text:'Le robot SHEIN n’est pas encore passé : aucune robe n’a été ajoutée au panier.'}
  if(now-seen>45*60000)return {tone:'wait',text:'Robot SHEIN éteint ? Dernier passage le '+new Date(seen).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' : les ventes arrivées depuis ne sont pas au panier.'}
  return null
}

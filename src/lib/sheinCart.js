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
    case 'gone':return {text:'Sortie du panier : payée ou retirée. Payée, elle quitte cette liste après la lecture de ta commande',tone:'wait',action:'retry',label:'Remettre au panier'}
    case 'skipped':return {text:'Non ajoutée, à ta demande',tone:'off',action:'retry',label:'Laisser le robot l’ajouter'}
    // Le compte rendu du robot (tailles vues, ce qui gêne le clic) s'affiche au survol : il sert à comprendre la panne.
    case 'failed':return {text:(failures[memo.code]||'Ajout impossible')+(memo.next_at?'. Nouvel essai automatique':''),tone:'wait',action:'retry',label:'Réessayer',...(memo.detail&&{hint:'Vu par le robot : '+memo.detail})}
    case 'hold':return {text:(holds[memo.code]||'Le robot attend')+(memo.place?' : rayon '+memo.place:''),tone:'wait',...(buyLabel[memo.code]?{action:'force',label:buyLabel[memo.code]}:{action:null})}
    default:return {text:'Sera ajoutée par le robot',tone:'off',action:'skip',label:'Ne pas ajouter'}
  }
}

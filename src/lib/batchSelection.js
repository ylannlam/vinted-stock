// Sélections de l'atelier : libellés et plafond d'un lot (100 annonces, comme lotKey côté serveur).
export const LOT_LIMIT=100
export const pageReadyLabel=n=>n===1?'Sélectionner la prête de cette page':'Sélectionner les '+n+' prêtes de cette page'
export function accountReadySummary({total=0,count=0,remaining=null}={}){
  if(!total)return 'Aucun brouillon prêt sur ce compte.'
  const head=(total===1?'1 brouillon prêt':total+' brouillons prêts')+' sur ce compte.'
  const cap=total>count?' Un lot est plafonné à '+LOT_LIMIT+' annonces : les '+count+' plus récentes seront sélectionnées.':' Plafond d’un lot : '+LOT_LIMIT+' annonces.'
  const day=Number.isInteger(remaining)?' '+remaining+' place(s) disponible(s) aujourd’hui sur ce compte.':''
  return head+cap+day
}
// La transmission est confiée au serveur dès l'acceptation du lot : fermer l'onglet ne l'interrompt pas.
export const lotAcceptedMessage='Lot enregistré. Le serveur transmet les annonces à Scalency, même si tu fermes cet onglet.'
export const lotBeforeSendMessage='Une fois le lot enregistré, la transmission à Scalency se poursuit côté serveur : tu pourras fermer cet onglet.'

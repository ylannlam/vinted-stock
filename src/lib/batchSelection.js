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

// « Poster tous les comptes » : pour chaque compte, les fiches prêtes dans la limite des places libres du jour.
// Un doublon possible (même SKU et taille déjà publié ou en cours sur le compte) reste en brouillon.
// Deux fiches prêtes du même SKU et de la même taille sur un compte : seule la première part.
export const variantOf=r=>r.fields?.sku&&r.fields?.size_text?String(r.fields.sku).trim().toUpperCase()+'|'+String(r.fields.size_text).trim().toUpperCase():null
export function planAllAccounts({accounts=[],cadence=[],ready={},duplicates={},errors={},blockOf=()=>''}){
  const byAccount=new Map(cadence.map(row=>[row.account,row]))
  return accounts.map(a=>{
    const rows=ready[a.id]||[],doubles=duplicates[a.id]||{},seen=new Set()
    // La variante est notée vue avant le contrôle : la copie d'une fiche signalée en doublon ne part pas à sa place.
    const free=rows.filter(r=>{
      const key=variantOf(r)
      if(key&&seen.has(key))return false
      if(key)seen.add(key)
      return !(doubles[r.id]||[]).length
    })
    const block=blockOf(a.id)||(errors[a.id]?'Lecture impossible : '+errors[a.id]:''),row=byAccount.get(a.id)
    const remaining=Number.isInteger(row?.remaining)?Math.max(0,row.remaining):0
    const send=block||!row?[]:free.slice(0,Math.min(remaining,LOT_LIMIT))
    const reason=block||(!row?'Plafond du jour indisponible':!rows.length?'Aucune fiche prête':!free.length?'Doublons possibles à vérifier':!remaining?'Plus de place aujourd’hui':'')
    return {account:a.id,login:a.login||a.id,ready:rows.length,send,duplicates:rows.length-free.length,
      waiting:block||!row?free.length:Math.max(0,free.length-send.length),reason:send.length?'':reason}
  })
}
export function allAccountsSummary(plan){
  const n=plan.reduce((sum,p)=>sum+p.send.length,0),accounts=plan.filter(p=>p.send.length).length
  if(!n)return 'Aucune fiche ne peut partir maintenant.'
  return (n===1?'1 annonce':n+' annonces')+' sur '+(accounts===1?'1 compte':accounts+' comptes')+' partiront dans la file Scalency.'
}

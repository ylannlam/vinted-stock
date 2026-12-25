// Revenus du budget. Leur calcul prend plusieurs secondes : les derniers calculés sont gardés d'une visite à l'autre
// (lecture seule) pour s'afficher tout de suite, datés, en attendant le nouveau calcul.
// Revenus à montrer dès que le reste du budget est lu : ceux déjà à l'écran, sinon ceux d'une visite passée.
export const incomeToShow=(shown,kept)=>Array.isArray(shown)?shown:Array.isArray(kept?.rows)?kept.rows:undefined
// Phrase qui date des revenus pas encore recalculés ; rien quand ils viennent de l'être ou qu'on ne sait pas de quand ils sont.
export function incomeNote({known,fresh,busy,at}){
  if(!known||fresh||!Number.isFinite(at))return ''
  const when=new Date(at).toLocaleString('fr-FR',{timeZone:'Europe/Paris',weekday:'long',hour:'2-digit',minute:'2-digit'})
  return 'Revenus calculés '+when+(busy?' · mise à jour en cours. Les dépenses sont déjà à jour.':'.')
}

// La ligne qui dit ce que Claude a coûté depuis le 1er du mois. '' quand Claude n'écrit pas les annonces.
const amount=(n,max)=>n.toLocaleString('fr-FR',{minimumFractionDigits:max,maximumFractionDigits:max})
export function claudeLine(month){
  if(!month)return ''
  const {listings,usd}=month
  if(!(usd>0))return 'Textes écrits par Claude : rien de dépensé ce mois-ci.'
  const total=usd<0.01?'moins de 0,01 $':amount(usd,2)+' $'
  return 'Textes écrits par Claude ce mois-ci : '+total+(listings>0?' pour '+listings+' annonce'+(listings>1?'s':'')+', soit '+amount(usd*100/listings,1)+' centime'+(usd*100/listings>=2?'s':'')+' de dollar par annonce.':'.')
}

// Un « banger » : un vêtement qui se vend pour de bon, pas par chance (sa consigne du 02/01/2027 : « je ne veux pas des
// vêtements qui se vendent par chance, je veux vraiment des bangers »). Ses preuves, en points :
//   favoris de l'annonce vendue : 20, 40, 60 → 1, 2, 3 points
//   vendu vite : en 7 jours 1 point, en 48 heures 2
//   la même pièce vendue 2 fois : 2 points ; 3 fois ou plus : 3 (times : ventes du même produit SHEIN en trente jours)
//   vendue par plusieurs vendeurs : 1 point
//   revendue au moins 2,5 fois son prix d'achat : 1 point
// 5 points : un banger. 3 : une vente prouvée. Moins : une vente isolée ; elle n'est plus laissée de côté (02/01/2027 au soir),
// elle passe après les autres.
export const bangerPace={likes:[20,40,60],fast:[168,48],ratio:2.5,banger:5,good:3}
const most=(items,read)=>Math.max(0,...items.map(read))
// items : les ventes d'une même pièce.
export function proofOf(items){
  const likes=most(items,i=>i.likes||0),hours=Math.min(...items.map(i=>i.hours>0?i.hours:Infinity)),ratio=most(items,i=>i.temu?.price>0&&i.price>0?i.price/i.temu.price:0)
  const times=Math.max(items.length,most(items,i=>i.temu?.times||1)),sellers=new Set(items.map(i=>i.login||i.seller)).size
  const points=bangerPace.likes.filter(n=>likes>=n).length+bangerPace.fast.filter(h=>hours<=h).length+(times>=3?3:times===2?2:0)+(sellers>=2?1:0)+(ratio>=bangerPace.ratio-1e-9?1:0)
  return {points,times,likes,level:points>=bangerPace.banger?'banger':points>=bangerPace.good?'good':'luck'}
}

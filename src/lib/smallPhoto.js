// SHEIN serves any catalogue photo in several sizes. A card about 150 px wide does not need the 900 px file:
// this one is three times lighter and stays sharp on a double-density screen. Any other photo is left as it is.
export function smallPhoto(url){
  if(typeof url!=='string'||!url.startsWith('https://img.ltwebstatic.com/'))return url
  const [,path,size,ext]=/^([^?#]+?)(?:_thumbnail_(\d+)x\d*)?(\.(?:webp|jpe?g|png))$/i.exec(url)||[]
  return path&&!(Number(size)<=405)?path+'_thumbnail_405x552'+ext:url
}
// Fondu d'arrivée des photos (src/motion.css). Une photo déjà là à l'affichage ne s'anime pas : seule celle qui
// finit de charger sous les yeux apparaît en douceur. Sans ces marques, la photo s'affiche simplement comme avant.
export function photoPlaced(img){if(img?.complete&&img.naturalWidth)img.dataset.ok='deja'}
export function photoLoaded(img){if(img&&img.dataset.ok===undefined)img.dataset.ok=''}

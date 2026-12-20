// SHEIN serves any catalogue photo in several sizes. A card about 150 px wide does not need the 900 px file:
// this one is three times lighter and stays sharp on a double-density screen. Any other photo is left as it is.
export function smallPhoto(url){
  if(typeof url!=='string'||!url.startsWith('https://img.ltwebstatic.com/'))return url
  const [,path,size,ext]=/^([^?#]+?)(?:_thumbnail_(\d+)x\d*)?(\.(?:webp|jpe?g|png))$/i.exec(url)||[]
  return path&&!(Number(size)<=405)?path+'_thumbnail_405x552'+ext:url
}

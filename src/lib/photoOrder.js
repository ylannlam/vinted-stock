// Ordre des photos d'une annonce : la première est la couverture.
export function movePhoto(list,from,to){
  if(from<0||from>=list.length||to<0||to>=list.length||from===to)return list
  const next=list.slice(),[item]=next.splice(from,1)
  next.splice(to,0,item);return next
}

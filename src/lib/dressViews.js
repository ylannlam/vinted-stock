// Deux photos suffisent à ChatGPT pour recopier une robe : la face et le dos.
const bare=url=>{try{const u=new URL(url);return u.origin+u.pathname.replace(/_thumbnail_[^/.]+(?=\.)/i,'')}catch{return ''}}
export const samePhoto=(a,b)=>!!bare(a)&&bare(a)===bare(b)
const within=(gallery,url)=>gallery.find(g=>samePhoto(g,url))||null
// Sans repérage : SHEIN met la face en premier et, le plus souvent, le dos en deuxième.
export const usualViews=gallery=>({front:gallery[0]||null,back:gallery[1]||null,by:'usual'})
export const viewsVersion=2
// Le choix enregistré ne vaut que si ses photos existent encore dans la galerie.
export function savedViews(saved,gallery){
  // Repérage fait avec une ancienne consigne : il est refait. Le choix de l'utilisateur, lui, reste.
  if(saved&&saved.by!=='user'&&saved.version!==viewsVersion)return null
  const front=within(gallery,saved?.front)
  if(!front)return null
  const back=saved.back?within(gallery,saved.back):null
  // Dos disparu, ou dos introuvable alors que la galerie a grandi depuis : à revoir.
  if(saved.back&&!back||!saved.back&&saved.by!=='user'&&saved.photos!==gallery.length)return null
  return {front,back,by:saved.by}
}
export const viewFiles=views=>[views?.front,views?.back].filter((url,i,all)=>url&&all.findIndex(other=>samePhoto(url,other))===i)

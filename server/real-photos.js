import {createHash} from 'node:crypto'
import {ScalencyError} from './scalency-api.js'
import {ASSET_BUCKET} from './resources.js'
import {readBoardRows} from './team-board.js'
import {decodable} from './resource-thumbnails.js'

// Une photo d'article réel ne sert qu'une fois. Chaque photo laisse son empreinte dans scalency_settings
// (real-photo:<sha256>) : le fichier exact, et son dessin, qui reste le même quand la photo est réenregistrée ou réduite.
export const photoPrefix='real-photo:'
const checked=r=>{if(r.error)throw r.error;return r.data}
const side=16
// La luminosité moyenne de 256 cases. Une image presque unie n'a pas de dessin utile : null.
export async function lookOf(bytes){
  try{
    const {createCanvas,loadImage}=await import('@napi-rs/canvas'),image=await loadImage(decodable(Buffer.from(bytes)))
    // Réduite par moitiés puis moyennée par case : le dessin ne dépend plus de la taille d'origine.
    const cell=16,w=side*cell,h=side*cell
    let from=image,fw=image.width,fh=image.height
    while(fw>w*2&&fh>h*2){const half=createCanvas(fw>>1,fh>>1),x=half.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(from,0,0,fw>>1,fh>>1);from=half;fw>>=1;fh>>=1}
    const small=createCanvas(w,h),b=small.getContext('2d');b.imageSmoothingQuality='high';b.drawImage(from,0,0,w,h)
    const {data}=b.getImageData(0,0,w,h),mean=new Float64Array(side*side)
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;mean[Math.floor(y/cell)*side+Math.floor(x/cell)]+=(data[i]*.3+data[i+1]*.59+data[i+2]*.11)/(cell*cell)}
    return Math.max(...mean)-Math.min(...mean)<12?null:Buffer.from(mean.map(Math.round)).toString('hex')
  }catch{return null}
}
// Une copie garde la même lumière partout. Deux vraies photos, même du même article au même endroit, diffèrent nettement dans au moins une case.
export function lookGap(a,b){
  const x=Buffer.from(a,'hex'),y=Buffer.from(b,'hex');let sum=0,most=0
  if(!x.length||x.length!==y.length)return null
  for(let i=0;i<x.length;i++){const d=Math.abs(x[i]-y[i]);sum+=d;if(d>most)most=d}
  return {mean:sum/x.length,most}
}
export function sameLook(a,b){
  const gap=a&&b?lookGap(a,b):null
  return !!gap&&gap.mean<=2&&gap.most<=10
}
async function printsOf(db,photos){
  const prints=[]
  // Une par une : une photo de téléphone décodée prend beaucoup de mémoire.
  for(const p of photos){
    const bytes=Buffer.from(await checked(await db.storage.from(ASSET_BUCKET).download(p.path)).arrayBuffer())
    prints.push({hash:createHash('sha256').update(bytes).digest('hex'),look:await lookOf(bytes)})
  }
  return prints
}
const readUsed=db=>readBoardRows(()=>db.from('scalency_settings').select('id,value',{count:'exact'}).like('id',photoPrefix+'%').order('id'))
const match=(used,print,draft)=>used.find(r=>r.value.draft!==draft&&(r.id===photoPrefix+print.hash||sameLook(r.value.look,print.look)))
const refuse=(n,title)=>{throw new ScalencyError('Photo '+n+' déjà utilisée dans « '+(title||'un autre article')+' ». Une photo ne sert qu’une fois : remplace-la.',409)}

// Réponse immédiate pendant l'ajout au téléphone, sans rien réserver.
export async function photoUsed(db,photo,draft){
  const [[print],used]=await Promise.all([printsOf(db,[photo]),readUsed(db)])
  const found=match(used,print,draft)
  return found?{used:found.value.title||'un autre article'}:{used:null}
}
// Photos créées par une IA pour une même annonce : deux images identiques ou presque n'en font qu'une, la première est gardée.
export async function distinctPhotos(db,photos){
  const prints=await printsOf(db,photos)
  return photos.filter((_,i)=>!prints.some((p,j)=>j<i&&(p.hash===prints[i].hash||sameLook(p.look,prints[i].look))))
}
export async function claimPhotos(db,draft,title,photos){
  const [prints,used]=await Promise.all([printsOf(db,photos),readUsed(db)])
  prints.forEach((print,i)=>{
    const twin=prints.findIndex((p,j)=>j<i&&(p.hash===print.hash||sameLook(p.look,print.look)))
    if(twin>=0)throw new ScalencyError('Les photos '+(twin+1)+' et '+(i+1)+' sont les mêmes. Une photo ne sert qu’une fois : retire-en une.',409)
    const found=match(used,print,draft)
    if(found)refuse(i+1,found.value.title)
  })
  const at=new Date().toISOString()
  checked(await db.from('scalency_settings').upsert(prints.map(p=>({id:photoPrefix+p.hash,value:{draft,title,look:p.look,at}})),{onConflict:'id',ignoreDuplicates:true}))
  // Deux ajouts au même instant : la première réservation gagne, la seconde est refusée.
  const kept=new Map(checked(await db.from('scalency_settings').select('id,value').in('id',prints.map(p=>photoPrefix+p.hash))).map(r=>[r.id,r.value]))
  const lost=prints.findIndex(p=>kept.get(photoPrefix+p.hash)?.draft!==draft)
  if(lost>=0){await releasePhotos(db,draft);refuse(lost+1,kept.get(photoPrefix+prints[lost].hash)?.title)}
  return prints.map(p=>photoPrefix+p.hash)
}
// Photo retirée d'un article avant son envoi : elle peut servir ailleurs.
export async function keepPhotos(db,draft,ids){
  const mine=checked(await db.from('scalency_settings').select('id').like('id',photoPrefix+'%').eq('value->>draft',draft)).map(r=>r.id).filter(id=>!ids.includes(id))
  if(mine.length)checked(await db.from('scalency_settings').delete().in('id',mine).eq('value->>draft',draft))
}
// Un article supprimé avant tout envoi n'a jamais montré ses photos : elles redeviennent libres.
export const releasePhotos=async(db,draft)=>{checked(await db.from('scalency_settings').delete().like('id',photoPrefix+'%').eq('value->>draft',draft))}
export const photosClaimed=async(db,draft)=>checked(await db.from('scalency_settings').select('id').like('id',photoPrefix+'%').eq('value->>draft',draft)).length

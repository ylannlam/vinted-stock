import {AppError,isId} from './dotb.js'
import {sheinPhotoUrl} from '../src/lib/catalog.js'
import {mergeGalleryPhotos} from '../tools/shein-collector/photos.mjs'
import {savedViews,usualViews,viewsVersion} from '../src/lib/dressViews.js'
import {pickDressViews} from './listing-gemini-free.js'

// Choix rangé par fiche SHEIN : une seule demande à Gemini par robe, pour tous les comptes.
const keyOf=id=>'dress-views:'+id,most=12
const check=r=>{if(r.error)throw r.error;return r.data}
async function gallery(db,id){
  if(!isId(id))throw new AppError('Fiche invalide.')
  const row=check(await db.from('shein_preparations').select('product_id,product:catalog_products(photo_url,photos)').eq('id',id).maybeSingle())
  if(!row)throw new AppError('Cette robe n’est plus dans la file.',404)
  return {product:row.product_id,photos:mergeGalleryPhotos([row.product?.photo_url],row.product?.photos).filter(sheinPhotoUrl)}
}
const stored=async(db,product)=>check(await db.from('scalency_settings').select('value').eq('id',keyOf(product)).maybeSingle())?.value||null
const save=async(db,product,value)=>{const {error}=await db.from('scalency_settings').upsert({id:keyOf(product),value});if(error)throw error}
// Petite version (220 × 293) : largement assez pour reconnaître une face d'un dos.
async function smallPhoto(url,request){
  const u=new URL(url);u.pathname=u.pathname.replace(/_thumbnail_[^/.]+(?=\.)/i,'').replace(/(\.[a-z]+)$/i,'_thumbnail_220x293$1')
  for(const address of [u.href,url]){
    try{
      const response=await request(address,{redirect:'error',signal:AbortSignal.timeout(8000)}),type=(response.headers.get('content-type')||'').split(';')[0].toLowerCase()
      if(!response.ok||!/^image\/(?:jpeg|png|webp)$/.test(type))continue
      const data=Buffer.from(await response.arrayBuffer())
      if(data.length&&data.length<=1024*1024)return 'data:'+type+';base64,'+data.toString('base64')
    }catch{}
  }
  return null
}
export async function readDressViews(db,id,{peek=false,pick=pickDressViews,request=fetch}={}){
  const {product,photos}=await gallery(db,id)
  if(!photos.length)throw new AppError('Aucune photo fournisseur disponible.',409)
  const known=savedViews(await stored(db,product),photos)
  if(known)return known
  if(peek||photos.length<2)return usualViews(photos)
  const small=(await Promise.all(photos.slice(0,most).map(async(url,i)=>({n:i+1,image:await smallPhoto(url,request)})))).filter(p=>p.image)
  const found=small.length>1?await pick({photos:small}).catch(error=>{console.warn('dress_views_failed',{status:error.status||0});return null}):null
  // Gemini absent ou quota atteint : ordre habituel de SHEIN, non enregistré pour être revu la prochaine fois.
  if(!found)return usualViews(photos)
  const views={front:photos[found.front-1],back:found.back?photos[found.back-1]:null,by:'gemini',photos:photos.length,version:viewsVersion}
  const now=await stored(db,product)
  // Choix fait à la main pendant la lecture : il passe avant.
  if(now?.by==='user'&&savedViews(now,photos))return savedViews(now,photos)
  await save(db,product,views).catch(error=>console.warn('dress_views_unsaved',{code:error.code||'unknown'}))
  return savedViews(views,photos)
}
export async function chooseDressViews(db,body){
  const {product,photos}=await gallery(db,body.id)
  const value={front:body.front,back:body.back||null,by:'user',photos:photos.length},views=savedViews(value,photos)
  if(!views)throw new AppError('Cette photo ne figure plus dans la galerie de cette robe.',409)
  await save(db,product,{...value,...views})
  return views
}

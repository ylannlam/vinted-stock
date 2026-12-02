import {AppError,isId} from './dotb.js'
import {sheinPhotoUrl} from '../src/lib/catalog.js'
import {mergeGalleryPhotos} from '../tools/shein-collector/photos.mjs'

const maxBytes=4*1024*1024
export async function readPreparationImage(db,id,input,request=fetch){
  const wanted=sheinPhotoUrl(input)
  if(!isId(id)||!wanted)throw new AppError('Photo fournisseur invalide.')
  const {data,error}=await db.from('shein_preparations').select('product:catalog_products(photo_url,photos)').eq('id',id).maybeSingle()
  if(error)throw error
  if(!data||!mergeGalleryPhotos([data.product?.photo_url],data.product?.photos).includes(wanted))throw new AppError('Cette photo ne figure plus dans la galerie de cette robe.',404)
  const response=await request(wanted,{redirect:'error',signal:AbortSignal.timeout(15000)})
  const type=(response.headers.get('content-type')||'').split(';')[0].toLowerCase()
  if(!response.ok||!response.body||!/^image\/(?:jpeg|png|webp|gif|avif)$/.test(type))throw new AppError('SHEIN ne fournit pas cette image actuellement.',502)
  const reader=response.body.getReader(),chunks=[]
  let length=0
  try{
    if(Number(response.headers.get('content-length'))>maxBytes)throw new AppError('Cette photo dépasse la taille admise par le relais.',413)
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      length+=value.byteLength
      if(length>maxBytes)throw new AppError('Cette photo dépasse la taille admise par le relais.',413)
      chunks.push(value)
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  if(!length)throw new AppError('Cette image est vide.',502)
  return {type,data:Buffer.concat(chunks,length)}
}

import {AppError} from './dotb.js'
import {sheinPhotoUrl} from '../src/lib/catalog.js'

// Photo SHEIN des robes du Stock dont la fiche n'est pas au catalogue, lue une fois sur la fiche SHEIN et gardée par numéro de fiche.
// Une seule ligne dans scalency_settings : aucune migration. Elle ne remplace jamais la photo de l'article, elle sert de secours.
export const stockPhotosKey='stock-supplier-photos'
const check=r=>{if(r.error)throw r.error;return r.data}
const read=async db=>check(await db.from('scalency_settings').select('value').eq('id',stockPhotosKey).maybeSingle())?.value?.photos||{}
export const readStockPhotos=async db=>({photos:await read(db)})
export async function saveStockPhotos(db,body){
  const given=body?.photos,entries=given&&typeof given==='object'&&!Array.isArray(given)?Object.entries(given):[]
  if(!entries.length||entries.length>200)throw new AppError('Liste de photos invalide.')
  const clean={}
  for(const [id,url] of entries){
    const photo=typeof url==='string'?sheinPhotoUrl(url):null
    // Seulement une image du serveur d'images de SHEIN, rangée sous un numéro de fiche.
    if(!/^\d{1,20}$/.test(id)||!photo)throw new AppError('Photo SHEIN invalide.')
    clean[id]=photo
  }
  const photos={...await read(db),...clean}
  if(Object.keys(photos).length>3000)throw new AppError('Trop de photos enregistrées.')
  check(await db.from('scalency_settings').upsert({id:stockPhotosKey,value:{photos}},{onConflict:'id'}))
  return {saved:entries.length,total:Object.keys(photos).length}
}

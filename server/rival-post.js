// Bouton « Poster » de l'onglet Concurrents : préparer notre annonce pour un article qu'un concurrent a vendu.
// - le texte : une nouvelle annonce écrite par l'IA (Gemini, quota gratuit, une seule demande) ; sans elle, un texte simple du site ;
// - les photos : créées dans ChatGPT par l'extension photo, à partir de la photo du produit chez le fournisseur (Temu) et des
//   photos de l'annonce vendue, jointes comme inspiration. Le site ne fait que relayer ces photos jusqu'à la page.
import {AppError} from './dotb.js'
import {download,imageKind} from './muse-photos.js'
import {rewriteSoldListing} from './listing-gemini-free.js'
import {tidyListingTitle} from '../src/lib/listingSettings.js'
import {realConditions,realText,supplierPhoto,temuPhoto,vintedPhoto} from '../src/lib/realArticles.js'

// Seulement les photos de Vinted, de Temu et de SHEIN : jamais une autre adresse.
export {supplierPhoto,temuPhoto,vintedPhoto}
// Un texte venu d'une IA ou de la page : une ligne, sans signes de mise en forme.
const line=(value,max)=>String(value||'').replace(/[\u0000-\u001f<>{}[\]`*#|]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max)

// Une photo de l'annonce vendue ou du produit Temu, relayée telle quelle à la page, qui la joint dans ChatGPT.
export async function rivalImage(value,{request=fetch}={}){
  const url=supplierPhoto(value)||vintedPhoto(value)
  if(!url)throw new AppError('Photo refusée : seules les photos d’une annonce Vinted ou d’un produit Temu ou SHEIN sont acceptées. Une photo Temu commence par https://img.kwcdn.com/product/.')
  const data=await download(url,request,{max:8*1024*1024})
  if(!data)throw new AppError(supplierPhoto(value)?'La photo du produit est inaccessible pour le moment. Réessaie, ou colle l’adresse d’une autre photo du produit.':'Une photo de l’annonce vendue n’est plus disponible sur Vinted.',502)
  return {type:'image/'+imageKind(data),data}
}

// Notre texte pour le même produit. Jamais la description du concurrent recopiée : l'IA réécrit, sinon le site écrit le sien.
export async function rivalText(body,{rewrite=rewriteSoldListing}={}){
  const title=line(body?.title,200),condition=realConditions.includes(body?.condition)?body.condition:'Neuf sans étiquette'
  if(title.length<3)throw new AppError('Cette annonce vendue n’a pas de titre.')
  let copy=null
  try{copy=await rewrite({title,description:String(body?.description||'').slice(0,1500),category:line(body?.category,200),color:line(body?.color,60),condition})}
  catch(error){console.warn('rival_text_failed',{status:error?.status||0})}
  const written=tidyListingTitle(line(copy?.title,100)),text=String(copy?.description||'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim().slice(0,1500)
  if(written.length>=5&&text.length>=20)return {title:written,description:text,condition,by:'ai'}
  const own=tidyListingTitle(title)
  return {title:own,description:realText({what:own.slice(0,80),brand:'',condition,notes:''},{size:'',color:line(body?.color,60)}).description,condition,by:'site'}
}

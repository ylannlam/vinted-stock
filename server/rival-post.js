// Bouton « Poster » de l'onglet Concurrents : préparer notre annonce pour un article qu'un concurrent a vendu.
// - le texte : une nouvelle annonce écrite par l'IA (Claude, sinon Gemini gratuit), jamais le titre du concurrent. Sans elle, rien n'est créé ;
// - les photos : créées dans ChatGPT par l'extension photo, à partir de la photo du produit chez le fournisseur (Temu) et des
//   photos de l'annonce vendue, jointes comme inspiration. Le site ne fait que relayer ces photos jusqu'à la page.
import {AppError} from './dotb.js'
import {download,imageKind} from './muse-photos.js'
import {writeSoldListing} from './listing-claude.js'
import {noteClaude} from './claude-cost.js'
import {calmListingTitle,tidyListingTitle} from '../src/lib/listingSettings.js'
import {copiedPhrase,copiedTitle,inventedMeasure,soldFacts,withFacts} from '../src/lib/soldText.js'
import {realConditions,supplierPhoto,temuPhoto,vintedPhoto} from '../src/lib/realArticles.js'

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

// Notre texte pour le même produit. Le titre du concurrent n'est jamais repris (ni celui de nos autres annonces du même article),
// ses phrases non plus ; la taille et les mesures qu'il donne sont toujours là. Si l'IA n'y arrive pas en deux essais, l'annonce
// n'est pas créée : un titre recopié peut faire bannir le compte.
const others=async(db,user,sale)=>{
  if(!db||!user||!/^\d{1,20}$/.test(String(sale??'')))return []
  const {data,error}=await db.from('listing_drafts').select('fields').eq('owner_id',user.id).eq('fields->drop->>sale',String(sale))
  if(error)throw error
  return data.map(d=>d.fields?.title).filter(Boolean)
}
// Ce que Claude a coûté pour cette annonce est noté, qu'elle soit créée ou non.
export async function rivalText(body,{rewrite=writeSoldListing,db,user,note=noteClaude}={}){
  let usd=0,made=0
  try{const text=await writeText(body,{rewrite:sold=>rewrite(sold,{spent:n=>{usd+=n}}),db,user});made=1;return text}
  finally{if(usd>0)await note(db,usd,made)}
}
async function writeText(body,{rewrite,db,user}){
  const title=line(body?.title,200),condition=realConditions.includes(body?.condition)?body.condition:'Neuf sans étiquette'
  if(title.length<3)throw new AppError('Cette annonce vendue n’a pas de titre.')
  const source=String(body?.description||'').slice(0,3000),size=line(body?.size,40),facts=soldFacts(source,size)
  const avoid=[...new Set([...(await others(db,user,body?.sale)),...(Array.isArray(body?.avoid)?body.avoid.slice(0,10).map(t=>line(t,200)):[])])]
  let full=false
  for(let turn=0;turn<2;turn++){
    let copy=null
    try{copy=await rewrite({title,description:source.slice(0,1500),category:line(body?.category,200),color:line(body?.color,60),condition,size,facts,avoid})}
    catch(error){console.warn('rival_text_failed',{status:error?.status||0});full=error?.status===429;if(full)break;continue}
    if(!copy)break
    const written=calmListingTitle(tidyListingTitle(line(copy.title,100))),text=String(copy.description||'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim().slice(0,1500)
    if(written.length<5||text.length<20)continue
    if([title,...avoid].some(t=>copiedTitle(written,t))||copiedPhrase(text,source)||inventedMeasure(written+' '+text,title+' '+source+' '+size)){console.warn('rival_text_refused');continue}
    return {title:written,description:withFacts(text,facts),condition,by:'ai'}
  }
  throw new AppError(full?'Quota gratuit de l’IA atteint : aucun titre différent de celui du concurrent. L’annonce n’est pas créée, relance-la plus tard.'
    :'L’IA n’a pas écrit de titre assez différent de celui du concurrent. L’annonce n’est pas créée, relance-la.',full?503:502)
}

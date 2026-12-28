// Bouton « Poster » de l'onglet Concurrents : préparer notre annonce pour un article qu'un concurrent a vendu.
// - le texte : une nouvelle annonce écrite par l'IA (Gemini, quota gratuit) ; sans elle, un texte simple du site ;
// - les photos : générées à partir de la photo du produit chez le fournisseur (Temu). La photo de l'annonce vendue n'est
//   jamais envoyée au générateur : une IA en décrit seulement la mise en scène (angle, fond, lumière), en mots.
// Le générateur est Muse (0,01 $ l'image) : mêmes solde et plafond du jour que les photos de robes.
import {AppError} from './dotb.js'
import {budget,dataUrl,download,generate,imageKind,museToken,MUSE_MODEL,MUSE_PRICE} from './muse-photos.js'
import {describeStaging,rewriteSoldListing} from './listing-gemini-free.js'
import {tidyListingTitle} from '../src/lib/listingSettings.js'
import {realConditions,realText} from '../src/lib/realArticles.js'
import {MUSE_SIZE} from '../src/lib/musePrompt.js'

// Seulement les photos de Vinted et de Temu : jamais une autre adresse.
const vintedPhoto=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.port&&!u.username&&/(^|\.)vinted\.net$/i.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}}
export const temuPhoto=value=>{try{const u=new URL(String(value||'').trim());return u.protocol==='https:'&&u.hostname==='img.kwcdn.com'&&!u.port&&!u.username&&/^\/product\/[A-Za-z0-9/_.-]{5,200}\.(?:jpe?g|png|webp)$/i.test(u.pathname)?u.origin+u.pathname:''}catch{return ''}}
// Un texte venu d'une IA ou de la page avant d'entrer dans une consigne : une ligne, sans signes de mise en forme.
const line=(value,max)=>String(value||'').replace(/[\u0000-\u001f<>{}[\]`*#|]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max)

export const defaultStaging='Le produit est posé sur une surface claire, dans une pièce de maison, en lumière naturelle. Il est cadré de face, entier et net.'
export const dropPrompt=staging=>[
  'Photo de petite annonce, prise au téléphone par un particulier, réaliste.',
  'L’image jointe montre le produit à vendre : reproduis exactement ce produit (même forme, mêmes couleurs, mêmes motifs, mêmes proportions, même nombre de pièces), sans rien lui ajouter ni lui retirer.',
  'Retire tout texte, logo, prix, étiquette, filigrane, cadre ou montage présent sur l’image jointe : une seule photo, sans aucun texte incrusté, sans personne et sans main.',
  'Mise en scène à suivre : '+(line(staging,500)||defaultStaging),
].join('\n')

// La mise en scène de la photo vendue, en mots. Photo illisible ou IA absente : la mise en scène simple du site.
export async function rivalStage(body,{request=fetch,describe=describeStaging}={}){
  const url=vintedPhoto(body?.photo)
  if(!url)throw new AppError('Photo de l’annonce vendue invalide.')
  const data=await download(url,request,{max:4*1024*1024})
  let staging=''
  if(data)try{staging=line(await describe({photo:dataUrl(data)}),500)}catch(error){console.warn('rival_stage_failed',{status:error?.status||0})}
  return {staging,read:!!staging}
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

// Une image, payée 0,01 $ : rien n'est demandé à Muse tant que la photo Temu, le solde et le plafond du jour ne sont pas bons.
export async function rivalPhoto(db,req,body,{request=fetch,now=Date.now()}={}){
  const url=temuPhoto(body?.temu)
  if(!url)throw new AppError('Photo Temu invalide. Colle l’adresse d’une photo du produit sur Temu : elle commence par https://img.kwcdn.com/product/.')
  const token=museToken(req)
  if(!token)throw new AppError('Muse n’est pas encore branché : la clé manque sur le serveur.',503)
  const [product,money]=await Promise.all([download(url,request,{max:8*1024*1024}),budget(db,token,{request,now})])
  if(!product)throw new AppError('La photo Temu est inaccessible pour le moment. Réessaie, ou colle l’adresse d’une autre photo du produit.',502)
  if(money.balance<MUSE_PRICE)throw new AppError('Le crédit Muse est épuisé. Recharge-le dans Vercel, puis relance.',402)
  if(money.spent+MUSE_PRICE>money.cap+1e-9)throw new AppError('Plafond du jour atteint ('+money.cap.toLocaleString('fr-FR')+' $). La génération Muse reprend demain.',429)
  const started=Date.now()
  const {image,attempt}=await generate(token,JSON.stringify({model:MUSE_MODEL,size:MUSE_SIZE,n:1,prompt:dropPrompt(body?.staging),images:[{image_url:dataUrl(product)}]}),request,'cette photo')
  const kind=imageKind(Buffer.from(image.slice(0,64),'base64'))
  if(!kind)throw new AppError('Muse a renvoyé une image illisible. Réessaie cette photo.',502)
  return {mime:'image/'+kind,base64:image,attempt,seconds:Math.round((Date.now()-started)/100)/10,spent:Math.round((money.spent+MUSE_PRICE)*1000)/1000,cap:money.cap}
}

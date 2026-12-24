import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { AppError, isId } from './dotb.js'
import { sheinProduct, sheinPhotoUrl, parsePrice } from '../src/lib/catalog.js'
import {measurementAssessment,measurementKey,reconcileCatalogMeasures} from '../src/lib/library.js'
import {mergeGalleryPhotos} from '../tools/shein-collector/photos.mjs'

export async function retryCollections(db,ids) {
  if(!Array.isArray(ids)||!ids.length||ids.length>100||!ids.every(isId))throw new AppError('Sélectionne entre 1 et 100 articles à relancer.')
  const unique=[...new Set(ids)]
  const {data:jobs,error}=await db.from('catalog_collection_jobs').select('id,status,reference_key,input,expected_sku,expected_supplier_id').in('id',unique)
  if(error)throw error
  if(jobs.length!==unique.length)throw new AppError('Une demande sélectionnée est introuvable. Actualise la liste.',404)
  const refs=jobs.filter(j=>['blocked','failed'].includes(j.status)).map(({reference_key,input,expected_sku,expected_supplier_id})=>({reference_key,input,expected_sku,expected_supplier_id}))
  if(!refs.length)return {queued:0}
  // One transaction for the whole selection; the existing queue deduplicates active requests.
  const result=await db.rpc('enqueue_catalog_collection',{p_refs:refs})
  if(result.error)throw result.error
  return {queued:result.data}
}

export const tokenHash = value => createHash('sha256').update(value).digest('hex')
export function newCollectorToken() {
  const id = randomUUID(), token = `svpc_${id}.${randomBytes(32).toString('base64url')}`
  return { id, token, token_hash: tokenHash(token) }
}
export function readCollectorToken(value) {
  const match = typeof value === 'string' && value.match(/^Bearer (svpc_([0-9a-f-]{36})\.[A-Za-z0-9_-]{43})$/)
  return match && isId(match[2]) ? { token: match[1], id: match[2] } : null
}
export function sameToken(token, hash) {
  return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) && timingSafeEqual(Buffer.from(tokenHash(token),'hex'), Buffer.from(hash,'hex'))
}
export async function authorizeCollector(req) {
  const parsed = readCollectorToken(req.headers.authorization)
  if (!parsed) throw new AppError('Association du PC invalide. Associez à nouveau ce PC depuis le site.',401)
  const url = process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new AppError('La connexion au serveur reste à configurer.',503)
  const db = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
  const {data:device,error} = await db.from('catalog_collectors').select('*').eq('id',parsed.id).maybeSingle()
  if (error) throw error
  if (!device || device.revoked_at || Date.parse(device.expires_at)<Date.now() || !sameToken(parsed.token,device.token_hash)) throw new AppError('Ce PC n’est plus autorisé. Associez-le à nouveau depuis le site.',401)
  const {data:owner,error:ownerError} = await db.from('profiles').select('role').eq('id',device.created_by).maybeSingle()
  if (ownerError) throw ownerError
  if (owner?.role !== 'admin') throw new AppError('Le compte ayant associé ce PC n’est plus administrateur.',403)
  return {db,device}
}

// L'association d'un PC dure 90 jours. Un robot qui donne signe de vie la prolonge : sans cela il s'arrêtait un matin, sans explication.
export function seenPatch(device,now=Date.now()){
  const day=86400000
  return {last_seen_at:new Date(now).toISOString(),...(Date.parse(device.expires_at)-now<60*day&&{expires_at:new Date(now+90*day).toISOString()})}
}
export async function resumeOpenCollection(db,device,job) {
  if(!device.enabled)throw new AppError('Ce PC est en pause. Reprends la récupération sur le site.',409)
  const {data,error}=await db.from('catalog_collection_jobs').update({status:'running',lease:randomUUID(),
    lease_expires_at:new Date(Date.now()+180000).toISOString(),finished_at:null,message:null})
    .eq('id',job.id).eq('collector_id',device.id).eq('lease',job.lease).eq('status','blocked').select('*').maybeSingle()
  if(error?.code==='23505'||!error&&!data)throw new AppError('Cette fiche a déjà été relancée ou retirée du suivi. Actualise le site.',409)
  if(error)throw error
  return data
}
const clean = (value,max,name) => {
  if (value == null) return ''
  if (typeof value !== 'string' || value.length > max) throw new AppError(`${name} invalide.`)
  return value.trim()
}
function collectedSize(input) {
  const size=clean(input?.size,80,'Taille')
  const availability=['available','unavailable'].includes(input?.availability)?input.availability:'unknown'
  const result={size,availability}
  if(input?.price_checked===true)result.price_checked=true
  const quote=input?.quote
  if(quote&&availability==='available'&&quote.size===size&&quote.currency==='EUR'&&typeof quote.display==='string'&&/€|EUR/i.test(quote.display)){
    const price=parsePrice(quote.price)
    if(Number.isFinite(price)&&price===parsePrice(quote.display))Object.assign(result,{price,currency:'EUR'})
  }
  if(Array.isArray(input?.measures)){
    const measures=input.measures.slice(0,32).filter(m=>typeof m?.name==='string'&&m.name.trim()&&m.name.length<=100&&typeof m.value==='string'&&
      /^\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?\s+(?:cm|in)$/.test(m.value)).map(m=>({name:m.name.trim(),value:m.value}))
    if(measures.length)result.measures=measures
  }
  return result
}
// A legacy extension can still report availability. Keep earlier verified measurements and
// dated quotes for the same product, colour and size when that client did not read them.
export function preserveSizeReadings(result,prior){
  if(!result.color||!prior||prior.supplier_sku?.toLowerCase()!==result.supplier_sku.toLowerCase()||prior.color!==result.color)return result
  const safePrior=reconcileCatalogMeasures(prior)
  const sizes=result.sizes.map(row=>{
    const previous=safePrior.sizes?.find(p=>p.size===row.size)
    if(!previous)return row
    const saved={...row}
    if(!saved.measures?.length){
      const fresh=measurementAssessment(result,row.size)
      const observed=new Set([...fresh.measures,...fresh.conflicts].map(m=>measurementKey(m.name)))
      const retained=(previous.measures||[]).filter(m=>!observed.has(measurementKey(m.name)))
      const held=(previous.unconfirmed_measures||[]).filter(m=>!observed.has(measurementKey(m.name)))
      if(retained.length)saved.measures=retained
      if(held.length)saved.unconfirmed_measures=held
    }
    const sameQuote=(!previous.quote_sku||previous.quote_sku.toLowerCase()===result.supplier_sku.toLowerCase())&&
      (!previous.quote_color||previous.quote_color===result.color)&&(prior.price_scope!=='variant'||!!previous.quote_color)
    if(sameQuote&&!row.price_checked&&row.price==null&&row.availability!=='unavailable'&&previous.currency==='EUR'&&previous.price>0&&previous.price_observed_at){
      Object.assign(saved,{price_checked:true,price:previous.price,currency:'EUR',price_observed_at:previous.price_observed_at})
    }
    return saved
  })
  return {...result,sizes}
}
export function preserveGallery(result,prior){
  if(!prior||prior.supplier_sku?.toLowerCase()!==result.supplier_sku.toLowerCase()||
    (prior.color&&result.color&&prior.color!==result.color))return result
  const existing=mergeGalleryPhotos([prior.photo_url],prior.photos)
  const combined=mergeGalleryPhotos(result.photos,existing)
  const subset=result.photos.length<existing.length&&combined.length===existing.length
  return {...result,photos:subset?mergeGalleryPhotos(existing,result.photos):combined}
}
export function validateCollection(body,job,now=Date.now()) {
  if (!body || typeof body!=='object' || JSON.stringify({...body,photos:undefined}).length>100000 ||
    JSON.stringify(body.photos||[]).length>1000000) throw new AppError('Fiche récupérée trop volumineuse.')
  const product=sheinProduct(body.supplier_url)
  if(body.selected_size)throw new AppError('Une taille est sélectionnée. Utilise un relevé de variante ou désélectionne-la pour comparer le prix de fiche.',409)
  if (!product || job.expected_supplier_id && product.supplier_id!==job.expected_supplier_id) throw new AppError('La page récupérée ne correspond pas au produit attendu.',409)
  const sku=clean(body.supplier_sku,200,'SKU'), title=clean(body.title,500,'Nom')
  if (!sku || !title || job.expected_sku && sku.toLowerCase()!==job.expected_sku.toLowerCase()) throw new AppError('Le SKU de la fiche Shein ne correspond pas au SKU demandé.',409)
  const at=Date.parse(body.observed_at)
  if (!Number.isFinite(at) || at>now+60000 || at<now-15*60000) throw new AppError('La récupération a expiré. Vérifiez à nouveau le produit.',409)
  const price=parsePrice(body.price), shown=parsePrice(body.price_text)
  if (body.currency!=='EUR' || price==null || Number.isNaN(price) || price!==shown || !/€|EUR/i.test(body.price_text||'')) throw new AppError('Le prix affiché en euros n’a pas pu être confirmé. La fiche reste à vérifier.',409)
  const color=clean(body.color,100,'Couleur')
  const missingColor=body.color===''&&body.color_status==='unavailable'&&Boolean(job.expected_sku||job.expected_supplier_id)
  if (!color&&!missingColor) throw new AppError('La couleur de la fiche est illisible. La comparaison de prix reste suspendue.',409)
  const images=mergeGalleryPhotos((Array.isArray(body.photos)?body.photos:[]).map(sheinPhotoUrl).filter(Boolean))
  const sizes=(Array.isArray(body.sizes)?body.sizes:[]).slice(0,50).map(collectedSize).filter(s=>s.size)
  for(const size of sizes)if(size.price!=null)size.price_observed_at=new Date(at).toISOString()
  const details=(Array.isArray(body.details)?body.details:[]).slice(0,50).map(row=>({name:clean(row.name,100,'Détail'),value:clean(row.value,1000,'Valeur')}))
  return {...product,supplier_sku:sku,title,price,currency:'EUR',color,photos:images,sizes,details,
    description:clean(body.description,20000,'Description'),observed_at:new Date(at).toISOString(),price_scope:'product',
    note:color?'Prix affiché sur la fiche pour cette couleur, avant sélection de taille et hors coupons du panier.':
      'Prix affiché avant sélection de taille, hors coupons du panier. Couleur non renseignée.'}
}

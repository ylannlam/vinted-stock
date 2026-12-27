import {dayInputs,accountDay,todayInParis,dayOrderPrefix} from './preparation-day.js'
import {pages,allocationSlot,replacementId,activePreparationRows} from './preparation-eligibility.js'
import {markPicked,markStock} from './hand-picked.js'
export {allocationSlot} from './preparation-eligibility.js'
import {AppError,isId} from './dotb.js'
import {remote,ScalencyError} from './scalency-api.js'
import {dailyCapacities} from './scalency-cadence.js'
import {readAccountHealth,readStoredHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {variantForSize,productCategory,CATEGORIES,letterSize} from '../src/lib/library.js'
import {byPerformance,ensurePerformance,attachPerformance} from './allocation-performance.js'
import {allocationCatalog,allocationProducts,noPriceFilters,priceReason,policyReason,usableSizes} from './catalog-allocation-filters.js'
import {readParts} from './paged-read.js'
import {notifyCollector} from './collector-wake.js'
import {parisToUtc} from '../src/lib/publicationPlan.js'
import {sheinProduct} from '../src/lib/catalog.js'

const check=result=>{if(result.error)throw result.error;return result.data}
const normalize=value=>String(value||'').trim().toLowerCase()
// One dress (same catalogue article or same SKU) goes to two accounts at most per day in the same size, plus one
// more account in a different size: three in all, Paris time.
// spread: article key → accounts that received it today, with the size given (every distribution of the day, this run included).
export const dailySizeLimit=2,dailyAccountLimit=3
const spreadKeys=(id,sku)=>[id&&'p:'+id,normalize(sku)&&'s:'+normalize(sku)].filter(Boolean)
export function noteSpread(spread,{account,product_id,sku,size_label}){
  if(!spread||!account)return
  for(const key of spreadKeys(product_id,sku)){const given=spread.get(key)||new Map();given.set(account,size_label||'');spread.set(key,given)}
}
// « L », « 40/42 (L) » and « 40 » may name the same size of a fiche: the fiche decides, then the letter.
// An unknown size counts as the same one, so a missing label never lets a dress through.
function sameGivenSize(product,a,b){
  if(!a||!b)return true
  const sizes=usableSizes(product),x=variantForSize({sizes},a),y=variantForSize({sizes},b)
  if(x&&y)return x===y
  return (letterSize(a)||normalize(a))===(letterSize(b)||normalize(b))
}
// The reason why the dress cannot go to one more account today, or null.
export function spreadFull(spread,account,product,size){
  if(!spread)return null
  const others=new Map()
  for(const key of spreadKeys(product.id,product.supplier_sku))for(const [a,given] of spread.get(key)||[])if(a!==account)others.set(a,given)
  if(others.size>=dailyAccountLimit)return 'Déjà sur '+dailyAccountLimit+' comptes aujourd’hui.'
  if([...others.values()].filter(given=>sameGivenSize(product,given,size)).length>=dailySizeLimit)return 'Déjà sur '+dailySizeLimit+' comptes en '+size+' aujourd’hui.'
  return null
}
export async function dailySpread(db,day=todayInParis()){
  const since=new Date(parisToUtc(day,0)).toISOString()
  const rows=await pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label').gte('created_at',since).order('id'))
  const spread=new Map()
  for(const row of rows)noteSpread(spread,row)
  return spread
}
const prefix=dayOrderPrefix
const activeJobs=['queued','pending','waiting','scheduled','planned','running','sent','retry']



// Articles removed by hand from an account: never offered to it again.
const rejectedPrefix='allocation-rejected:'
export const rejectedKey=(account,product)=>rejectedPrefix+account+':'+product
export async function rememberRejected(db,account,task){
  check(await db.from('scalency_settings').upsert({id:rejectedKey(account,task.product_id),value:{account,product_id:task.product_id,sku:task.sku,at:new Date().toISOString()}},{onConflict:'id'}))
}
export async function forgetRejected(db,account,task){
  check(await db.from('scalency_settings').delete().eq('id',rejectedKey(account,task.product_id)))
}
// Vinted listings change outside this site (manual posts, Scalency, other tools). Before any choice the local
// copy is refreshed from Scalency when it is older than 10 minutes. The time is kept in the database so every
// server instance shares it, and the distribution screen starts the read in the background when it opens.
// Reading every account takes a minute or more: a click only waits for the accounts it distributes to.
const listingFreshness=600000,listingMarker='listings-refreshed-at'
const listingsReading=new Map()
// The base links the listings to the stock after each save: several accounts are saved one after the other.
let listingsSaving=Promise.resolve()
// Listings the local copy still counts on Vinted although this complete read did not return them: Scalency no longer
// lists them (deleted there, or unknown since the change of base). Each one is read by its number, a few per reading:
// its real status is saved, and a listing Scalency no longer knows is noted deleted. Otherwise it blocks its dress on
// the account for ever. Never a guess, and a failure here never fails the reading. Only a listing no reading has
// returned for a day is checked (one the list omits but Scalency still knows is asked again once a day, not at every
// reading), and the whole check is short: it runs inside a click.
const settleLimit=6,settleAfter=86400000,settleBudget=12000
async function settleMissing(db,started,account,rows,save){
  const accounts=account?[account]:[...new Set(rows.map(r=>String(r.account_id||'')).filter(Boolean))]
  if(!accounts.length)return
  const stale=new Date(Date.parse(started)-settleAfter).toISOString(),until=Date.now()+settleBudget
  const missing=check(await db.from('scalency_records').select('account,remote_id,payload').eq('kind','items').in('account',accounts)
    .lt('seen_at',stale).neq('payload->>status','deleted').order('seen_at').limit(settleLimit))
  const found=[]
  for(const row of missing){
    if(!/^\d{1,30}$/.test(row.remote_id))continue
    if(Date.now()>until)break
    try{
      const item=await remote('items/'+row.remote_id,{query:{account_id:row.account},timeoutMs:8000})
      if(String(item?.id)===row.remote_id&&String(item.account_id)===row.account)found.push(item)
    }catch(error){
      // Limit reached or outage: the rest waits for the next reading.
      if(!(error instanceof ScalencyError)||error.status!==404||error.code!=='introuvable')break
      check(await db.from('scalency_records').update({payload:{...row.payload,status:'deleted',deleted_at:started},seen_at:new Date().toISOString()})
        .eq('kind','items').eq('account',row.account).eq('remote_id',row.remote_id).lt('seen_at',stale))
    }
  }
  if(found.length)await save(db,'items',found)
}
async function readListings(db,account){
  const {saveRecords}=await import('./scalency-workspace.js')
  const rows=[],started=new Date().toISOString()
  let cursor=null,count=0
  do{
    const page=await remote('items',{query:{limit:100,cursor,...(account?{account_id:account}:{})},timeoutMs:account?20000:45000})
    if(!Array.isArray(page.data)||(page.has_more&&(!page.next_cursor||page.next_cursor===cursor)))throw Error('incomplete')
    // An answer that ignores the account would be taken for the whole of its listings.
    if(account&&page.data.some(r=>String(r.account_id)!==account))throw Error('incomplete')
    rows.push(...page.data)
    cursor=page.has_more?page.next_cursor:null
  }while(cursor&&++count<100)
  if(cursor)throw Error('incomplete')
  const saved=listingsSaving.then(()=>saveRecords(db,'items',rows))
  listingsSaving=saved.catch(()=>{})
  await saved
  // The start time counts: a listing posted during the read is caught by the next one.
  check(await db.from('scalency_settings').upsert({id:account?listingMarker+':'+account:listingMarker,value:{at:started,count:rows.length}},{onConflict:'id'}))
  await settleMissing(db,started,account,rows,saveRecords).catch(()=>{})
}
export async function refreshListings(db,account=null){
  if(!process.env.SCALENCY_API_KEY)return
  const markers=check(await db.from('scalency_settings').select('value').in('id',[listingMarker,...(account?[listingMarker+':'+account]:[])]))
  if(markers.some(m=>Date.now()-Date.parse(m.value?.at)<listingFreshness))return
  const key=account||''
  if(!listingsReading.has(key))listingsReading.set(key,readListings(db,account).finally(()=>listingsReading.delete(key)))
  try{await listingsReading.get(key)}
  catch{throw new AppError('Scalency ne répond pas : impossible de vérifier les annonces déjà en ligne sur les comptes. Réessaie dans une minute.',503)}
}
// Opening the distribution screen: read in advance, errors are reported at the click.
export async function warmListings(db,user=null){
  // En même temps : si un compte est en « stock seulement », les fiches du rayon jamais lues partent au robot SHEIN.
  const waking=wakeStockReads(db,user)
  const ready=await listingSource.refresh(db).then(()=>true,()=>false),reading=await waking
  return {ready,...(reading?{reading}:{})}
}
// Ouvrir la répartition suffit : pas besoin d'attendre un clic sur Répartir pour que le robot lise un lien ajouté au Stock.
export async function wakeStockReads(db,user=null){
  try{
    const on=check(await db.from('scalency_settings').select('id').like('id',accountStockKey('')+'%').eq('value->>only','true').limit(1))
    if(!on.length)return 0
    return (await stockFiches(db,{products:[],filters:noPriceFilters},await stockShelf(db),{user:user?.id||null,request:true,load:false})).requested
  }catch(error){console.error('stock_read_request_failed',{code:error?.code||null});return 0}
}
// Tests replace the Scalency read.
export const listingSource={refresh:refreshListings}

const settleDelay=48*3600e3
const settled=(at,now=Date.now())=>!!at&&now-Date.parse(at)>settleDelay
export async function priorWork(db,account){
  await listingSource.refresh(db,account)
  const results=await Promise.all([
    // "_" and "%" are wildcards for LIKE: the account is checked exactly on the stored value.
    pages(()=>db.from('scalency_settings').select('value').like('id',rejectedPrefix+'%').eq('value->>account',account).order('id')).then(rows=>rows.map(r=>r.value)),
    // history: work finished more than two days ago (photos deposited, listing published). It no longer blocks a dress
    // sold on this account. Recent work still blocks: the local list of listings can lag behind a fresh publication.
    pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label,submitted_at').eq('account',account).order('id'))
      .then(rows=>rows.map(r=>settled(r.submitted_at)?{...r,history:true}:r)),
    // A private Vinted draft (vinted_draft) can still be published: it keeps blocking.
    pages(()=>db.from('listing_drafts').select('catalog_product_id,sku:fields->>sku,state,published_at,updated_at').eq('fields->>account_id',account).order('id'))
      .then(rows=>rows.map(r=>r.state==='published'&&settled(r.published_at||r.updated_at)?{...r,history:true}:r)),
    // Every listing still on the account blocks its article, hidden or paused included. Only a sale or a deletion frees it.
    pages(()=>db.from('scalency_catalog_inventory').select('product_id,sku:resolved_sku').eq('account',account).neq('payload->>status','deleted').eq('payload->>sold','false').order('remote_id')),
    pages(()=>db.from('scalency_records').select('sku:payload->refs->>sku').eq('kind','jobs').eq('account',account).eq('payload->>type','publish').in('payload->>status',activeJobs).order('remote_id')),
    pages(()=>db.from('scalency_lot_entries').select('sku,status,next_attempt,lot:scalency_publication_lots!inner(account)').eq('lot.account',account).neq('status','failed').order('id'))
      .then(rows=>rows.map(r=>['queued','uncertain','stopped'].includes(r.status)&&settled(r.next_attempt)?{...r,history:true}:r)),
    // Sold on this account: the same dress goes back on it, first in the next distribution.
    pages(()=>db.from('scalency_catalog_inventory').select('product_id,sku:resolved_sku').eq('account',account).eq('payload->>sold','true').order('remote_id'))
      .then(rows=>rows.map(r=>({...r,resold:true}))),
    // Removed from Vinted without a sale: its finished history no longer blocks the dress. Another listing of it still does.
    pages(()=>db.from('scalency_catalog_inventory').select('product_id,sku:resolved_sku').eq('account',account).eq('payload->>status','deleted').eq('payload->>sold','false').order('remote_id'))
      .then(rows=>rows.map(r=>({...r,gone:true}))),
  ])
  return results.flat()
}

export const allocationOrders=['oldest','newest','sold','performance']
// The categories fixed on an account ("only dresses", or "dresses and trousers") are kept from one day to the next and win over those of the run.
export const accountCategoryKey=account=>'listing-category:'+account
export async function accountCategory(db,account){
  return check(await db.from('scalency_settings').select('value').eq('id',accountCategoryKey(account)).maybeSingle())?.value?.category||null
}
export async function saveAccountCategory(db,body){
  const {account,category}=body||{}
  if(typeof account!=='string'||!account.trim()||account.length>150)throw new AppError('Compte invalide.')
  // Clearing the restriction must be explicit (null or ""): a missing field never removes it.
  if(category===undefined)throw new AppError('Choisis une catégorie, ou « Toutes ».')
  const choice=categoryChoice(category)
  await requireWorkspaceAccount(db,account)
  if(choice)check(await db.from('scalency_settings').upsert({id:accountCategoryKey(account),value:{category:choice}},{onConflict:'id'}))
  else check(await db.from('scalency_settings').delete().eq('id',accountCategoryKey(account)))
  return {account,category:choice}
}
// One category (text, as before) or several (deduplicated, sorted list); null when none.
export function categoryChoice(raw){
  const given=raw==null||raw===''?[]:Array.isArray(raw)?raw:[raw]
  if(given.length>50||!given.every(c=>typeof c==='string'&&CATEGORIES.some(([id])=>id===c)))throw new AppError('Catégorie inconnue.')
  const list=[...new Set(given)].sort()
  return list.length>1?list:list[0]||null
}
export function accountScope(scope,category,stockOnly=false){
  if(!category&&!stockOnly)return scope
  return {...(scope||{}),...(category?{category}:{}),...(stockOnly?{stock:true}:{}),order:scope?.order||'oldest'}
}
// « Stock seulement » : le compte ne reçoit que les robes rangées dans l'onglet Stock, chacune dans la taille de la pièce
// en rayon. La taille du compte ne compte pas : il n'en a pas besoin, « Stock » la remplace dans ses demandes.
export const stockSize='Stock'
// Gardé d'un jour à l'autre, comme les catégories du compte. Les robes choisies à la main n'en tiennent pas compte.
export const accountStockKey=account=>'listing-stock:'+account
export async function accountStockOnly(db,account){
  return check(await db.from('scalency_settings').select('value').eq('id',accountStockKey(account)).maybeSingle())?.value?.only===true
}
export async function saveAccountStock(db,body,user=null){
  const {account,only}=body||{}
  if(typeof account!=='string'||!account.trim()||account.length>150)throw new AppError('Compte invalide.')
  if(typeof only!=='boolean')throw new AppError('Choisis « stock seulement » ou « tout le catalogue ».')
  await requireWorkspaceAccount(db,account)
  let reading=0
  if(only){
    check(await db.from('scalency_settings').upsert({id:accountStockKey(account),value:{only:true}},{onConflict:'id'}))
    // Les fiches du rayon que le robot SHEIN n'a jamais lues partent tout de suite : elles seront prêtes à la répartition.
    // Un échec ici ne défait pas le réglage : la répartition les redemandera.
    reading=await stockShelf(db).then(shelf=>stockFiches(db,{products:[],filters:noPriceFilters},shelf,{user:user?.id||null,request:true,load:false}))
      .then(found=>found.requested,error=>{console.error('stock_read_request_failed',{code:error?.code||null});return 0})
  }
  else check(await db.from('scalency_settings').delete().eq('id',accountStockKey(account)))
  return {account,stock_only:only,...(reading?{reading}:{})}
}
// Le rayon. held : numéro de fiche SHEIN → tailles détenues. links : le lien de chaque fiche. labels : où trouver la pièce
// (emplacement · taille). loose : les pièces qu'on ne peut pas reconnaître, sans lien d'article ou avec un lien qui ne mène pas à une fiche.
export async function stockShelf(db){
  const rows=await pages(()=>db.from('items').select('id,size,shein_url,emplacement').is('deleted_at',null).eq('status','en_stock').order('id'))
  const held=new Map(),links=new Map(),labels=new Map(),loose=[]
  for(const row of rows){
    const fiche=sheinProduct(row.shein_url),size=String(row.size||'').trim(),label=[String(row.emplacement||'').trim(),size].filter(Boolean).join(' · ')
    if(!fiche){loose.push({label,linked:!!String(row.shein_url||'').trim()});continue}
    held.set(fiche.supplier_id,[...(held.get(fiche.supplier_id)||[]),size])
    if(!links.has(fiche.supplier_id)){links.set(fiche.supplier_id,fiche.supplier_url);labels.set(fiche.supplier_id,label)}
  }
  return {held,links,labels,loose}
}
export const stockPieces=async db=>(await stockShelf(db)).held
// Les fiches du rayon absentes du Catalogue. Elles ne vont qu'aux comptes « stock seulement » : le Catalogue des autres comptes
// ne change pas. Une fiche que le robot SHEIN n'a pas encore lue lui est demandée (request), au plus une fois toutes les six
// heures, sans entrer au Catalogue. skipped / reasons : ce qui manque, affiché avec le résultat de la répartition.
// load : false quand seule la demande de lecture compte (réglage du compte).
const stockReadDelay=6*3600000
export async function stockFiches(db,catalog,shelf,{user=null,request=false,load=true}={}){
  const skipped={},reasons={}
  function note(reason,sku,detail){
    skipped[reason]=(skipped[reason]||0)+1
    const group=reasons[reason]||=[]
    if(group.length<50)group.push({sku,product_id:null,title:'',detail})
  }
  for(const piece of shelf.loose)note('stock_link',piece.label||'Pièce sans emplacement',piece.linked?'Ce lien ne mène pas à une fiche : colle le lien de la page de la robe sur SHEIN.':'Aucun lien SHEIN sur cette pièce.')
  const known=new Set(catalog.products.map(p=>String(p.supplier_id||'')))
  const outside=[...shelf.held.keys()].filter(fiche=>!known.has(fiche))
  if(!outside.length)return {products:[],skipped,reasons,requested:0}
  const rows=(await readParts(outside,async part=>check(await db.from('catalog_products').select('id,supplier_id,supplier_sku').in('supplier_id',part)))).flat()
  // Une fiche sans SKU n'a pas été lue jusqu'au bout : elle est redemandée comme une fiche inconnue.
  const read=rows.filter(r=>String(r.supplier_sku||'').trim())
  const products=load&&read.length?await allocationProducts(db,read.map(r=>r.id),catalog.filters,{sold:true}):[]
  if(products.length&&catalog.scored)await attachPerformance(db,products)
  const done=new Set(read.map(r=>String(r.supplier_id))),unread=outside.filter(fiche=>!done.has(fiche))
  let requested=0
  if(unread.length){
    const jobs=(await readParts(unread,async part=>check(await db.from('catalog_collection_jobs').select('expected_supplier_id,status,message,created_at')
      .in('expected_supplier_id',part).order('created_at',{ascending:false}).limit(500)))).flat()
    const latest=new Map()
    for(const job of jobs)if(!latest.has(job.expected_supplier_id))latest.set(job.expected_supplier_id,job)
    const busy=job=>['queued','running'].includes(job?.status),recent=job=>!!job&&Date.now()-Date.parse(job.created_at)<stockReadDelay
    const ask=request?unread.filter(fiche=>!busy(latest.get(fiche))&&!recent(latest.get(fiche))).slice(0,100):[]
    let asked=new Set()
    // Un échec de la demande n'arrête jamais la répartition.
    if(ask.length)try{
      check(await db.rpc('library_add_references',{p_source:'manual',p_user:user,p_refs:ask.map(fiche=>({reference_key:'product:'+fiche,input:shelf.links.get(fiche),expected_supplier_id:fiche,expected_sku:null}))}))
      asked=new Set(ask);requested=ask.length
      await notifyCollector(db)
    }catch(error){console.error('stock_read_request_failed',{code:error?.code||null})}
    for(const fiche of unread){
      const job=latest.get(fiche),where=shelf.labels.get(fiche)||'fiche '+fiche
      if(asked.has(fiche))note('stock_reading',where,'Lecture demandée au robot SHEIN.')
      else if(busy(job))note('stock_reading',where,'Le robot SHEIN la lit.')
      else if(['failed','blocked'].includes(job?.status))note('stock_unread',where,job.message||'Dernière lecture SHEIN en échec.')
      else note('stock_reading',where,'À lire par le robot SHEIN.')
    }
  }
  return {products,skipped,reasons,requested}
}
const sameSize=(a,b)=>{const x=normalize(a),y=normalize(b);return !!x&&(x===y||(!!letterSize(a)&&letterSize(a)===letterSize(b)))}
// undefined : pas en rayon. '' : en rayon, mais aucune pièce n'a sa taille notée. Sinon la taille dans laquelle la robe part
// (deux pièces de tailles différentes : celle demandée si elle y est, sinon la première).
export function stockSizeOf(stock,product,size){
  const sizes=stock?.get(String(product.supplier_id||''))
  const found=sizes&&(sizes.find(s=>sameSize(s,size))||sizes.find(s=>s.trim())||'').trim()
  // « l » noté à la main dans le Stock s'écrit « L » sur l'annonce.
  return found&&/^[a-z0-9]{1,4}$/i.test(found)?found.toUpperCase():found
}
export function allocationScope(raw){
  if(raw==null)return null
  if(typeof raw!=='object'||Array.isArray(raw))throw new AppError('Sélection de répartition invalide.')
  const category=categoryChoice(raw.category),order=raw.order||'oldest'
  if(!allocationOrders.includes(order))throw new AppError('Ordre de répartition inconnu.')
  const ids=raw.product_ids==null?null:raw.product_ids
  if(ids&&(!Array.isArray(ids)||!ids.length||ids.length>500||!ids.every(isId)))throw new AppError('Sélection d’articles invalide (1 à 500).')
  if(!category&&!ids&&order==='oldest')return null
  return {...(category?{category}:{}),...(ids?{product_ids:[...new Set(ids)].sort()}:{}),order}
}
const byDate=(a,b)=>String(a.product.created_at).localeCompare(String(b.product.created_at))||a.product.id.localeCompare(b.product.id)
const orderings={oldest:byDate,newest:(a,b)=>-byDate(a,b),sold:(a,b)=>Number(!!b.product.sold)-Number(!!a.product.sold)||byDate(a,b),performance:byPerformance(byDate)}

// « 48 (2XL) » is the account's XXL: the account size is kept, never Shein's spelling.
function givenSize(variant,size){
  const literal=String(variant?.size||size).trim(),key=size.toUpperCase()
  const simple=(literal.toUpperCase().split(/[^A-Z0-9]+/).includes(key)&&(!/^\d+$/.test(key)||!/(US|UK|IT|DE)/i.test(literal)))
    ||(!!letterSize(key)&&letterSize(literal)===letterSize(key))
  return simple?size:literal
}
// plan: the exact articles shown in the preview, in their order. Validation then gives what was previewed, or less if one became ineligible.
export function allocationPool(products,previous,size,filters=noPriceFilters,{scope=null,plan=null,policy=null,taken=null,spread=null,account=null,stock=null}={}){
  // A dress sold on this account comes back: its finished history no longer blocks it, only what is still
  // live (listing online, publication or preparation in progress) or a refusal does.
  // A sale linked to a catalog article frees that article only, never another one sharing its SKU; a sale known
  // only by its SKU frees the articles carrying that SKU.
  const resold=new Set(),resoldSkus=new Set(),soldSkus=new Set(),gone=new Set(),goneSkus=new Set(),anyGone=new Set()
  // Same rule for a removed listing as for a sold one, without the priority.
  for(const p of previous)if(p.gone){
    if(normalize(p.sku))anyGone.add(normalize(p.sku))
    if(p.product_id)gone.add(p.product_id);else if(normalize(p.sku))goneSkus.add(normalize(p.sku))
  }
  for(const p of previous)if(p.resold){
    if(normalize(p.sku))soldSkus.add(normalize(p.sku))
    if(p.product_id)resold.add(p.product_id);else if(normalize(p.sku))resoldSkus.add(normalize(p.sku))
  }
  const isResold=product=>resold.has(product.id)||resoldSkus.has(normalize(product.supplier_sku))
  const freed=p=>{const id=p.product_id||p.catalog_product_id;const sku=normalize(p.sku);return id?gone.has(id)||goneSkus.has(sku)||resold.has(id)||resoldSkus.has(sku):soldSkus.has(sku)||anyGone.has(sku)}
  const blocking=previous.filter(p=>!p.resold&&!p.gone&&!(p.history&&freed(p)))
  const usedProducts=new Set(blocking.map(p=>p.product_id||p.catalog_product_id).filter(Boolean))
  const usedSkus=new Set(blocking.map(p=>normalize(p.sku)).filter(Boolean))
  // The scope decides what is examined (and explained); the plan only narrows what is finally given.
  const wanted=scope?.product_ids?new Set(scope.product_ids):null
  const categories=scope?.category?[].concat(scope.category):null
  const pool=[],skipped={},reasons={},recheck=[]
  function skip(reason,p,detail){
    skipped[reason]=(skipped[reason]||0)+1
    const group=reasons[reason]||=[]
    if(group.length<50)group.push({sku:p.supplier_sku||p.supplier_id,product_id:p.id,title:p.title||'',...(detail?{detail}:{})})
  }
  // Resold dresses are examined first, so a twin sharing their SKU never takes their place.
  for(const p of resold.size||resoldSkus.size?[...products].sort((x,y)=>isResold(y)-isResold(x)):products){
    if(wanted&&!wanted.has(p.id))continue
    if(categories&&!categories.includes(productCategory(p)))continue
    // Compte « stock seulement » : sans la liste du rayon, rien n'est donné (jamais tout le catalogue par défaut).
    let own=size
    if(scope?.stock){
      own=stockSizeOf(stock,p,size)
      if(own===undefined)continue
      if(!own){skip('stock_size',p,'Note la taille de la pièce dans l’onglet Stock.');continue}
    }
    const sku=normalize(p.supplier_sku)
    if(!sku){if(scope?.stock)skip('stock_unread',p,p.collection_message||'Fiche SHEIN pas encore lue.');else skip('identity',p);continue}
    if(usedProducts.has(p.id)||usedSkus.has(sku)){skip('already',p);continue}
    const full=spreadFull(spread,account,p,own)
    if(full){skip('daily',p,full);continue}
    const variant=variantForSize({sizes:usableSizes(p)},own)
    const blocked=policyReason(p,variant,policy)
    if(scope?.stock){
      // La pièce est en rayon : ni la rupture ni le prix chez SHEIN ne la retiennent. Seule une exclusion posée à la main compte.
      if(blocked?.reason==='excluded'){skip('excluded',p,blocked.detail);continue}
    }else{
      if((p.sizes?.length&&!variant)||variant?.availability==='unavailable'){skip('size',p);continue}
      const reason=priceReason(p,variant,filters)
      if(reason){skip(reason,p);continue}
      if(blocked){
        skip(blocked.reason,p,blocked.detail)
        // recheck: nothing proves the refusal (prices too old to compare). The run asks the robot to read the fiche again.
        if(blocked.recheck)recheck.push(p)
        continue
      }
    }
    pool.push({product:p,size:givenSize(variant,own)})
    usedProducts.add(p.id);usedSkus.add(sku)
  }
  // The old deposited preparation of a resold dress holds its place (one per account and article): it is replaced.
  for(const item of pool)if(isResold(item.product)||gone.has(item.product.id)||goneSkus.has(normalize(item.product.supplier_sku))){
    const sku=normalize(item.product.supplier_sku)
    const stale=previous.filter(p=>p.history&&p.submitted_at&&p.id&&(p.product_id===item.product.id||normalize(p.sku)===sku)).map(p=>p.id)
    if(stale.length)item.stale=stale
  }
  if(plan){
    const rank=new Map(plan.map((id,i)=>[id,i]))
    const kept=pool.filter(item=>rank.has(item.product.id)).sort((a,b)=>rank.get(a.product.id)-rank.get(b.product.id))
    return {pool:kept,skipped,reasons,recheck}
  }
  const order=orderings[scope?.order]||byDate
  // Within one run, articles already handed to another account go last: each account starts with different ones.
  const shared=item=>taken?.get(item.product.id)||0
  const again=item=>Number(isResold(item.product))
  pool.sort((a,b)=>again(b)-again(a)||shared(a)-shared(b)||order(a,b))
  return {pool,skipped,reasons,recheck}
}
// A dress set aside on prices too old to be compared is read again by the SHEIN robot: at most once per fiche in a run
// and per ten minutes overall, in one request for the whole account. A failure never stops the distribution.
export async function rereadStale(db,catalog,products,user){
  const seen=catalog.rechecked||=new Set()
  const wanted=products.filter(p=>/^\d+$/.test(p.supplier_id||'')&&!seen.has(p.id)).slice(0,100)
  if(!wanted.length)return 0
  for(const p of wanted)seen.add(p.id)
  const key=p=>'product:'+p.supplier_id
  try{
    const recent=new Set(check(await db.from('catalog_collection_jobs').select('reference_key').in('reference_key',wanted.map(key))
      .gte('manual_requested_at',new Date(Date.now()-600000).toISOString())).map(j=>j.reference_key))
    const refs=wanted.filter(p=>!recent.has(key(p))).map(p=>({reference_key:key(p),expected_supplier_id:p.supplier_id,expected_sku:p.supplier_sku,
      input:p.supplier_url||'https://fr.shein.com/product-p-'+p.supplier_id+'.html'}))
    if(!refs.length)return 0
    check(await db.rpc('library_add_references',{p_source:'manual',p_user:user||null,p_refs:refs}))
    await notifyCollector(db)
    return refs.length
  }catch(error){console.error('allocation_reread_failed',{code:error?.code||null});return 0}
}

function orderSlots(command,key,count,byId){
  return Array.from({length:count},(_,i)=>{
    const parent=command.replaces?.[i],root=parent||allocationSlot(key,i)
    let id=root
    for(let child=replacementId(id);byId.has(child);child=replacementId(id))id=child
    return {row:byId.get(id),id:parent&&id===root&&!byId.has(root)?replacementId(root):id}
  })
}
function selectedSlots(order,key,rows){
  const slots=orderSlots(order,key,order.quantity,new Map(rows.map(r=>[r.id,r])))
  return order.result?.slot_indices?order.result.slot_indices.map(i=>slots[i]):slots.slice(0,order.result?.effective??order.quantity)
}

export async function allocationDetail(db,account,id){
  if(!isId(id))throw new AppError('Répartition invalide.')
  const key=prefix+id
  const order=check(await db.from('scalency_settings').select('value').eq('id',key).maybeSingle())?.value
  if(!order||order.account!==account)throw new AppError('Cette répartition est introuvable pour ce compte.',404)
  const rows=await pages(()=>db.from('shein_preparations').select('id').eq('account',account).order('id'))
  // kept_ids: dresses chosen by hand that were already waiting on this account; they join the lot as they are.
  return {entry:{id:key,value:order},ids:[...selectedSlots(order,key,rows).map(s=>s.id),...(order.result?.kept_ids||[])]}
}
export async function allocationTasks(db,account,id){
  return (await allocationDetail(db,account,id)).ids
}

async function fill(db,command,key,catalog,budget=command.quantity){
  const {account,owner,size,quantity}=command
  const previous=await priorWork(db,account)
  const slots=Array.from({length:quantity},(_,i)=>allocationSlot(key,i))
  const occupied=new Set(previous.map(r=>r.id))
  const free=slots.filter(id=>!occupied.has(id)).slice(0,budget)
  // Read once per run: the next accounts of the same run see what this one received (noted by take).
  catalog.spread??=await dailySpread(db)
  // « Stock seulement » : le rayon et ses fiches absentes du Catalogue, lus une fois pour tous les comptes du passage.
  let more=null
  if(command.scope?.stock){
    catalog.shelf??=await stockShelf(db)
    catalog.stock=catalog.shelf.held
    more=catalog.fiches??=await stockFiches(db,catalog,catalog.shelf,{user:owner,request:true})
  }
  const {pool,skipped,reasons,recheck}=allocationPool(more?[...catalog.products,...more.products]:catalog.products,previous,size,catalog.filters,{scope:command.scope||null,plan:command.plan||null,policy:catalog.policy,taken:catalog.taken,spread:catalog.spread,account,stock:catalog.stock||null})
  if(recheck.length)await rereadStale(db,catalog,recheck,owner)
  // Une pièce du rayon garde sa place jusqu'à l'envoi, quels que soient le prix et les tailles chez SHEIN.
  if(more&&free.length&&pool.length)await markStock(db,free)
  const take=row=>{catalog.taken?.set(row.product_id,(catalog.taken.get(row.product_id)||0)+1);noteSpread(catalog.spread,row)}
  while(free.length&&pool.length){
    const choices=pool.splice(0,Math.min(free.length,pool.length,32))
    const stale=choices.flatMap(c=>c.stale||[])
    // Only a preparation deposited more than two days ago is replaced, never one still in progress.
    if(stale.length)check(await db.from('shein_preparations').delete().eq('account',account).in('id',stale).not('submitted_at','is',null).lt('submitted_at',new Date(Date.now()-settleDelay).toISOString()))
    const rows=choices.map(({product,size},i)=>({id:free[i],account,owner_id:owner,product_id:product.id,sku:product.supplier_sku,size_label:size}))
    const batch=await db.from('shein_preparations').insert(rows)
    if(!batch.error){free.splice(0,rows.length);rows.forEach(take);continue}
    if(batch.error.code!=='23505')throw batch.error
    for(const row of rows){
      while(free.length&&check(await db.from('shein_preparations').select('id').eq('id',free[0]).maybeSingle()))free.shift()
      if(!free.length)break
      const result=await db.from('shein_preparations').insert({...row,id:free[0]})
      if(!result.error){free.shift();take(row)}
      else if(result.error.code!=='23505')throw result.error
    }
  }
  const actual=new Map((await pages(()=>db.from('shein_preparations').select('id,product_id').eq('account',account).order('id'))).map(t=>[t.id,t.product_id]))
  const slot_indices=slots.flatMap((id,i)=>actual.has(id)?[i]:[])
  // product_ids: what this order gave. The screen sends their counters to the next group of accounts (see runTaken).
  const product_ids=slot_indices.map(i=>actual.get(slots[i])).filter(Boolean)
  return {account,quantity,size,assigned:slot_indices.length,missing:quantity-slot_indices.length,slot_indices,product_ids,skipped:{...skipped,...more?.skipped},reasons:{...reasons,...more?.reasons}}
}

async function runOrder(db,entry,catalog){
  const command=entry.value
  if(command.status==='completed'&&command.result)return command.result
  if(command.mode!=='catalog'||command.status!=='allocating')throw new AppError('Cette ancienne demande est clôturée. Relance la répartition depuis le catalogue.',409)
  let budget=command.quantity
  if(command.day){
    const inputs=await dayInputs(db,command.day,command.account)
    budget=command.day===todayInParis()?(await accountDay(db,inputs,command.account)).needed:0
  }
  const result=command.manual?await fillPicked(db,command,entry.id):await fill(db,command,entry.id,await ensurePerformance(db,catalog??await allocationCatalog(db,command.scope?.order?{order:command.scope.order}:null),command.scope),budget)
  const value={...command,status:'completed',result,attempt:new Date().toISOString()}
  check(await db.from('scalency_settings').update({value}).eq('id',entry.id).eq('value->>status','allocating'))
  const winner=check(await db.from('scalency_settings').select('value').eq('id',entry.id).single())
  return winner.value.result
}
const dailyId=(day,account,sequence)=>allocationSlot('daily:'+day+':'+account,sequence)

// ready: work that must finish before the daily capacity is read (the publication sync). It runs
// alongside the other reads. The capacities are read in groups of 25: each one is a round trip to the base.
// quick: the base only (accounts as last copied), to show the table while Scalency answers. Marked partial: the page asks
// for the full one at the same time, and distributeToday recomputes the places and the accounts by itself at the click.
export async function dailyGoals(db,user=null,{ready=null,quick=false}={}){
  const day=todayInParis()
  const [inputs,health]=await Promise.all([dayInputs(db,day),quick?readStoredHealth(db):readAccountHealth(db),ready])
  const active=health.accounts.filter(a=>a.linked&&!a.block)
  // Places of every account in one request; an account missing from it is read on its own, as before.
  const places=await dailyCapacities(db,user?.id,day).catch(()=>[])
  inputs.capacities=new Map(places.map(a=>[a.account,a.capacity]))
  const accounts=[]
  for(let i=0;i<active.length;i+=25){
    const cards=await Promise.all(active.slice(i,i+25).map(async a=>{
      const row=await accountDay(db,inputs,a.id,user?.id)
      return {...row,login:a.login||a.id,request_id:dailyId(day,a.id,row.sequence)}
    }))
    accounts.push(...cards)
  }
  accounts.sort((a,b)=>Number(b.needed>0)-Number(a.needed>0)||a.login.localeCompare(b.login,'fr'))
  // Accounts left out of the distribution, with the reason: nobody wonders where an account went.
  const excluded=health.accounts.filter(a=>a.block&&(a.linked||a.block.observed)).map(a=>({account:a.id,login:a.login||a.id,label:a.block.label,until:a.block.until||null,
    ...(a.block.observed?{observed_at:a.block.observedLatest||a.block.observedAt||null}:{})}))
  return {day,accounts,excluded,...(quick?{partial:true}:{})}
}

// A retried click reuses its order and deterministic task IDs.
function dayRows(body){
  const {day,accounts}=body
  if(day!==todayInParis())throw new AppError('Le jour a changé. Actualise le planning.',409)
  if(!Array.isArray(accounts)||!accounts.length||accounts.length>150||accounts.some(a=>typeof a?.account!=='string'||!a.account||a.account.length>150||!isId(a.request_id)
    ||a.quantity!=null&&(!Number.isInteger(a.quantity)||a.quantity<1||a.quantity>250)
    ||a.resume!=null&&typeof a.resume!=='boolean'
    ||a.cap!=null&&(!Number.isInteger(a.cap)||a.cap<1||a.cap>250)
    ||a.plan!=null&&(!Array.isArray(a.plan)||a.plan.length>250||!a.plan.every(isId)||new Set(a.plan).size!==a.plan.length))
    ||new Set(accounts.map(a=>a.account)).size!==accounts.length||new Set(accounts.map(a=>a.request_id)).size!==accounts.length)throw new AppError('Sélection de comptes invalide.')
  return {day,accounts,scope:allocationScope(body.scope),taken:runTaken(body.taken)}
}
// « Répartir pour tous » sends the accounts three at a time. Each call receives how many times every article was
// already given earlier in the same click, so the fourth account does not start again with the first one's dress.
export function runTaken(raw){
  const taken=new Map()
  if(raw==null)return taken
  const entries=typeof raw==='object'&&!Array.isArray(raw)?Object.entries(raw):null
  if(!entries||entries.length>40000||entries.some(([id,n])=>!isId(id)||!Number.isInteger(n)||n<1||n>1000))throw new AppError('Compteurs de répartition invalides.')
  for(const [id,n] of entries)taken.set(id,n)
  return taken
}
const sizeOf=(plan,row)=>plan.stock_only?stockSize:String(row.size||'').trim()||plan.size
const badSize=size=>!size||size.length>80||/[\x00-\x1f]/.test(size)
// Two tabs on the same planning step with different choices must not pass for a retried click.
// Normalised: JSONB does not keep key order. The plan is not part of it: an interrupted order resumes with its own plan.
// Compared on what was asked (asked), not on the effective scope that adds the account's fixed category:
// changing that setting must not turn a retried click into a conflict.
export const allocationIntent=v=>{const s=v.asked!==undefined?v.asked:v.scope;return JSON.stringify([v.size,s?.category||null,s?.order||null,s?.product_ids||null,v.requested??null])}
const otherIntent={error:'Une autre répartition vient d’être lancée pour ce compte (autre onglet ?). Actualise le planning puis refais l’aperçu.'}

// Same choice as the real run, without writing anything. The real run re-reads the catalogue and can differ if it changed meanwhile.
export async function previewToday(db,body){
  const {day,accounts,scope}=dayRows(body)
  const [inputs,health,catalog,spread]=await Promise.all([dayInputs(db,day),readAccountHealth(db),allocationCatalog(db,scope),dailySpread(db,day)])
  const allowed=new Map(health.accounts.filter(a=>a.linked&&!a.block).map(a=>[a.id,a]))
  const taken=new Map(),report=[]
  // Le rayon et ses fiches hors Catalogue, lus une seule fois. L'aperçu ne demande aucune lecture au robot.
  let shelf=null,fiches=null
  const held=async wanted=>wanted?(shelf??=await stockShelf(db)).held:null
  const outside=async wanted=>wanted?fiches??=await stockFiches(db,catalog,shelf??=await stockShelf(db)):null
  const withNotes=(found,more)=>({skipped:{...found.skipped,...more?.skipped},reasons:{...found.reasons,...more?.reasons}})
  const pick=(account,product,size)=>{taken.set(product.id,(taken.get(product.id)||0)+1);noteSpread(spread,{account,product_id:product.id,sku:product.supplier_sku,size_label:size})}
  for(const row of accounts){
    const {account}=row
    if(!allowed.has(account)){report.push({account,error:'Ce compte est suspendu ou indisponible.'});continue}
    const plan=await accountDay(db,inputs,account),size=sizeOf(plan,row)
    if(badSize(size)){report.push({account,error:'Renseigne la taille de ce compte.'});continue}
    // An interrupted order of this planning step is resumed as recorded: the preview shows that, not a new choice.
    const interrupted=inputs.orders.find(o=>o.id===prefix+row.request_id&&o.value.account===account&&o.value.status==='allocating')?.value
    if(interrupted){
      const source=await ensurePerformance(db,JSON.stringify(interrupted.scope?.product_ids||null)===JSON.stringify(scope?.product_ids||null)?catalog:await allocationCatalog(db,interrupted.scope||null),interrupted.scope)
      const previous=await priorWork(db,account),owned=new Set(previous.map(r=>r.id))
      const free=Array.from({length:interrupted.quantity},(_,i)=>allocationSlot(prefix+row.request_id,i)).filter(id=>!owned.has(id)).length
      const left=Math.min(250,plan.needed,free)
      const more=await outside(interrupted.scope?.stock)
      const found=allocationPool(more?[...source.products,...more.products]:source.products,previous,interrupted.size,source.filters,{scope:interrupted.scope||null,plan:interrupted.plan||null,policy:source.policy,taken,spread,account,stock:await held(interrupted.scope?.stock)})
      const {pool}=found,{skipped,reasons}=withNotes(found,more)
      const items=pool.slice(0,left).map(({product,size})=>{pick(account,product,size);return {product_id:product.id,sku:product.supplier_sku,title:product.title||'',size,photo:product.photo_url||null,shared:taken.get(product.id)>1}})
      report.push({account,size:interrupted.size,quantity:left,category:interrupted.scope?.category||null,stock_only:!!interrupted.scope?.stock,resume:true,items,missing:left-items.length,skipped,reasons})
      continue
    }
    const quantity=Math.min(250,plan.needed,row.quantity??250)
    const own=accountScope(scope,plan.category,plan.stock_only)
    const more=await outside(own?.stock)
    const found=allocationPool(more?[...catalog.products,...more.products]:catalog.products,await priorWork(db,account),size,catalog.filters,{scope:own,policy:catalog.policy,taken,spread,account,stock:await held(own?.stock)})
    const {pool}=found,{skipped,reasons}=withNotes(found,more)
    const items=pool.slice(0,quantity).map(({product,size})=>{pick(account,product,size);return {product_id:product.id,sku:product.supplier_sku,title:product.title||'',size,photo:product.photo_url||null,shared:taken.get(product.id)>1}})
    report.push({account,size,quantity,category:own?.category||null,stock_only:!!own?.stock,items,missing:quantity-items.length,skipped,reasons})
  }
  return report
}

export async function distributeToday(db,user,body){
  const {day,accounts,scope,taken}=dayRows(body)
  // Started now, next to the other reads; each account waits for its own, and a failure is reported on it alone.
  for(const {account} of accounts.slice(0,3))listingSource.refresh(db,account).catch(()=>{})
  const [inputs,health]=await Promise.all([dayInputs(db,day),readAccountHealth(db)])
  const allowed=new Set(health.accounts.filter(a=>a.linked&&!a.block).map(a=>a.id))
  const known=new Map(inputs.orders.map(o=>[o.id,o])),commands=[],results=new Map()
  for(let i=0;i<accounts.length;i+=8){
    const part=await Promise.all(accounts.slice(i,i+8).map(async row=>{
      const {account,request_id}=row,id=prefix+request_id
      if(!allowed.has(account))return {account,error:'Ce compte est suspendu ou indisponible.'}
      const existing=known.get(id)
      const plan=await accountDay(db,inputs,account)
      const size=sizeOf(plan,row)
      const own=accountScope(scope,plan.category,plan.stock_only)
      const wanted={size,asked:scope||null,...(own?{scope:own}:{}),...(row.plan?{plan:row.plan}:{}),...(row.quantity!=null?{requested:row.quantity}:{})}
      if(existing){
        if(existing.value.account!==account||existing.value.day!==day)return {account,error:'Le planning a changé. Actualise les quantités.'}
        // An interrupted order is resumed as it was recorded, when the preview announced that resume, or for the very same click.
        // Otherwise (another tab launched it after this preview) a new preview is required.
        if(existing.value.status==='allocating'){
          const same=allocationIntent(existing.value)===allocationIntent(wanted)&&JSON.stringify(existing.value.plan||null)===JSON.stringify(wanted.plan||null)
          if(!row.resume&&!same)return {account,...otherIntent}
          return {entry:existing,wanted:existing.value}
        }
        // A finished one is only a retry if it is the same request, previewed articles included.
        if(allocationIntent(existing.value)!==allocationIntent(wanted)||JSON.stringify(existing.value.plan||null)!==JSON.stringify(wanted.plan||null))return {account,...otherIntent}
        return {entry:existing,wanted:existing.value}
      }
      if(request_id!==dailyId(day,account,plan.sequence))return {account,error:'Le planning a changé. Actualise les quantités.'}
      if(!plan.needed)return {account,quantity:0,effective:0,assigned:0,missing:0,lot:null}
      if(badSize(size))return {account,error:'Renseigne la taille de ce compte.'}
      // cap: the quantity shown in the preview, so the result never announces places that were never previewed.
      const quantity=Math.min(250,plan.needed,row.quantity??250,row.cap??250)
      return {entry:{id,value:{mode:'catalog',account,owner:user.id,sequence:plan.sequence,day,quantity,...wanted,status:'allocating',attempt:new Date().toISOString()}},wanted}
    }))
    for(const result of part){if(result.entry)commands.push(result);else results.set(result.account,result)}
  }
  if(day!==todayInParis())throw new AppError('Le jour a changé. Actualise le planning.',409)
  if(commands.length){
    const newOrders=commands.map(c=>c.entry).filter(o=>!known.has(o.id))
    if(newOrders.length)check(await db.from('scalency_settings').upsert(newOrders,{onConflict:'id',ignoreDuplicates:true}))
    const byId=new Map()
    for(let i=0;i<commands.length;i+=50){
      const rows=check(await db.from('scalency_settings').select('id,value').in('id',commands.slice(i,i+50).map(c=>c.entry.id)))
      for(const row of rows)byId.set(row.id,row)
    }
    // One account after the other: the articles already given in this run go last for the next account, as in the preview.
    let catalog
    for(const {entry:command,wanted} of commands){
      const entry=byId.get(command.id),account=command.value.account,lot=command.id.slice(prefix.length)
      if(!entry||entry.value.day!==day||entry.value.account!==account){results.set(account,{account,error:'Le planning a changé. Actualise les quantités.'});continue}
      // Two tabs validating at the same time: only one order is written. The other must have previewed the same articles.
      if(allocationIntent(entry.value)!==allocationIntent(wanted)||JSON.stringify(entry.value.plan||null)!==JSON.stringify(wanted.plan||null)){results.set(account,{account,...otherIntent});continue}
      if(!catalog&&entry.value.status==='allocating')catalog={...await allocationCatalog(db),taken}
      try{results.set(account,{...await runOrder(db,entry,catalog),account,lot})}
      catch(e){results.set(account,{account,error:e instanceof AppError?e.message:'La répartition a été interrompue. Clique sur Répartir pour la reprendre.'})}
    }
  }
  return accounts.map(a=>results.get(a.account))
}

// picked: articles chosen by hand, in the order of the clicks. They ignore the automatic order and the account's fixed categories.
export async function distribute(db,user,body,{beforeRun=null,picked=null}={}){
  const {account,request_id,size,quantity}=body
  if(!isId(request_id)||typeof account!=='string'||!account||typeof size!=='string'||!size.trim()||size.length>80||/[\x00-\x1f]/.test(size)||!Number.isInteger(quantity)||quantity<1||quantity>250)throw new AppError('Choisis un compte, une taille et entre 1 et 250 articles.')
  await requireWorkspaceAccount(db,account)
  const asked=allocationScope(body.scope)
  const scope=picked?asked:accountScope(asked,...await Promise.all([accountCategory(db,account),accountStockOnly(db,account)]))
  const id=prefix+request_id,command={mode:'catalog',account,owner:user.id,size:scope?.stock?stockSize:size.trim(),quantity,asked:asked||null,...(scope?{scope}:{}),...(picked?{plan:picked,manual:true}:{}),status:'allocating',attempt:new Date().toISOString()}
  check(await db.from('scalency_settings').upsert({id,value:command},{onConflict:'id',ignoreDuplicates:true}))
  const existing=check(await db.from('scalency_settings').select('id,value').eq('id',id).single())
  if(['account','owner','size','quantity'].some(k=>command[k]!==existing.value[k])||allocationIntent(command)!==allocationIntent(existing.value))throw new AppError('Cette répartition correspond à une autre demande.',409)
  // beforeRun: work that must follow the recorded order (a replacement removes the original only once its order exists).
  if(beforeRun&&existing.value.status==='allocating')await beforeRun()
  return runOrder(db,existing)
}

// Robes choisies à la main pour un compte. Une seule limite : le même article déjà fait pour ce compte il y a moins de 36 h
// (préparé, en brouillon, en ligne ou programmé). Prix, taille, catégorie, places du jour et répartition ne comptent pas.
export const pickLimit=50,pickDelayHours=36
const pickDelay=pickDelayHours*3600000
const agoText=ms=>ms<3600000?'Déjà faite il y a moins d’1 h':'Déjà faite il y a '+Math.floor(ms/3600000)+' h'
// at : dernière fois que l'article a été fait. soon : envoi programmé ou en cours. pending : il attend dans la préparation.
async function pickedWork(db,account,now=Date.now()){
  await listingSource.refresh(db,account)
  const since=new Date(now-pickDelay).toISOString(),latest=(...dates)=>Math.max(0,...dates.map(d=>Date.parse(d)||0))
  const jobs=()=>db.from('scalency_records').select('sku:payload->refs->>sku,done:payload->>done_at').eq('kind','jobs').eq('account',account).eq('payload->>type','publish')
  const [tasks,...others]=await Promise.all([
    pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label,created_at,submitted_at').eq('account',account).order('id')),
    pages(()=>db.from('listing_drafts').select('id,product_id:catalog_product_id,sku:fields->>sku,state,created_at,published_at').eq('fields->>account_id',account).order('id'))
      .then(rows=>rows.map(r=>({...r,at:latest(r.created_at,r.published_at),soon:['preparing','scheduled'].includes(r.state)}))),
    pages(()=>db.from('scalency_catalog_inventory').select('product_id,sku:resolved_sku,published:payload->>published_at,age:payload->>age_days,sold:payload->>sold,status:payload->>status').eq('account',account).order('remote_id'))
      .then(rows=>rows.map(r=>({...r,at:Date.parse(r.published)||(r.age==null||!Number.isFinite(Number(r.age))?0:now-Number(r.age)*86400000),online:r.sold!=='true'&&r.status!=='deleted'}))),
    pages(()=>jobs().in('payload->>status',activeJobs).order('remote_id')).then(rows=>rows.map(r=>({...r,soon:true}))),
    pages(()=>jobs().eq('payload->>status','done').gte('payload->>done_at',since).order('remote_id')).then(rows=>rows.map(r=>({...r,at:latest(r.done)}))),
    pages(()=>db.from('scalency_lot_entries').select('sku,status,next_attempt,lot:scalency_publication_lots!inner(account)').eq('lot.account',account).not('status','in','(failed,stopped)').order('id'))
      .then(rows=>rows.map(r=>['queued','uncertain'].includes(r.status)?{...r,at:latest(r.next_attempt)}:{...r,soon:true})),
  ])
  const active=new Set((await activePreparationRows(db,tasks.filter(t=>!t.submitted_at))).map(t=>t.id))
  return [...tasks.map(t=>t.submitted_at?{...t,task:true,at:latest(t.submitted_at)}:{...t,task:true,pending:active.has(t.id)}),...others.flat()]
}
// Ce que devient chaque robe choisie : à ajouter (old : ses préparations terminées, une seule est permise par article), déjà en
// attente (keep), ou refusée avec la raison.
export function judgePicked(products,work,size,now=Date.now()){
  const add=[],keep=[],refused=new Map(),notes=new Map(),seen=new Set()
  for(const product of products){
    const sku=normalize(product.supplier_sku)
    if(!sku){refused.set(product.id,'SKU à confirmer');continue}
    if(seen.has(sku)){refused.set(product.id,'Même SKU qu’une autre robe choisie');continue}
    const own=work.filter(r=>r.product_id===product.id||normalize(r.sku)===sku),waiting=own.find(r=>r.pending)
    const last=Math.max(0,...own.map(r=>r.at||0))
    if(waiting&&!sameGivenSize(product,waiting.size_label,size)){refused.set(product.id,'Déjà dans la préparation en '+waiting.size_label);continue}
    if(own.some(r=>r.soon)){refused.set(product.id,'Déjà programmée sur ce compte');continue}
    if(last&&now-last<pickDelay){refused.set(product.id,agoText(Math.max(0,now-last)));continue}
    seen.add(sku)
    const variant=variantForSize({sizes:usableSizes(product)},size)
    if(waiting){keep.push({product,id:waiting.id});notes.set(product.id,'déjà en préparation');continue}
    if(own.some(r=>r.online))notes.set(product.id,'déjà en ligne')
    else if(own.some(r=>r.state==='draft'))notes.set(product.id,'un brouillon attend déjà')
    else if(product.sizes?.length&&!variant)notes.set(product.id,'pas de taille '+size)
    else if(variant?.availability==='unavailable')notes.set(product.id,'taille '+size+' épuisée')
    add.push({product,size:givenSize(variant,size),old:own.filter(r=>r.task).map(r=>r.id)})
  }
  return {add,keep,refused,notes}
}
async function fillPicked(db,command,key){
  const {account,owner,size,quantity,plan}=command
  const [{products},work]=await Promise.all([allocationCatalog(db,{product_ids:plan}),pickedWork(db,account)])
  const byId=new Map(products.map(p=>[p.id,p])),slots=plan.map((_,i)=>allocationSlot(key,i)),mine=new Set(slots)
  // Reprise après une coupure : ce que cette demande a déjà ajouté n'est pas « déjà fait ».
  const placed=new Set(work.filter(r=>r.task&&mine.has(r.id)).map(r=>r.product_id))
  const {add,keep,refused}=judgePicked(plan.filter(id=>byId.has(id)&&!placed.has(id)).map(id=>byId.get(id)),work.filter(r=>!mine.has(r.id)),size)
  for(const id of plan)if(!byId.has(id))refused.set(id,'N’est plus au catalogue')
  const rows=add.map(({product,size})=>({id:slots[plan.indexOf(product.id)],account,owner_id:owner,product_id:product.id,sku:product.supplier_sku,size_label:size}))
  await markPicked(db,[...rows.map(r=>r.id),...keep.map(k=>k.id)])
  const old=add.flatMap(a=>a.old)
  if(old.length)check(await db.from('shein_preparations').delete().eq('account',account).in('id',old))
  if(rows.length){
    const batch=await db.from('shein_preparations').insert(rows)
    if(batch.error&&batch.error.code!=='23505')throw batch.error
    if(batch.error)for(const row of rows){
      const {error}=await db.from('shein_preparations').insert(row)
      if(error&&error.code!=='23505')throw error
    }
  }
  const actual=new Map((await pages(()=>db.from('shein_preparations').select('id,product_id').eq('account',account).order('id'))).map(t=>[t.id,t.product_id]))
  const slot_indices=slots.flatMap((id,i)=>actual.has(id)?[i]:[])
  const product_ids=[...slot_indices.map(i=>actual.get(slots[i])),...keep.map(k=>k.product.id)],given=new Set(product_ids)
  for(const {product} of add)if(!given.has(product.id))refused.set(product.id,'Ajoutée au même moment dans un autre onglet')
  if(product_ids.length)check(await db.from('scalency_settings').delete().in('id',product_ids.map(id=>rejectedKey(account,id))))
  const reasons=refused.size?{recent:[...refused].map(([id,detail])=>({sku:byId.get(id)?.supplier_sku||'',product_id:id,title:byId.get(id)?.title||'',detail}))}:{}
  return {account,quantity,size,assigned:product_ids.length,missing:quantity-product_ids.length,slot_indices,kept_ids:keep.map(k=>k.id),product_ids,skipped:refused.size?{recent:refused.size}:{},reasons}
}
export async function pickChoices(db,{account,size}){
  if(typeof account!=='string'||!account||account.length>150)throw new AppError('Choisis un compte.')
  await requireWorkspaceAccount(db,account)
  const wanted=String(size||'').trim()||check(await db.from('scalency_settings').select('value').eq('id','listing-size:'+account).maybeSingle())?.value?.size||''
  if(!wanted)return {account,size:'',refused:{},notes:{}}
  if(badSize(wanted))throw new AppError('Taille invalide.')
  const [{products},work]=await Promise.all([allocationCatalog(db),pickedWork(db,account)])
  // Chaque robe est jugée seule : deux fiches du même SKU restent proposées, seule la première cochée part.
  const refused={},notes={}
  for(const product of products){
    const one=judgePicked([product],work,wanted)
    if(one.refused.size)refused[product.id]=one.refused.get(product.id)
    if(one.notes.size)notes[product.id]=one.notes.get(product.id)
  }
  return {account,size:wanted,refused,notes}
}
export async function pickForAccount(db,user,body){
  const ids=body.product_ids
  if(!Array.isArray(ids)||!ids.length||ids.length>pickLimit||!ids.every(isId)||new Set(ids).size!==ids.length)throw new AppError('Choisis entre 1 et '+pickLimit+' robes.')
  const result=await distribute(db,user,{account:body.account,request_id:body.request_id,size:body.size,quantity:ids.length,scope:{product_ids:ids}},{picked:ids})
  const given=new Set(result.product_ids||[]),why=new Map(Object.values(result.reasons||{}).flat().map(p=>[p.product_id,p.detail]))
  return {account:body.account,lot:body.request_id,size:result.size,assigned:given.size,product_ids:ids.filter(id=>given.has(id)),refused:Object.fromEntries(ids.filter(id=>!given.has(id)).map(id=>[id,why.get(id)||'N’est plus au catalogue']))}
}

export async function allocatePreparations(db,user,goals){
  if(goals!=null&&(!Array.isArray(goals)||!goals.length||goals.length>150||goals.some(g=>typeof g?.account!=='string'||!Number.isInteger(g.target)||g.target<0||g.target>250)||new Set(goals.map(g=>g.account)).size!==goals.length))throw new AppError('Objectif invalide.')
  if(goals==null)return []
  const plan=await dailyGoals(db),report=[]
  for(const goal of goals){
    const card=plan.accounts.find(a=>a.account===goal.account)
    if(!card)throw new AppError('Un compte est suspendu ou indisponible.',409)
    const quantity=Math.min(card.needed,Math.max(0,goal.target-card.pending-card.drafts))
    const size=card.stock_only?stockSize:card.size
    if(!quantity||!size){report.push({account:goal.account,assigned:0,missing:quantity});continue}
    report.push(await distribute(db,user,{account:goal.account,quantity,size,request_id:allocationSlot('catalog-target:'+plan.day+':'+goal.account+':'+goal.target,card.pending+card.drafts)}))
  }
  return report
}

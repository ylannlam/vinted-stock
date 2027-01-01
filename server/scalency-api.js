import {orderClosure,orderLabel} from '../src/lib/scalencyOrderStatus.js'
import {noBrand} from '../src/lib/scalencyQuick.js'
import {isRealSku} from '../src/lib/realArticles.js'
const base = 'https://app.scalencyai.com/api/pub/public_api/v1/'
export const collections = ['accounts','items','orders','jobs','conversations']
export class ScalencyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}
export function remoteId(value) {
  const id = String(value ?? '')
  if (!/^[A-Za-z0-9_-]{1,150}$/.test(id)) throw new ScalencyError('Identifiant invalide.')
  return id
}
// Identifiant d'une ligne de commande : un article de lot sans ligne propre s'appelle « lot:… » chez Scalency.
export function remoteLine(value) {
  const id = String(value ?? '')
  if (!/^[A-Za-z0-9_:-]{1,150}$/.test(id)) throw new ScalencyError('Identifiant invalide.')
  return id
}
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
const unreachable = (method,cause) => Object.assign(new ScalencyError(method==='GET'
  ?'Scalency ne répond pas pour le moment. Réessaie dans une minute.'
  :'Scalency n’a pas répondu : la demande a peut-être été prise en compte. Vérifie avant de recommencer.',504),{cause})
export async function remote(path, {method='GET', body, query={}, pdf=false, fetcher=fetch,timeoutMs=20000,retries=method==='GET'?1:0,retryDelay=700}={}) {
  const key = process.env.SCALENCY_API_KEY
  if (!key) throw new ScalencyError('Ajoute SCALENCY_API_KEY dans Vercel pour connecter Scalency.', 503)
  const url = new URL(base + path)
  for (const [name,value] of Object.entries(query)) if (value != null && value !== '') url.searchParams.set(name,value)
  let response
  // Une lecture coupée ou une panne passagère est redemandée une fois. Une écriture ne l'est jamais.
  for (let turn=0;;turn++) {
    try {
      response = await fetcher(url, {method, redirect:'error', signal:AbortSignal.timeout(timeoutMs),
        headers:{Authorization:'Bearer '+key, Accept:pdf?'application/pdf':'application/json',...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{})})
    } catch (error) {
      if (turn<retries && error?.name!=='TimeoutError') { await pause(retryDelay); continue }
      throw unreachable(method,error)
    }
    if (turn<retries && [500,502,503,504].includes(response.status)) { await pause(retryDelay); continue }
    break
  }
  if (pdf && response.ok && response.headers.get('content-type')?.includes('application/pdf')) {
    try { return Buffer.from(await response.arrayBuffer()) } catch (error) { throw unreachable(method,error) }
  }
  const data = await response.json().catch(()=>null)
  if (!response.ok || !data || pdf) {
    const message = data?.error?.message || (response.status===429?'Limite Scalency atteinte. Réessaie après une minute.':'Scalency n’a pas confirmé la demande.')
    const error = new ScalencyError(message,response.ok?502:response.status)
    // Code stable de Scalency (conflit, compte_indisponible…) : plus sûr que le texte du message, qui peut changer.
    if (typeof data?.error?.code==='string') error.code = data.error.code
    if (response.status===429) {
      const seconds = Number(response.headers.get('Retry-After'))
      error.retryAfterSeconds = Number.isFinite(seconds) && seconds>0 ? Math.ceil(seconds) : 60
    }
    throw error
  }
  return data
}
const select = (row,fields) => Object.fromEntries(fields.filter(k=>row[k]!==undefined).map(k=>[k,row[k]]))
const fields = {
  items:'id account_id title price currency status sold sku location supplier_link photo_url updated_at replaced_by views favourites sale age_days deleted_at published_at is_hidden',
  accounts:'id login country linked banned banned_why agent',
  orders:'id account title order_date order_date_estimated status_updated_at printed_at normalized_status status_fr state deadline subtotal currency packed_at has_label carrier vinted_transaction_id note bundle_count',
  jobs:'id account_id status status_label type type_label reason title item_id new_item_id not_before sent_at done_at updated_at created_at',
  conversations:'id account_id login buyer title price cur thumb preview at unread todo sold offer'
}
export function snapshot(kind,row,seenAt=new Date().toISOString()) {
  const payload = select(row,fields[kind].split(' '))
  if(kind==='orders'){
    // Montant versé au vendeur. Scalency le laisse souvent vide : il n'est gardé que rempli, le Budget prend sinon `subtotal`.
    if(row.payout!=null&&row.payout!=='')payload.payout=row.payout
    const closed=orderClosure(row)
    if(closed){payload.normalized_status=closed;payload.status_fr=orderLabel(row)}
  }
  if (kind==='jobs' && row.refs?.sku) payload.refs={sku:row.refs.sku}
  if (kind==='orders') payload.items=(row.items||[]).map(i=>{
    const line=select(i,'id title thumbnail sku quantity selling_price purchase_price supplier_link location vinted_id state'.split(' '))
    for(const field of ['size','color'])if(typeof i[field]==='string')line[field]=i[field]
    if(i.link_method==='sku'&&i.product?.skus?.length===1&&typeof i.product.skus[0]==='string')line.product_sku=i.product.skus[0]
    return line
  })
  return {kind,account:String(row.account_id||row.account||''),remote_id:remoteId(row.id),payload,
    seen_at:seenAt,sort_at:row.order_date||row.updated_at||row.at||row.created_at||null}
}
export function shippable(row) {
  return !orderClosure(row) && !row.packed_at && ['ready','to_pack','to_order','waiting','to_prepare','preparing','partial','to_ship'].includes(row.state)
    && !/cancel|return|refund|deliver|shipped|suspend|annul|rembours/i.test(row.normalized_status||'')
}
export function draftPayload(draft, photos, account, scheduledAt) {
  const f=draft.fields
  if (!f.title?.trim() || !f.description?.trim() || !(Number(f.price)>0) || !f.catalog_id || !f.status_id || !photos.length)
    throw new ScalencyError('Complète le titre, la description, le prix, la catégorie, l’état et les photos.')
  // Article réel (et lui seul) : sa vraie marque, et ses photos telles quelles.
  const real=f.real&&isRealSku(f.sku)?f.real:null
  return {account_id:remoteId(account),title:f.title,description:f.description,price:Number(f.price),photos,
    catalog_id:f.catalog_id,status_id:f.status_id,...(f.sku?{sku:f.sku}:{}),
    ...(f.size_id?{size_id:f.size_id}:{}),...(f.package_size_id?{package_size_id:f.package_size_id}:{}),
    // Every catalogue draft goes to Vinted as « Sans marque », even one saved earlier with a brand.
    brand:real?.brand||noBrand,...(real?{forge2:false}:{}),...(real?.location?{location:real.location}:{}),
    ...(f.color_ids?.length?{color_ids:f.color_ids}:{}),...(f.item_attributes?.length?{item_attributes:f.item_attributes}:{}),
    ...(scheduledAt?{scheduled_at:scheduledAt}:{})}
}

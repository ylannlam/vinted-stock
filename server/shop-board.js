import {orderClosure,orderLabel,preferOrder} from '../src/lib/scalencyOrderStatus.js'
import {readBoardRows} from './team-board.js'
import {sharedRead} from './shared-read.js'
import {readSoldOut,soldOutKey} from './sold-out.js'
import {skuReferences,skuSourceRows} from './scalency-sku.js'
import {buildSkuActivity} from '../src/lib/skuActivity.js'
import {inSalesPeriod,salesStart} from '../src/lib/shopPeriod.js'
import {listingCovers} from './listing-covers.js'
import {addDropLinks} from './sold-drops.js'
import {supplierLink} from '../src/lib/catalog.js'
import {sizeFromLabel,sizeFromTitle} from '../src/lib/soldSize.js'
import {saleBucket} from '../src/lib/shopView.js'
import {deadlineInfo,packStage} from '../src/lib/packing.js'

const check=result=>{if(result.error)throw result.error;return result.data}
const identity=(...parts)=>JSON.stringify(parts.map(v=>String(v??'').toLowerCase()))
const safePhoto=url=>typeof url==='string'&&/^https:\/\//i.test(url)?url:null
// Scalency répète parfois une ligne : la première version de chaque ligne compte, partout.
const uniqueLines=items=>{const seen=new Set();return (items||[]).filter(i=>i.id==null||!seen.has(String(i.id))&&seen.add(String(i.id)))}
function all(db,table,columns,configure,keys){
  return readBoardRows(()=>{
    let q=configure(db.from(table).select(columns,{count:'exact'}))
    for(const name of keys)q=q.order(name)
    return q
  })
}

export function shopBoard({accounts,publicationAccounts=[],inventory,jobs,orders,references,drafts,postedRefs=[],listingCovers=[],hiddenItems=[]}){
  // Publication receipts can outlive the account in the current Scalency directory.
  const logins=new Map([...publicationAccounts,...accounts].filter(r=>r.id&&r.login?.trim()).map(r=>[String(r.id),r.login.trim()]))
  const login=id=>logins.get(String(id))||id
  const refs=new Map(postedRefs.map(r=>[identity(r.type,login(r.account),r.id),r]))
  const reference=(type,account,id)=>id&&(refs.get(identity(type,login(account),id))||refs.get(identity(type,'',id)))
  const posted=(type,account,id)=>reference(type,account,id)?.sku
  const saleSku=(account,line,listing)=>{
    const byLine=reference('line',account,line),byListing=reference('listing',account,listing)
    if(!byLine?.sku)return byListing?.sku
    if(!byListing?.sku)return byLine.sku
    return (Date.parse(byListing.updatedAt)||0)>(Date.parse(byLine.updatedAt)||0)?byListing.sku:byLine.sku
  }
  const saved=new Map(listingCovers.map(c=>[identity(c.account,c.id),c]))
  const feeds={comptes:Array.from(logins,([id,login])=>({id,login})),annonces:[],supprimees:[],publications:[],republications:[],commandes:[]}
  for(const record of inventory){
    const raw=record.payload
    const cached=saved.get(identity(raw.account_id,raw.id))
    const removed=cached?.deletedAt && !(Date.parse(raw.updated_at)>Date.parse(cached.deletedAt))
    const sale=Object.hasOwn(raw,'sale')?raw.sale:cached?.sale
    const r={...raw,status:removed?'deleted':raw.status,photo_url:raw.photo_url||cached?.photo,sku:raw.sku||cached?.sku,replaced_by:raw.replaced_by||cached?.replaced,sale,
      sold:raw.sold===true||['vendue','terminee','en_cours'].includes(sale?.state)}
    const [item]=skuSourceRows('items',[r])
    item.sku=item.sku||posted('listing',item.account,item.id)
    Object.assign(item,{inventory:true,accountId:record.account||r.account_id||r.account,photo:safePhoto(item.photo)||safePhoto(record.photo),seen:record.seen_at,
      size:record.listed_size||record.size,location:record.emplacement||r.location})
    feeds.annonces.push(item)
  }
  const visibility=new Map()
  for(const job of jobs){
    if(job.status!=='done')continue
    if(['hide','unhide'].includes(job.type)&&job.item_id){
      const k=identity(job.account_id,job.item_id),stamp=Date.parse(job.done_at||job.updated_at)
      if(Number.isFinite(stamp)&&(!visibility.has(k)||visibility.get(k).stamp<stamp))visibility.set(k,{hidden:job.type==='hide',stamp})
    }
    if(!job.new_item_id||!['relist','publish'].includes(job.type))continue
    const [receipt]=skuSourceRows('jobs',[job])
    receipt.sku=posted('listing',receipt.account,receipt.id)||receipt.sku||posted('job',receipt.account,job.id)
    feeds[job.type==='publish'?'publications':'republications'].push(receipt)
  }
  // Masquée par nous (demande « hide ») ou par Vinted (cas suivi par Scalency). Une annonce en ligne ou vendue garde son état.
  const guarded=new Set(hiddenItems.map(String))
  for(const ad of feeds.annonces)if(ad.status==='inactive'&&(visibility.get(identity(ad.account,ad.id))?.hidden||guarded.has(String(ad.id))))ad.hidden=true
  const recent=new Map()
  for(const r of orders){
    if(!inSalesPeriod(r.order_date))continue
    const k=identity(login(r.account),r.vinted_transaction_id||r.id),prior=recent.get(k)
    if(preferOrder(r,prior))recent.set(k,r)
  }
  feeds.commandes=skuSourceRows('orders',[...recent.values()])
  for(const order of feeds.commandes)for(const line of order.lines){
    line.sku=saleSku(order.account,line.id,line.listing)||line.sku
  }
  const manual=references.manual.map(ref=>({...ref,account:login(ref.account)}))
  const report=buildSkuActivity(feeds,{...references,manual,saleSku,listingSku:(account,id)=>posted('listing',account,id)},'',true)
  const listings=new Map(),soldLines=new Map(),lineless=new Map()
  for(const g of report.rows){
    for(const ad of g.listings){ad.photo=safePhoto(ad.photo);listings.set(identity(ad.account,ad.id),{...ad,sku:g.sku})}
    for(const sale of g.sales){
      sale.photo=safePhoto(sale.photo)
      if(sale.lineId)soldLines.set(identity(sale.account,sale.id,sale.lineId),g.sku)
      // Commande sans lignes : annonces retrouvées par compte + transaction.
      else if(sale.id&&sale.listingId){const k=identity(sale.account,sale.id);lineless.set(k,[...(lineless.get(k)||[]),{...sale,sku:g.sku}])}
    }
  }
  const exactLines=new Map(references.lines.map(r=>[identity(login(r.account),r.order,r.id),r]))
  const manualLines=new Map(manual.filter(r=>r.kind==='sale').map(r=>[identity(r.account,r.id,r.line),r.sku]))
  const productUrls=new Map()
  for(const product of references.products||[]){
    const key=product.supplier_sku?.trim().toLowerCase(),url=supplierLink(product.supplier_url).product?.supplier_url
    if(key&&url)productUrls.set(key,!productUrls.has(key)||productUrls.get(key)===url?url:null)
  }
  const listingUrls=new Map(inventory.map(r=>[identity(login(r.account||r.payload.account_id),r.remote_id||r.payload.id),r.payload.supplier_link]))
  const sales=[...recent.values()].map(r=>{
    const account=login(r.account)
    // Scalency répète parfois la même ligne dans une commande : une seule robe à préparer et à acheter.
    const unique=uniqueLines(r.items)
    const lines=unique.map(i=>{
      const k=identity(account,r.id,i.id),ref=exactLines.get(k)
      const ad=listings.get(identity(account,i.vinted_id||ref?.listing))
      const sku=saleSku(account,i.id,i.vinted_id||ref?.listing)||i.sku||manualLines.get(k)||soldLines.get(k)||ref?.sku||i.product_sku||ad?.sku
      const url=supplierLink(i.supplier_link).product?.supplier_url||supplierLink(sku).product?.supplier_url||
        productUrls.get(String(sku||'').trim().toLowerCase())||supplierLink(listingUrls.get(identity(account,i.vinted_id||ref?.listing))).product?.supplier_url
      return {id:i.id,title:i.title||r.title,sku,supplierUrl:url,state:i.state,color:typeof i.color==='string'?i.color:null,
        photo:safePhoto(i.thumbnail)||ad?.photo,size:sizeFromLabel(i.size)||ad?.size||sizeFromTitle(i.title||r.title),quantity:i.quantity??1,location:i.location||ad?.location}
    })
    // Scalency renvoie la commande sans lignes : une seule annonce reliée à la transaction donne titre, photo et SKU.
    // Affichage seul : `lines` reste vide, la quantité reste à vérifier (panier et affectations inchangés).
    const found=lines.length?[]:lineless.get(identity(account,r.id))||[],ad=found.length===1&&listings.get(identity(account,found[0].listingId))
    const article=ad?{article:{listing:ad.id,title:found[0].title||ad.title||r.title,sku:found[0].sku||ad.sku,photo:found[0].photo||ad.photo,
      size:ad.size||sizeFromTitle(ad.title||r.title),location:ad.location,quantity:null}}:{}
    return {id:r.id,accountId:r.account,account,title:r.title,date:r.order_date,estimated:!!r.order_date_estimated,status:orderClosure(r)||r.normalized_status,state:r.state,
      label:orderLabel(r),deadline:r.deadline,hasLabel:r.has_label===true,printed:r.printed_at,packed:r.packed_at,
      // Lot dont Scalency n'a pas encore lu tous les articles : à dire avant de fermer le colis.
      ...(r.bundle_count>lines.length?{unread:r.bundle_count-lines.length}:{}),
      amount:r.subtotal,currency:r.currency,carrier:r.carrier,lines,...article}
  })
  return {groups:report.rows,emptyOrders:report.emptyOrders,sales,drafts:drafts.map(d=>({...d,accountId:d.account,account:login(d.account)}))}
}

// Nombre de ventes à envoyer, compté comme l'écran Ventes : une seule fois par transaction, dernière version connue.
// L'accueil affichait le nombre de fiches brutes, doublons et anciennes versions d'une vente annulée compris.
export const countSalesToSend=(...lists)=>salesToSend(...lists).length
export function salesToSend(accounts,orders,publicationAccounts=[]){
  // Même annuaire que le tableau des ventes : comptes de publication d’abord, comptes Scalency ensuite.
  const logins=new Map([...publicationAccounts.map(a=>({remote_id:a.id,login:a.login})),...accounts].filter(a=>a.remote_id&&a.login?.trim()).map(a=>[String(a.remote_id),a.login.trim()]))
  const recent=new Map()
  for(const r of orders){
    if(!inSalesPeriod(r.order_date))continue
    const k=identity(logins.get(String(r.account))||r.account,r.vinted_transaction_id||r.id),prior=recent.get(k)
    if(preferOrder(r,prior))recent.set(k,r)
  }
  // Même forme que la vente du tableau : statut, état, libellé et lignes sans doublon.
  return [...recent.values()].filter(r=>saleBucket({status:orderClosure(r)||r.normalized_status,state:r.state,label:orderLabel(r),
    lines:uniqueLines(r.items).map(i=>({id:i.id,state:i.state}))})==='dispatch')
}
// Accueil : mêmes rubriques que l'écran Ventes (à emballer, sans bordereau), les cinq envois les plus pressés d'abord.
export function salesSummary(sales,localPacks=[],now=Date.now()){
  const packed=new Set(localPacks.map(row=>row.id.slice(localPackPrefix.length))),due=r=>Date.parse(r.deadline)||Infinity
  const stage=name=>sales.filter(r=>packStage({packed:r.packed_at,localPacked:packed.has(String(r.id)),hasLabel:[true,'true'].includes(r.has_label)})===name)
  const pack=stage('pack').sort((a,b)=>due(a)-due(b))
  return {total:sales.length,pack:pack.length,waiting:stage('waiting').length,late:pack.filter(r=>deadlineInfo(r.deadline,now).tone==='late').length,
    next:pack.slice(0,5).map(r=>({id:r.id,account:r.account,title:r.title,deadline:r.deadline||null,photo:safePhoto(uniqueLines(r.items)[0]?.thumbnail)||null}))}
}
export async function readSalesToSend(db){
  const fields='id:payload->>id,account:payload->>account,vinted_transaction_id:payload->>vinted_transaction_id,normalized_status:payload->>normalized_status,state:payload->>state,'+
    'status_fr:payload->>status_fr,label:payload->>label,status_updated_at:payload->>status_updated_at,updated:payload->>updated,order_date:payload->>order_date,deadline:payload->>deadline,title:payload->>title,has_label:payload->>has_label,packed_at:payload->>packed_at,items:payload->items'
  const [accounts,orders,publicationAccounts,packs]=await Promise.all([
    all(db,'scalency_records','remote_id,login:payload->>login',q=>q.eq('kind','accounts'),['remote_id']),
    all(db,'scalency_records',fields,q=>q.eq('kind','orders').gte('sort_at',salesStart),['account','remote_id']),
    all(db,'publication_accounts','id,login',q=>q.not('login','is',null),['id']),
    all(db,'scalency_settings','id',q=>q.like('id',localPackPrefix+'%'),['id'])
  ])
  return salesSummary(salesToSend(accounts,orders,publicationAccounts),packs)
}

// Scalency n'emballe que les articles reçus dans son stock. Depuis Ventes, un bordereau imprimé
// vaut emballage : la vente est alors notée « Emballée » ici (scalency_settings local-packed:<vente>).
export const localPackPrefix='local-packed:'
// `packed` reste l'emballage confirmé par Scalency (le panier SHEIN s'en sert) ; `localPacked` n'alimente que le badge.
// Renvoie les marques devenues inutiles : vente sortie de la période ou emballée depuis sur Scalency.
export function applyLocalPacks(sales,rows){
  const byId=new Map(sales.map(s=>[String(s.id),s])),stale=[]
  for(const row of rows){
    const sale=byId.get(row.id.slice(localPackPrefix.length))
    if(!sale||sale.packed)stale.push(row.id)
    else if(row.value?.at)sale.localPacked=row.value.at
  }
  return stale
}
// Seule une annonce que le dressing voit « en ligne » est signalée : une annonce remplacée ou vendue ne risque plus rien.
export function markSoldOut(groups,soldOut){
  if(soldOut.size)for(const g of groups)for(const ad of g.listings){
    const found=ad.status==='en ligne'&&soldOut.get(soldOutKey(ad.accountId,ad.id))
    if(found)ad.soldOut=found
  }
}
// Les listes du tableau, sans les brouillons (réservés à l'admin) : la partie lourde, partagée entre les appels arrivés
// en même temps (server/shared-read.js). Rien de ce qui est rendu ici ne doit être modifié par la suite.
async function readBoardLists(db,user){
  // Durée et nombre de lignes de chaque lecture, en une ligne dans le journal du serveur.
  const took={},start=Date.now(),clock=(name,work)=>{const t=Date.now();return Promise.resolve(work).then(rows=>{took[name]=[Date.now()-t,Array.isArray(rows)?rows.length:1];return rows})}
  const inventoryRead=clock('annonces',all(db,'scalency_catalog_inventory','remote_id,account,payload,photo,seen_at,listed_size,size,emplacement,product_id,item_id,physical_status',q=>q,['account','remote_id']))
  // Cette lecture n'attend que les annonces, pas la fin de toutes les autres.
  // Les tailles épuisées chez SHEIN sont un plus : leur lecture en panne ne doit pas vider le dressing.
  const soldRead=clock('épuisées',inventoryRead.then(rows=>readSoldOut(db,rows)).catch(error=>{console.warn('sold_out_read_failed',{code:error.code||'unknown'});return new Map()}))
  const [accts,inventory,jobRows,orderRows,references,sync,posted,media,publicationAccounts,localPacks,soldOut,hiddenItems]=await Promise.all([
    clock('comptes',all(db,'scalency_records','remote_id,login:payload->>login',q=>q.eq('kind','accounts'),['remote_id'])),
    inventoryRead,
    clock('travaux',all(db,'scalency_records','payload',q=>q.eq('kind','jobs').eq('payload->>status','done').in('payload->>type',['publish','relist','hide','unhide']),['account','remote_id'])),
    clock('ventes',all(db,'scalency_records','payload',q=>q.eq('kind','orders').gte('sort_at',salesStart),['account','remote_id'])),
    clock('sku',skuReferences(db,user,{includeSupplierLinks:true})),
    db.from('scalency_settings').select('id,value').like('id','dressing-read-v1:%'),
    clock('refs',all(db,'scalency_settings','id,value',q=>q.like('id','dressing-ref:%'),['id'])),
    clock('photos',all(db,'scalency_settings','id,value',q=>q.like('id','dressing-cover:%'),['id'])),
    all(db,'publication_accounts','id,login',q=>q.not('login','is',null),['id']),
    all(db,'scalency_settings','id,value',q=>q.like('id',localPackPrefix+'%'),['id']),
    soldRead,
    // Annonces masquées par Vinted (liste rangée par la synchronisation). Un plus : sa lecture en panne ne vide pas le dressing.
    clock('masquées',Promise.resolve(db.from('scalency_settings').select('value').eq('id','dressing-hidden-v1')).then(r=>{const list=r?.data?.[0]?.value?.items;return Array.isArray(list)?list:[]},()=>[]))
  ])
  console.log('board-parts',JSON.stringify({...took,total:Date.now()-start}))
  return {accts,inventory,jobRows,orderRows,references,sync:check(sync),posted,media,publicationAccounts,localPacks,soldOut,hiddenItems}
}
export async function readShopBoard(db,user,admin){
  const draftRead=admin?all(db,'listing_drafts','id,fields,photo:photos->0->>path,updated_at',q=>q.eq('state','draft').eq('owner_id',user.id).not('fields->>account_id','is',null).neq('fields->>account_id','').is('vinted_id',null),['id']):Promise.resolve([])
  const coverRead=draftRead.then(rows=>listingCovers(db,user.id,rows.map(r=>r.photo))).catch(()=>new Map())
  const [lists,drafts,covers]=await Promise.all([sharedRead('tableau:'+user.id,()=>readBoardLists(db,user)),draftRead,coverRead])
  const {accts,inventory,jobRows,orderRows,references,sync,posted,media,publicationAccounts,localPacks,soldOut,hiddenItems}=lists
  const dataset=shopBoard({publicationAccounts,hiddenItems,accounts:accts.map(r=>({id:r.remote_id,login:r.login})),inventory,jobs:jobRows.map(r=>r.payload),
    orders:orderRows.map(r=>r.payload),references,listingCovers:media.map(r=>r.value),postedRefs:posted.map(r=>r.value),drafts:drafts.map(d=>({id:d.id,account:d.fields.account_id,sku:d.fields.sku,title:d.fields.title,
      size:d.fields.size_text,price:d.fields.price,photo:covers.get(d.photo)?.original,thumbnail:covers.get(d.photo)?.preview,status:'brouillon',seen:d.updated_at,isDraft:true}))})
  markSoldOut(dataset.groups,soldOut)
  await addDropLinks(db,dataset.sales)
  const stale=applyLocalPacks(dataset.sales,localPacks)
  if(stale.length)await db.from('scalency_settings').delete().in('id',stale.slice(0,50)).then(()=>{},()=>{})
  const stamps=sync.map(r=>r.value?.at).filter(Boolean).sort()
  const saleDates=sync.filter(r=>['dressing-read-v1:ventes','dressing-read-v1:annulations'].includes(r.id)).map(r=>r.value?.at).filter(Boolean).sort()
  return {...dataset,salesCheckedAt:saleDates.length===2?saleDates[0]:null,checkedAt:stamps.length===6?stamps[0]:null}
}

import {orderClosure} from './scalencyOrderStatus.js'
import {saleStage} from './skuActivity.js'

export const statusLabels={
  all:'Toutes',live:'En ligne',sold:'Vendues',hidden:'Masquées',draft:'Brouillons',offline:'Hors ligne',unknown:'À vérifier'
}
const listingStates={'en ligne':'live',vendue:'sold',masquée:'hidden',brouillon:'draft',supprimée:'offline',inactive:'offline',remplacée:'offline',historique:'unknown'}
const strip=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
const timestamp=value=>Number.isFinite(Date.parse(value))?Date.parse(value):0
const labelDate=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Paris'})
export const calendar=value=>timestamp(value)?labelDate.format(new Date(value)):'—'
const euros=new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'})
export function price(amount,currency='EUR'){
  if(amount==null||amount===''||!Number.isFinite(Number(amount)))return '—'
  try{return (!currency||currency==='EUR'?euros:new Intl.NumberFormat('fr-FR',{style:'currency',currency})).format(Number(amount))}
  catch{return [amount,currency].filter(Boolean).join(' ')}
}
export const recordKey=r=>JSON.stringify([r.isDraft?'draft':'item',r.account,r.id])
export function textMatch(row,search){
  if(!search?.trim())return true
  const haystack=strip([row.sku,row.title,row.account,row.id,...(row.lines||[]).flatMap(i=>[i.title,i.sku,i.location])].join(' '))
  return strip(search).split(/\s+/).every(word=>haystack.includes(word))
}

// Date de mise en ligne d'une annonce : celle de la publication, sinon calculée depuis son âge à la dernière lecture.
export function listingDate(r){
  const calculated=r.age!=null&&Number.isFinite(+r.age)&&+r.age>=0&&timestamp(r.seen)?new Date(timestamp(r.seen)-Number(r.age)*86400000).toISOString():null
  return {date:r.published||calculated,approx:!!(r.estimated||(!r.published&&!!calculated))}
}
export function listingRows(board){
  const rows=[]
  for(const group of board.groups)for(const r of group.listings){
    const {date,approx}=listingDate(r)
    rows.push({...r,sku:group.sku,state:listingStates[r.status]||'unknown',date,approx})
  }
  for(const r of board.drafts)rows.push({...r,state:'draft',date:r.seen,approx:false})
  return rows
}
// Tri des annonces. Un seul critère : du plus grand au plus petit. Plusieurs critères cochés : chaque critère donne une place
// à chaque annonce (les ex æquo ont la même place) et les annonces sont rangées par total de leurs places : celles qui sont
// bien placées sur tous les critères passent devant. Une valeur inconnue compte comme la dernière place.
const known=value=>{const n=Number(value??-1);return Number.isFinite(n)?n:-1}
const sortValues={likes:r=>known(r.favourites),views:r=>known(r.views),price:r=>known(r.price),recent:r=>timestamp(r.date)}
export const sortListings=(rows,sort)=>rankSort(rows,sort,sortValues,(a,b)=>timestamp(b.date)-timestamp(a.date)||String(a.id).localeCompare(String(b.id)),'recent')
// Le même tri pour toute liste : « values » donne la valeur de chaque critère, « last » départage les ex æquo,
// « fallback » est le critère pris quand aucun critère connu n'est demandé.
export function rankSort(rows,sort,values,last,fallback){
  const keys=[...new Set((Array.isArray(sort)?sort:[sort]).filter(k=>Object.hasOwn(values,k)))]
  if(!keys.length)keys.push(fallback)
  if(keys.length===1){const value=values[keys[0]];return [...rows].sort((a,b)=>value(b)-value(a)||last(a,b))}
  const place=new Map(rows.map(r=>[r,0]))
  for(const k of keys){
    const value=values[k],ordered=[...rows].sort((a,b)=>value(b)-value(a))
    let rank=0
    ordered.forEach((r,i)=>{if(i&&value(r)!==value(ordered[i-1]))rank=i;place.set(r,place.get(r)+rank)})
  }
  return [...rows].sort((a,b)=>place.get(a)-place.get(b)||last(a,b))
}
// Cocher ou décocher un critère de tri : il en reste toujours au moins un.
export const toggleSort=(sort,key)=>sort.includes(key)?(sort.length>1?sort.filter(k=>k!==key):sort):[...sort,key]
export function performanceRows(groups,account){
  const rows=[]
  for(const g of groups){
    const listings=g.listings.filter(r=>!account||r.account===account),sales=g.sales.filter(r=>!account||r.account===account)
    if(!listings.length&&!sales.length)continue
    const completed=sales.filter(s=>s.stage==='completed').reduce((n,s)=>n+s.qty,0)
    const pending=sales.filter(s=>s.stage==='pending').reduce((n,s)=>n+s.qty,0)
    const lastSale=sales.reduce((latest,sale)=>timestamp(sale.date)>timestamp(latest)?sale.date:latest,null)
    const lead=sales.filter(r=>r.photo).reduce((latest,r)=>!latest||timestamp(r.date)>timestamp(latest.date)?r:latest,null)||listings.find(r=>r.photo)
    const likes=listings.filter(r=>r.favourites!=null)
    rows.push({...g,photo:lead?.photo,title:lead?.title||listings[0]?.title||sales[0]?.title||g.title,listings,sales,
      published:listings.length,online:listings.filter(r=>r.status==='en ligne').length,favourites:likes.length?likes.reduce((n,r)=>n+Number(r.favourites),0):null,
      sold:completed+pending,completed,pending,lastSale})
  }
  return rows
}
export function saleBucket(row){
  if(orderClosure(row))return 'closed'
  if(!saleStage(row))return 'other'
  if(row.status==='completed')return 'complete'
  if(['shipped','delivered','ready_for_pickup'].includes(row.status)||row.state==='shipped')return 'transit'
  return 'dispatch'
}
export const printableLabel=row=>saleBucket(row)==='dispatch'&&row.hasLabel
export const salesLabels={dispatch:'À expédier',transit:'En livraison',complete:'Terminées',closed:'Annulées et incidents',other:'Autres',all:'Toutes'}
export function sortSales(rows,sort){
  const missing=Number.MAX_SAFE_INTEGER
  return [...rows].sort((a,b)=>sort==='due'?((timestamp(a.deadline)||missing)-(timestamp(b.deadline)||missing)||timestamp(b.date)-timestamp(a.date)):
    sort==='amount'?(Number(b.amount??-1)-Number(a.amount??-1)||timestamp(b.date)-timestamp(a.date)):timestamp(b.date)-timestamp(a.date))
}

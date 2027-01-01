// Le moins cher au moment de la vente. Un article repris d'un concurrent (SKU TEMU-…) garde le lien d'achat trouvé avant sa
// publication ; quand il se vend, ce lien peut avoir des semaines. Sa photo repasse donc une fois par le téléphone, avant les ventes
// des concurrents. Une copie sûre et moins chère devient le lien d'achat de cette vente ; sinon l'ancien reste. Il n'est jamais
// effacé : il sert pendant la recherche, après une panne, et quand rien de mieux n'est trouvé. Le prix de vente ne bouge pas.
//   drop-fresh   une ligne par article vendu : ancien lien et ancien prix, nouveau lien et nouveau prix, et ce que ça fait gagner
//     found : moins cher trouvé ; kept : rien de moins cher ; none : produit pas retrouvé ; failed : panne, repris plus tard
//     ordered : déjà commandé sur Temu, pas de recherche
import {parisDay} from './allocation-performance.js'
import {readAll,readParts} from './paged-read.js'
import {cheapest,iso,list,oneByOne,read,save,text} from './rival-log.js'
import {closedLine,orderClosure,orderLabel,preferOrder} from '../src/lib/scalencyOrderStatus.js'
import {temuArrivals} from '../src/lib/packing.js'
import {dropLink,isDropSku,vintedPhoto} from '../src/lib/realArticles.js'
import {saleBucket} from '../src/lib/shopView.js'

const checked=r=>{if(r.error)throw r.error;return r.data},day=86400000
export const freshKey='drop-fresh'
// every : écart entre deux lectures des ventes, pour chaque file. days : ventes regardées. again, retry : reprises après une panne, et leur délai. keep : durée de garde d'un résultat.
export const freshPace={every:2*60000,days:7,again:2,retry:30*60000,keep:60}
const skuOf=value=>String(value||'').trim().toUpperCase()
const readFresh=async db=>{const v=await read(db,freshKey);return v?.items&&typeof v.items==='object'?v.items:{}}
const change=(db,now,work)=>oneByOne(async()=>{
  const items=await readFresh(db);work(items)
  await save(db,freshKey,{items:Object.fromEntries(Object.entries(items).filter(([,e])=>now-Date.parse(e.at)<freshPace.keep*day))})
})

// Moins cher que l'ancien lien, avec les mêmes règles qu'entre deux boutiques (cheapest) : même nombre de pièces, mêmes mesures,
// pas de prix « dès », pas deux fois moins cher.
export function cheaper(old,card){
  if(!(old?.price>0)||!card)return false
  const mine={title:old.title,price:old.price,from:false}
  return cheapest([mine,card],{match:1,same:[2]}).card===card
}
export const beats=(own,card)=>cheaper({title:own.title,price:own.old.price},card)
// Le numéro du produit, lu dans une adresse complète. Un lien de partage ne le dit pas.
export const goodsIn=url=>String(url||'').match(/[?&]goods_id=(\d{5,20})\b|-g-(\d{6,20})\.html|-p-(\d{5,20})(?:-cat-\d+)?\.html/)?.slice(1).find(Boolean)||''

// Seulement ce qui sert à dire si une vente est annulée, expédiée ou emballée, et ses articles : ni l'acheteur, ni le reste.
const columns=['id','vinted_transaction_id','normalized_status','status','state','status_fr','label','status_updated_at','updated','order_date','packed_at'].map(k=>k+':payload->>'+k).join(',')+',items:payload->items'
// Les lignes vendues ces derniers jours qui viennent des Concurrents, avec leur annonce. Annulée, retournée : absente.
async function soldLines(db,now){
  const rows=await readAll(()=>db.from('scalency_records').select(columns).eq('kind','orders').gte('sort_at',iso(now-freshPace.days*day)).order('remote_id').order('account')),latest=new Map()
  for(const order of rows){
    const key=String(order.vinted_transaction_id||order.id)
    if(preferOrder(order,latest.get(key)))latest.set(key,order)
  }
  const lines=[...latest].filter(([,order])=>!orderClosure(order)).flatMap(([sale,order])=>list(order.items).filter(line=>!closedLine(line))
    .map(line=>({sale,order,line,listing:String(line.vinted_id||''),sku:skuOf([line.sku,line.product_sku].find(isDropSku))})))
  if(!lines.length)return []
  const drafts=new Map(),find=(column,values)=>readParts([...new Set(values.filter(Boolean))],part=>db.from('listing_drafts').select('id,owner_id,fields,vinted_id').in(column,part).then(checked))
  for(const d of (await Promise.all([find('vinted_id',lines.map(l=>l.listing)),find('fields->>sku',lines.map(l=>l.sku))])).flat(2))if(d.fields?.drop&&isDropSku(d.fields.sku)){
    drafts.set('sku '+skuOf(d.fields.sku),d)
    if(d.vinted_id)drafts.set('annonce '+d.vinted_id,d)
  }
  return lines.map(l=>({...l,draft:drafts.get('annonce '+l.listing)||drafts.get('sku '+l.sku)})).filter(l=>l.draft)
    .map(l=>({...l,key:l.sale+'|'+(l.line.id||l.listing),sku:skuOf(l.draft.fields.sku),at:l.order.order_date}))
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))
}
const ordersOf=(db,owner,now)=>import('./temu-orders.js').then(m=>m.temuSkuOrders(db,{id:owner},now,{resolve:null}))
// Celles déjà commandées sur Temu, reliées comme dans l'écran Ventes : une commande ne sert qu'autant de ventes qu'elle a d'exemplaires.
async function bought(db,lines,now,orders){
  const done=new Set()
  for(const owner of new Set(lines.map(l=>l.draft.owner_id))){
    const own=lines.filter(l=>l.draft.owner_id===owner)
    for(const r of temuArrivals(own.map(l=>({id:l.key,date:l.at,lines:[{id:l.key,sku:l.sku}]})),await orders(db,owner,now)))done.add(r.sale)
  }
  return done
}

// Ce que le téléphone doit chercher maintenant, la vente la plus ancienne d'abord. Le même article vendu deux fois le même jour n'est
// cherché qu'une fois : le second attend, puis reçoit le même résultat.
export async function soldToSearch(db,now,{orders=ordersOf}={}){
  const lines=await soldLines(db,now)
  if(!lines.length)return []
  const items=await readFresh(db),open=e=>!e||e.state==='failed'&&(e.again||0)<freshPace.again&&!(Date.parse(e.retry_at||'')>now)
  const toSend=({order})=>!order.packed_at&&saleBucket({status:orderClosure(order)||order.normalized_status,state:order.state,label:orderLabel(order),lines:list(order.items)})==='dispatch'
  const waiting=lines.filter(l=>open(items[l.key])&&toSend(l))
  if(!waiting.length)return []
  const done=await bought(db,lines,now,orders),notes={},rows=[]
  for(const l of waiting){
    const drop=l.draft.fields.drop,link=dropLink(drop.temu),price=Number(drop.cost),sold=parisDay(l.at)
    // Sans lien ou sans ancien prix, rien ne peut être dit « moins cher » ; sans photo de Vinted, rien à chercher.
    const photos=[...new Set([...list(drop.source?.sold),l.line.thumbnail].map(vintedPhoto).filter(Boolean))]
    if(!link||!(price>0)||!photos.length)continue
    const base={sku:l.sku,line:String(l.line.id||''),sold,product:String(drop.sale||link.url),old:{url:link.url,price},at:iso(now)}
    if(done.has(l.key)){notes[l.key]={...base,state:'ordered'};continue}
    const twin=Object.values(items).find(e=>e.sold===sold&&e.product===base.product&&['found','kept','none'].includes(e.state))
    if(twin){
      const better=twin.fresh&&twin.fresh.price<price
      notes[l.key]={...base,state:better?'found':twin.state==='none'?'none':'kept',copy:true,...(better&&{fresh:twin.fresh,saved:gain(price,twin.fresh.price)})};continue
    }
    if(rows.some(r=>r.own.sold===sold&&r.own.product===base.product))continue
    const worn=drop.kind==='clothes',{at:_,...kept}=base
    rows.push({id:'vente:'+l.key,title:text(drop.sold||l.draft.fields.title,200),image:photos[0],...(photos[1]&&{image2:photos[1]}),n:1,order:worn?['shein','temu']:['temu','shein'],done:[],
      own:{...kept,key:l.key,title:text(drop.sold||l.draft.fields.title,200),worn,draft:l.draft.id,again:items[l.key]?(items[l.key].again||0)+1:0}})
  }
  if(Object.keys(notes).length)await change(db,now,all=>Object.assign(all,notes))
  return rows
}
const gain=(before,after)=>Math.round((before-after)*100)/100

// La recherche de cette vente est finie.
export async function saveFresh(db,own,state,now,{hit,why}={}){
  const {key,title:_,worn:__,draft:___,again,...base}=own
  await change(db,now,items=>{
    items[key]={...base,state,at:iso(now),...(state==='found'&&{fresh:{url:hit.url,price:hit.price,shop:hit.shop,title:hit.title,...(hit.goods&&{goods:hit.goods})},saved:gain(base.old.price,hit.price)}),
      ...(why&&{why}),...(state==='failed'&&{again,retry_at:iso(now+freshPace.retry)})}
  })
}
// Les produits Temu trouvés au moment d'une vente, par SKU : une commande passée avec le lien frais est ainsi reconnue.
export async function freshGoods(db){
  const out=new Map()
  for(const e of Object.values(await readFresh(db)))if(e.state==='found'&&e.fresh?.shop==='temu'&&e.fresh.goods)out.set(e.sku,[...new Set([...(out.get(e.sku)||[]),e.fresh.goods])])
  return out
}
// Le lien d'achat frais de chaque ligne vendue, sous son SKU et le numéro de sa ligne.
export const freshLinkKey=(sku,line)=>skuOf(sku)+'|'+String(line??'')
export async function freshLinks(db){
  return new Map(Object.values(await readFresh(db)).filter(e=>e.state==='found'&&e.line).map(e=>[freshLinkKey(e.sku,e.line),dropLink(e.fresh?.url)?.url]).filter(([,url])=>url))
}

// Suivi des commandes passées sur Temu (demandé le 31/12/2026 : « la même chose qu'avec le robot shein pour le suivi des
// commandes passées sur Temu »). Le robot lit la page « Vos commandes » de Temu dans sa fenêtre Temu (temu-orders.mjs) et rend
// la liste ; le site la range, dit où en est chaque commande et la relie aux annonces préparées depuis un concurrent (même
// produit Temu). Rien n'est acheté, annulé ni retourné ici : c'est une lecture.
//   temu-orders          {on, next_at, asked_at, paused_until, reason, waiting, read_at, seen_at, full_at, last, bad, days}
//                        days : les jours qui ont des commandes, du plus récent au plus ancien
//   temu-orders:<jour>   {orders:{<numéro>:{…}}} : les commandes passées ce jour-là (jour de Paris)
//   temu-orders-goods    {<id de l'annonce préparée>:{goods, at}} : le produit Temu de chaque annonce, retrouvé une fois
import {parisDay} from './muse-photos.js'
import {iso,list,queue,read,save,text} from './rival-log.js'
import {freshGoods} from './sold-fresh.js'

const minute=60*1000,hour=60*minute,day=24*hour
// every : écart entre deux lectures. pages : dizaines de commandes lues d'habitude ; first : à la première lecture et une fois
// par jour. login / check : pause quand Temu demande une connexion ou une vérification que personne n'a faite (longue : la
// fenêtre Temu ne s'ouvre pas toutes les trois heures pour rien ; « Relire maintenant » la lève). unread : page
// illisible. waiting : temps pendant lequel « le robot attend devant sa fenêtre » reste affiché. shown : jours de commandes
// affichés (les plus récents). keep : jours gardés dans la liste. scan : jours parcourus une fois si la liste manque.
// resolve : liens de partage suivis par série. link : une commande plus vieille ne sert plus à relier une annonce.
// since : premier jour suivi (jour de Paris). Demandé le 31/12/2026 : « toutes les anciennes ventes temu ne les affiche pas
// ça sert à rien, on commence aujourd'hui ». Une commande passée avant n'est ni rangée, ni affichée, ni reliée à une vente.
export const temuOrdersKey='temu-orders',temuOrdersPace={every:3*hour,pages:3,first:10,login:12*hour,check:12*hour,unread:30*minute,waiting:40*minute,shown:150,keep:500,scan:400,resolve:40,link:45*day,since:'2026-12-31'}
const dayKey=d=>temuOrdersKey+':'+d,goodsKey='temu-orders-goods',locked=queue()
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)
const followed=d=>d>=temuOrdersPace.since
// Pour le robot : il arrête de tourner les pages de Temu dès qu'il arrive à des commandes d'avant (secondes ; deux heures de
// marge, minuit à Paris n'étant pas minuit à Londres).
const sinceSeconds=()=>Math.floor((Date.parse(temuOrdersPace.since+'T00:00:00Z')-2*hour)/1000)
const check=r=>{if(r.error)throw r.error;return r.data},ago=(now,t)=>now-(Date.parse(t||'')||0),seconds=ms=>Math.max(60,Math.ceil(ms/1000))
const readState=async db=>{
  const v=await read(db,temuOrdersKey)
  return {on:v?.on!==false,next_at:v?.next_at||null,asked_at:v?.asked_at||null,paused_until:v?.paused_until||null,reason:v?.reason||null,waiting:v?.waiting?.kind?v.waiting:null,
    read_at:v?.read_at||null,seen_at:v?.seen_at||null,full_at:v?.full_at||null,last:v?.last&&typeof v.last==='object'?v.last:null,bad:Number(v?.bad)||0,
    days:Array.isArray(v?.days)?v.days.filter(validDay):null}
}
const days=(now,n)=>Array.from({length:n},(_,k)=>parisDay(now-k*day))
const chunks=(rows,n)=>Array.from({length:Math.ceil(rows.length/n)},(_,k)=>rows.slice(k*n,k*n+n))
// Les jours qui ont des commandes. La liste est tenue à chaque lecture du robot ; si elle manque (commandes rangées avant
// elle), elle est retrouvée une fois en parcourant les jours un par un. Une commande peut dater de plusieurs mois : l'écran
// ne se limite pas aux dernières semaines.
async function knownDays(db,s,now){
  if(s.days)return s.days
  const found=[]
  for(const part of chunks(days(now,temuOrdersPace.scan),100))found.push(...check(await db.from('scalency_settings').select('id').in('id',part.map(dayKey))).map(r=>String(r.id).slice(temuOrdersKey.length+1)))
  return found.filter(validDay).sort().reverse()
}

// ——— Ce que le robot rend. ———
const whole=v=>Number.isSafeInteger(v)&&v>=0?v:null,digits=(v,min=5)=>typeof v==='string'&&new RegExp('^\\d{'+min+',20}$').test(v)?v:''
const stamp=(v,now)=>{const n=whole(v);return n&&n>1577836800&&n*1000<now+2*day?iso(n*1000):null}
const picture=v=>{try{const u=new URL(v);return u.protocol==='https:'&&/(?:^|\.)kwcdn\.com$/.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}}
const money=v=>{const m=/^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(typeof v==='string'?v.trim():'');return m?Number(m[1]+'.'+(m[2]||'0')):null}
// Où en est la commande, d'après ses colis et ce que Temu écrit. Les codes vus sur de vraies commandes : 4 livrée, 6 remboursée.
export function orderState(o){
  const t=String(o.status_text||'').toLowerCase(),parcels=list(o.parcels)
  if(o.status===6||/rembours/.test(t))return 'refunded'
  if(/annul/.test(t))return 'cancelled'
  if(/retour/.test(t))return 'returned'
  if(o.status===4||/^livr/.test(t)||parcels.length&&parcels.every(p=>p.delivered))return 'delivered'
  if(/attente de paiement|non pay|impay/.test(t))return 'unpaid'
  if(parcels.some(p=>p.tracking||p.delivered)||/exp[ée]di|transit|en route|achemin|en cours de livraison/.test(t))return 'shipped'
  return 'processing'
}
// Une commande rendue par le robot, vérifiée champ par champ. null : ce n'est pas une commande Temu lisible.
export function cleanOrder(o,now){
  const sn=typeof o?.sn==='string'&&/^PO-\d{3}-\d{10,25}$/.test(o.sn)?o.sn:'',at=stamp(o?.time,now)
  if(!sn||!at)return null
  const items=list(o.items).slice(0,60).map(i=>({sn:text(i?.sn,40),goods:digits(i?.goods),sku:digits(i?.sku),title:text(i?.title,200),spec:text(i?.spec,120),
    qty:Math.min(999,Math.max(1,whole(i?.qty)||1)),price:whole(i?.price)===null?null:Math.round(i.price)/100,image:picture(i?.image)})).filter(i=>i.goods)
  if(!items.length)return null
  const parcels=list(o.parcels).slice(0,20).map(p=>({sn:text(p?.sn,40),no:whole(p?.no),status:whole(p?.status),status_text:text(p?.status_text,60),carrier:text(p?.carrier,60),tracking:text(p?.tracking,40).replace(/[^\w-]/g,''),
    delivered:p?.delivered===true,delivered_at:p?.delivered===true?stamp(p?.delivered_at,now):null,eta_from:stamp(p?.eta_from,now+60*day),eta_to:stamp(p?.eta_to,now+60*day),
    goods:list(p?.goods).map(g=>digits(g)).filter(Boolean).slice(0,60)})).filter(p=>p.sn)
  const order={sn,at,status:whole(o.status),status_text:text(o.status_text,60),total:money(o.total),currency:/^[A-Z]{3}$/.test(o.currency||'')?o.currency:'',items,parcels}
  return {...order,state:orderState(order)}
}

// ——— Le robot demande s'il doit lire, puis rend ce qu'il a lu. ———
// Tout ce qui relit puis réécrit l'état passe un par un (robot, réglage, écran).
export const ordersJob=(db,now)=>locked(async()=>{
  const s=await readState(db)
  s.seen_at=iso(now)
  const rest=async wait=>{await save(db,temuOrdersKey,s);return {wait}}
  if(!s.on)return rest(3600)
  if(Date.parse(s.paused_until||'')>now)return rest(Math.min(3600,seconds(Date.parse(s.paused_until)-now)))
  if(Date.parse(s.next_at||'')>now)return rest(Math.min(3600,seconds(Date.parse(s.next_at)-now)))
  // Une lecture demandée et jamais rendue (robot coupé) : elle est redonnée, pas plus d'une fois par quart d'heure.
  if(ago(now,s.asked_at)<15*minute)return rest(600)
  s.asked_at=iso(now)
  await save(db,temuOrdersKey,s)
  return {job:{pages:ago(now,s.full_at)<day?temuOrdersPace.pages:temuOrdersPace.first,since:sinceSeconds()}}
})
export const ordersResult=(db,body,now)=>locked(async()=>{
  const s=await readState(db),done=async more=>{await save(db,temuOrdersKey,{...s,seen_at:iso(now)});return {saved:true,...more}}
  const kind=body?.waiting==='login'||body?.waiting==='check'?body.waiting:''
  // Le robot attend devant sa fenêtre Temu : le site le dit, la lecture n'est pas finie.
  if(kind){s.waiting={kind,at:iso(now)};return done()}
  s.asked_at=null;s.waiting=null
  const problem=text(body?.problem,40)
  if(problem==='login'||problem==='human_check'){
    s.paused_until=iso(now+(problem==='login'?temuOrdersPace.login:temuOrdersPace.check));s.reason=problem
    return done({paused:true})
  }
  if(problem||!Array.isArray(body?.orders)){
    s.bad+=1;s.next_at=iso(now+temuOrdersPace.unread*Math.min(8,s.bad))
    return done()
  }
  const readable=body.orders.slice(0,120).map(o=>cleanOrder(o,now)).filter(Boolean),byDay=new Map()
  // Les commandes d'avant le premier jour suivi sont laissées de côté.
  const orders=readable.filter(o=>followed(parisDay(Date.parse(o.at))))
  // Des commandes rendues mais aucune de lisible : Temu a changé sa page. C'est une page illisible, pas « aucune commande ».
  if(body.orders.length&&!readable.length){s.bad+=1;s.next_at=iso(now+temuOrdersPace.unread*Math.min(8,s.bad));return done()}
  for(const o of orders){const d=parisDay(Date.parse(o.at));if(!byDay.has(d))byDay.set(d,[]);byDay.get(d).push(o)}
  let fresh=0,moved=0
  const before=await knownDays(db,s,now)
  {
    for(const [d,rows] of byDay){
      const doc=await read(db,dayKey(d)),known=doc?.orders&&typeof doc.orders==='object'?doc.orders:{}
      for(const o of rows){
        const old=known[o.sn]
        if(!old)fresh++
        else if(old.state!==o.state)moved++
        // Le jour où l'état a changé est gardé : « expédiée le », « livrée le ».
        known[o.sn]={...o,first_seen:old?.first_seen||iso(now),seen_at:iso(now),changed_at:!old||old.state!==o.state?iso(now):old.changed_at||old.first_seen||iso(now)}
      }
      await save(db,dayKey(d),{orders:known})
    }
  }
  s.days=[...new Set([...before,...byDay.keys()])].sort().reverse().slice(0,temuOrdersPace.keep)
  const pages=whole(body.pages)||1
  if(body.complete===true||pages>=temuOrdersPace.first)s.full_at=iso(now)
  Object.assign(s,{read_at:iso(now),next_at:iso(now+temuOrdersPace.every),paused_until:null,reason:null,bad:0,last:{orders:orders.length,fresh,moved,at:iso(now),since:temuOrdersPace.since}})
  return done({orders:orders.length,fresh})
})

// ——— Pour le site. ———
const goodsOf=link=>{
  try{const u=new URL(link);if(!/(?:^|\.)temu\.com$/.test(u.hostname))return '';const id=u.searchParams.get('goods_id')||u.pathname.match(/-g-(\d{6,20})\.html$/)?.[1]||'';return /^\d{6,20}$/.test(id)?id:''}catch{return ''}
}
// Le produit Temu de chaque annonce préparée depuis un concurrent. Un lien de partage (share.temu.com) ne dit pas le produit :
// il faut le suivre. C'est fait une fois, en arrière-plan (fillGoods), et le résultat est gardé (un lien resté muet est
// réessayé le lendemain). Rend les annonces rangées par produit, et celles dont le produit reste à retrouver.
async function dropGoods(db,owner,now){
  const drafts=check(await db.from('listing_drafts').select('id,state,fields,vinted_id').eq('owner_id',owner).not('fields->>drop','is',null).order('updated_at',{ascending:false}).limit(600))
  const kept=await read(db,goodsKey)||{},byGoods=new Map(),pending=[]
  // L'article a pu être racheté moins cher au moment de sa vente, chez une autre boutique (sold-fresh.js) : ce produit-là compte aussi.
  const fresh=await freshGoods(db).catch(()=>new Map())
  for(const d of drafts){
    const link=String(d.fields?.drop?.temu||'');let goods=goodsOf(link)
    if(!goods&&/^https:\/\/share\.temu\.com\/[A-Za-z0-9_-]{4,40}$/.test(link)){
      const memo=kept[d.id]
      if(memo&&(memo.goods||ago(now,memo.at)<day))goods=digits(memo.goods)
      else pending.push({id:d.id,link})
    }
    for(const one of new Set([goods,...(fresh.get(text(d.fields?.sku,40).toUpperCase())||[])].filter(Boolean)))(byGoods.get(one)||byGoods.set(one,[]).get(one)).push({id:d.id,sku:text(d.fields?.sku,40),title:text(d.fields?.title,120),state:d.state,...(d.vinted_id&&{online:true})})
  }
  return {byGoods,pending,ids:new Set(drafts.map(d=>d.id))}
}
const shareGoods=link=>import('./rival-phone.js').then(m=>m.readShare('temu',link,fetch)).then(share=>share?.goods||'')
let filling=false
// Suit les liens de partage quatre par quatre, sans faire attendre l'écran : une seule série à la fois, `resolve` liens au plus.
// Les annonces supprimées depuis sortent de la mémoire.
function fillGoods(db,pending,ids,now,resolve){
  if(filling||!pending.length||!resolve)return null
  filling=true
  return (async()=>{
    try{
      for(const part of chunks(pending.slice(0,temuOrdersPace.resolve),4)){
        const found=await Promise.all(part.map(d=>Promise.resolve().then(()=>resolve(d.link)).then(goods=>[d.id,digits(goods)],()=>[d.id,''])))
        await locked(async()=>{
          const kept=await read(db,goodsKey)||{}
          for(const [id,goods] of found)kept[id]={goods,at:iso(now)}
          await save(db,goodsKey,Object.fromEntries(Object.entries(kept).filter(([id])=>ids.has(id))))
        })
      }
    }catch(error){console.warn('temu_orders_goods_failed',{code:error?.code||'unknown'})}finally{filling=false}
  })()
}
// Toutes les commandes connues, les plus récentes d'abord, et les annonces préparées rangées par produit Temu.
// Les liens de partage ne sont suivis que s'il y a de quoi relier : une commande récente dont un article n'a pas encore
// d'annonce. background reçoit le travail lancé en arrière-plan (les essais l'attendent).
async function loadOrders(db,user,now,{resolve=shareGoods,background}={}){
  const s=await readState(db),known=await knownDays(db,s,now),all=known.filter(followed)
  // Liste des jours retrouvée : gardée, pour ne pas reparcourir les jours à chaque affichage.
  if(!s.days)await locked(async()=>{const fresh=await readState(db);if(!fresh.days)await save(db,temuOrdersKey,{...fresh,days:known})}).catch(()=>{})
  const [rows,found]=await Promise.all([Promise.all(chunks(all.slice(0,temuOrdersPace.shown),100).map(part=>db.from('scalency_settings').select('id,value').in('id',part.map(dayKey)).then(check))).then(parts=>parts.flat()),
    dropGoods(db,user.id,now).catch(error=>{console.warn('temu_orders_drops_failed',{code:error?.code||'unknown'});return {byGoods:new Map(),pending:[],ids:new Set()}})])
  const orders=rows.flatMap(r=>Object.values(r.value?.orders||{})).sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:a.sn<b.sn?1:-1),drops=found.byGoods
  if(orders.some(o=>ago(now,o.at)<temuOrdersPace.link&&o.items.some(i=>!drops.has(i.goods)))){const job=fillGoods(db,found.pending,found.ids,now,resolve);if(job)background?.(job)}
  return {s,drops,orders}
}
// L'écran « Commandes Temu » : l'état de la lecture, puis les commandes.
export async function listTemuOrders(db,user,now=Date.now(),tools={}){
  const {s,drops,orders:all}=await loadOrders(db,user,now,tools)
  const orders=all.map(o=>({...o,items:o.items.map(i=>({...i,...(drops.get(i.goods)&&{for:drops.get(i.goods).slice(0,4)})}))}))
  const paused=Date.parse(s.paused_until||'')>now,count=state=>orders.filter(o=>o.state===state).length
  return {status:{on:s.on,read_at:s.read_at,seen_at:s.seen_at,next_at:s.on&&!paused?s.next_at:null,paused_until:paused?s.paused_until:null,reason:paused?s.reason:null,
    waiting:s.waiting&&ago(now,s.waiting.at)<temuOrdersPace.waiting?s.waiting.kind:null,
    // Le compte d'une lecture faite avant ce réglage parlait aussi des anciennes commandes : il n'est plus affiché.
    last:s.last?.since===temuOrdersPace.since?s.last:null,since:temuOrdersPace.since,...(s.bad>=2&&{unreadable:true})},
    counts:{processing:count('processing'),shipped:count('shipped'),delivered:count('delivered'),other:orders.length-count('processing')-count('shipped')-count('delivered')},orders}
}
// Pour l'onglet Ventes : sous le SKU de chaque annonce préparée, les commandes Temu en cours ou livrées de son produit.
// Une commande annulée, remboursée, retournée ou pas encore payée ne compte pas : l'article n'arrivera pas.
// Deux annonces du même produit (deux comptes) voient les mêmes commandes : `line` (la ligne de la commande) permet de ne compter
// chaque article qu'une fois, et de compter les deux articles quand une commande a deux modèles du même produit.
export async function temuSkuOrders(db,user,now=Date.now(),tools={}){
  const {drops,orders}=await loadOrders(db,user,now,tools),out={}
  for(const o of orders){
    if(!['processing','shipped','delivered'].includes(o.state))continue
    for(const [line,i] of o.items.entries())for(const d of drops.get(i.goods)||[]){
      if(!d.sku)continue
      const parcel=o.parcels.find(p=>p.goods.includes(i.goods)),lone=!parcel&&o.parcels.length===1?o.parcels[0]:parcel
      const state=parcel?.delivered||o.state==='delivered'?'delivered':parcel?.tracking||o.state==='shipped'?'shipped':'processing'
      ;(out[d.sku]||=[]).push({sn:o.sn,goods:i.goods,line,at:o.at,qty:i.qty,state,eta_from:lone?.eta_from||null,eta_to:lone?.eta_to||null,delivered_at:lone?.delivered_at||null})
    }
  }
  return out
}
// L'interrupteur, et « Relire maintenant » : la prochaine lecture est avancée et la pause levée.
export const configTemuOrders=(db,body,now=Date.now())=>locked(async()=>{
  const s=await readState(db)
  if(typeof body?.on==='boolean')s.on=body.on
  if(body?.now===true)Object.assign(s,{next_at:null,paused_until:null,reason:null,asked_at:null,bad:0})
  await save(db,temuOrdersKey,s)
  return {on:s.on}
})

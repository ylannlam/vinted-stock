import {readShopBoard} from './shop-board.js'
import {readBoardRows} from './team-board.js'
import {readPurchaseMatches,saleArrivals} from './shein-sales.js'
import {readSheinReturns} from './shein-returns.js'
import {readCartRobot} from './shein-cart.js'
import {chainStatus} from './photo-chain-lease.js'
import {starterSummary} from './real-articles.js'
import {arrivalInfo,arrivalMap,deadlineInfo,dressMissing,packStage,parcelLines,stalledSale,withTemuArrivals} from '../src/lib/packing.js'
import {purchaseDay,shiftPurchaseDay} from '../src/lib/dailyPurchases.js'
import {saleBucket} from '../src/lib/shopView.js'
import {isDropSku} from '../src/lib/realArticles.js'
import {returnGroups} from '../src/lib/sheinReturns.js'
import {parisDay} from '../src/lib/publications.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
const statusKey=id=>'collector-status:'+id
const photoOf=sale=>(sale.lines||[]).find(l=>l.photo)?.photo||sale.article?.photo||null

// Où en est chaque vente à envoyer. Une seule case par vente, la plus utile pour savoir quoi faire maintenant :
// robe là et bordereau prêt → à emballer ; robe là sans bordereau → attendre Vinted ; robe en route → rien à faire ;
// aucun achat retrouvé → à commander ; emballée → à déposer.
export function daySales(sales,arrivals,now=Date.now()){
  const due=r=>Date.parse(r.deadline)||Infinity,today=purchaseDay(now)
  const rows=sales.filter(r=>saleBucket(r)==='dispatch').map(r=>{
    const stage=packStage(r),info=arrivalInfo(r,arrivals),limit=deadlineInfo(r.deadline,now)
    // « check » : payée depuis plus d'une semaine sans bordereau ni date limite. Ni à acheter ni à emballer : à vérifier sur Vinted.
    const step=stalledSale(r,today)?'check':stage==='packed'?'drop':info?.state==='arrived'?(stage==='pack'?'pack':'label'):['transit','ordered'].includes(info?.state)?'coming':'buy'
    return {id:r.id,account:r.account,title:r.lines?.[0]?.title||r.article?.title||r.title,photo:photoOf(r),deadline:r.deadline||null,step,late:limit.tone==='late',soon:limit.soon,
      // Colis fermé dont la robe n'est pas là : bordereau imprimé d'avance, ou emballage noté par erreur.
      empty:stage==='packed'&&dressMissing(r,arrivals)}
  }).sort((a,b)=>due(a)-due(b))
  const count=step=>rows.filter(r=>r.step===step).length
  const late=rows.filter(r=>r.late&&r.step!=='drop')
  return {total:rows.length,late:late.length,lateReady:late.filter(r=>r.step==='pack').length,
    // Les colis en retard ont leur propre ligne : ils ne sont pas comptés deux fois.
    pack:rows.filter(r=>r.step==='pack'&&!r.late).length,label:count('label'),coming:count('coming'),buy:count('buy'),check:count('check'),drop:rows.filter(r=>r.step==='drop'&&!r.empty).length,empty:rows.filter(r=>r.empty).length,
    // Échéance d'ici demain et robe pas encore là : la vente risque d'être annulée par Vinted.
    risk:rows.filter(r=>r.soon&&!r.late&&['coming','buy'].includes(r.step)).length,
    next:[...rows.filter(r=>r.step==='pack'),...rows.filter(r=>!['pack','drop','check'].includes(r.step)),...rows.filter(r=>r.step==='check')].slice(0,6)}
}
// Bandeau du haut de l'accueil : ventes d'aujourd'hui et d'hier (jour de Paris), en nombre et en euros.
// Une vente annulée n'est pas comptée ; une vente sans date non plus.
export function daySold(sales,now=Date.now()){
  const today=purchaseDay(now),sum=day=>{
    const rows=(sales||[]).filter(r=>saleBucket(r)!=='closed'&&Number.isFinite(Date.parse(r.date))&&purchaseDay(r.date)===day)
    return {n:rows.length,amount:Math.round(rows.reduce((total,r)=>total+(!r.currency||r.currency==='EUR'?Number(r.amount)||0:0),0)*100)/100}
  }
  return {today:sum(today),yesterday:sum(shiftPurchaseDay(today,-1))}
}
// Panier SHEIN tenu par le robot : ce qui attend le paiement, et ce qui bloque un achat.
export function dayCart(cart,now=Date.now()){
  const lines=Object.values(cart?.lines||{}),n=test=>lines.filter(test).reduce((sum,l)=>sum+(Number(l.quantity)||1),0)
  return {pay:n(l=>l.status==='in_cart'),sku:n(l=>l.status==='hold'&&['sku_missing','size_missing'].includes(l.code)),failed:n(l=>l.status==='failed'),
    // Le robot attend une réponse : peut-être déjà achetée, pièce au stock, robe renvoyée. Les colis emballés sans robe ont leur propre ligne.
    decide:n(l=>l.status==='hold'&&!['sku_missing','size_missing','packed'].includes(l.code)),
    // Sortie du panier depuis plus de deux heures sans commande retrouvée : paiement non passé, ou robe retirée à la main.
    lost:n(l=>l.status==='gone'&&now-Date.parse(l.at)>2*3600000),
    extra:(cart?.extra||[]).length,paused:cart?.paused===true,problem:cart?.problem?.code||null,checked_at:cart?.checked_at||null}
}
// Robots : dernier contact connu. Sans contact récent, l'accueil le dit au lieu de laisser croire que tout tourne.
export function dayRobots({devices,statuses,chain},now=Date.now()){
  const health=new Map(statuses.map(r=>[r.id,r.value]))
  const seen=devices.filter(d=>d.enabled!==false&&/^Robot Windows/.test(d.name||'')).map(d=>({name:d.name,needs:health.get(statusKey(d.id))?.needs||null,at:[d.last_seen_at,health.get(statusKey(d.id))?.seen_at].filter(Boolean).sort((a,b)=>Date.parse(b)-Date.parse(a))[0]||null}))
    .sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0))
  const on=now-Date.parse(seen[0]?.at)<15*60000
  return {shein:{installed:seen.length>0,seen_at:seen[0]?.at||null,on,needs:on?seen[0].needs:null},
    photos:chain?{on:chain.active,stopped:!!chain.stop_at,waiting:chain.waiting,last:chain.last_deposit}:null}
}
const temuOrdersOf=(db,user)=>import('./temu-orders.js').then(m=>m.temuSkuOrders(db,user))
export async function readDay(db,user,role,{now=Date.now(),board=readShopBoard,temu=temuOrdersOf}={}){
  // Une partie illisible n'efface pas le reste de l'accueil : elle est rendue vide et nommée dans « missing ».
  // Durée de chaque partie, écrite en une ligne dans le journal du serveur : c'est ce qui dit quoi accélérer.
  const took={},start=Date.now(),clock=(name,work)=>{const t=Date.now();return Promise.resolve().then(work).finally(()=>{took[name]=Math.max(took[name]||0,Date.now()-t)})}
  const missing=[],safe=(name,run)=>clock(name,run).catch(error=>{console.warn('day_part_failed',{part:name,code:error.code||'unknown'});missing.push(name);return null})
  // Tout part en même temps : le tableau des boutiques, les achats (qui l'attendent) et les lectures qui n'en dépendent pas.
  // Avant, trois étapes s'attendaient l'une l'autre et l'accueil mettait deux secondes.
  const shopRead=clock('boutiques',()=>board(db,user,false))
  const matchRead=safe('achats',()=>readPurchaseMatches(db,user,{board:()=>shopRead}))
  const admin=role==='admin'
  const [shop,matches,received,cart,returns,starters,planning,devices,statuses,chain,lastRead,temuOrders]=await Promise.all([
    shopRead,matchRead,
    safe('réception',()=>readBoardRows(()=>db.from('shein_receipts').select('sale,sale_line,return_stage,physical:items!inner(emplacement,deleted_at)',{count:'exact'}).is('physical.deleted_at',null).not('sale','is',null).order('stock_id'))),
    safe('panier',()=>readCartRobot(db)),
    safe('retours',()=>readSheinReturns(db,undefined,{matches:matchRead})),
    admin?safe('comptes neufs',()=>starterSummary(db,user,now)):null,
    admin?safe('places',async()=>checked(await db.rpc('scalency_publication_planning',{p_owner:user.id,p_day:parisDay(new Date(now)),p_filter:'planned',p_account:null,p_page:0}))):null,
    safe('robots',async()=>checked(await db.from('catalog_collectors').select('id,name,last_seen_at,enabled').is('revoked_at',null))),
    safe('robots',async()=>checked(await db.from('scalency_settings').select('id,value').like('id','collector-status:%'))),
    safe('photos',()=>chainStatus(db,now)),
    safe('robots',async()=>checked(await db.from('shein_sync_runs').select('errors').not('finished_at','is',null).order('finished_at',{ascending:false}).limit(1))),
    // Comme dans Ventes : les commandes Temu disent si l'article est arrivé. Lues seulement s'il y a une vente Temu à envoyer.
    shopRead.then(s=>s.sales.some(r=>saleBucket(r)==='dispatch'&&parcelLines(r).some(l=>isDropSku(l.sku)))?safe('commandes Temu',()=>temu(db,user)):null)
  ])
  console.log('day-parts',JSON.stringify({...took,total:Date.now()-start}))
  const here=(received||[]).filter(p=>!p.return_stage).map(p=>({sale:p.sale,sale_line:p.sale_line,state:'arrived',location:p.physical?.emplacement||null}))
  const known=new Set(here.map(r=>r.sale+'|'+r.sale_line))
  const arrivals=matches?withTemuArrivals(arrivalMap([...here,...saleArrivals(matches).filter(r=>!known.has(r.sale+'|'+r.sale_line))]),shop.sales,temuOrders):null
  const groups=returns&&!returns.sales_unavailable?returnGroups(returns.rows):null
  const open=groups?[...groups.toReturn,...groups.decide]:[]
  // Robes que le retour automatique renverra seul : elles ne sont plus « à décider » en urgence.
  const auto=returns?.auto,handled=new Set(['planned','due'].includes(auto?.state)?auto.ids:[])
  return {at:new Date(now).toISOString(),checkedAt:shop.salesCheckedAt||null,missing:[...new Set(missing)],
    // Sans les achats, l'étape de chaque vente est inconnue : l'écran garde l'ancien décompte au lieu d'inventer « à commander ».
    sales:arrivals?daySales(shop.sales,arrivals,now):null,
    sold:daySold(shop.sales,now),
    cart:cart&&dayCart(cart,now),
    returns:groups&&{open:open.length,value:Math.round(open.reduce((n,r)=>n+(r.expected||0),0)*100)/100,first:open.map(r=>r.deadline).filter(Boolean).sort()[0]||null,
      soon:open.filter(r=>r.daysLeft!=null&&r.daysLeft<=7&&!handled.has(r.id)).length,today:returns.today,
      auto:auto&&auto.state!=='off'?{state:auto.state,sends:auto.mode==='submit',on:auto.on||null,units:auto.units||0,value:auto.value||0,why:auto.why||null,nameless:auto.nameless||0}:null,lateRefunds:groups.returning.filter(r=>r.late).length+(returns.parcels||[]).filter(p=>['move','pay'].includes(p.late)).length,
      // Un retour arrêté ou un colis demandé et jamais déposé : la robe n'est pas remboursée tant que personne n'agit.
      stopped:(returns.lots||[]).filter(l=>['review','uncertain'].includes(l.state)).length,
      // Retour vérifié par le robot, arrêté avant l'envoi : il n'attend plus qu'un oui.
      checked:(returns.lots||[]).filter(l=>l.state==='checked').length,
      // Retour accepté mais bon d'envoi introuvable après deux essais du robot : à imprimer sur SHEIN, sans attendre cinq jours.
      noLabel:(returns.lots||[]).filter(l=>l.state==='submitted'&&l.attempts>=2).length,
      drop:(returns.lots||[]).filter(l=>l.state==='ready').length+(returns.parcels||[]).filter(p=>p.late==='drop'&&!(returns.lots||[]).some(l=>l.state==='ready'&&l.returns?.some(r=>p.ids.includes(r.return_order_id)))).length},
    // Annonces en ligne dont SHEIN n'a plus la taille : vendues, elles ne pourraient pas être achetées.
    soldOut:(()=>{const ads=(shop.groups||[]).flatMap(g=>g.listings).filter(l=>l.soldOut);return {n:ads.length,accounts:[...new Set(ads.map(l=>l.account))].slice(0,6)}})(),
    starters,
    places:planning?.accounts?.map(a=>({account:a.account,login:a.login,posted:a.posted,ready:a.ready,remaining:a.capacity?.remaining??0,limit:a.capacity?.day_limit??0}))||null,
    robots:devices&&statuses?dayRobots({devices,statuses,chain},now):null,
    // Commandes que le robot n'a pas su lire à son dernier passage : leurs robes peuvent manquer partout.
    unread:[...new Set((lastRead?.[0]?.errors||[]).map(e=>e.ref).filter(Boolean))].slice(0,5)}
}

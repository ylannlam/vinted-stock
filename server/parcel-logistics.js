import {readBoardRows} from './team-board.js'
import {readShopBoard} from './shop-board.js'
import {AppError} from './dotb.js'
import {saleChoices,deliveryDay,transitUnits} from '../src/lib/parcelLogistics.js'
import {purchaseDay} from '../src/lib/dailyPurchases.js'
import {readSheinReturns,saveReturnChoice} from './shein-returns.js'
import {linkedOrderLines,matchedTransit,ownedUnits,readPurchaseMatches,saleArrivals} from './shein-sales.js'
import {changeLot,createLot,goneStates,lotActions,lotLabel,readLots} from './shein-return-lots.js'
import {salesStart} from '../src/lib/shopPeriod.js'
import {saleBucket} from '../src/lib/shopView.js'
import {cartActions,changeCart,readCartRobot} from './shein-cart.js'

const messages={piece_deja_recue:'Cet exemplaire a déjà été reçu dans un autre colis.',quantite_invalide:'Vérifie le numéro de l’exemplaire.',
  date_livraison_invalide:'Vérifie la date de livraison réelle du colis.',emplacement_requis:'Indique un emplacement (40 caractères maximum).',
  emplacement_occupe:'Cet emplacement est déjà utilisé.',stock_existant:'Choisis la pièce existante ou confirme que tu as reçu un exemplaire supplémentaire.',
  mauvais_colis:'Cet article appartient à un autre colis.',contenu_a_confirmer:'Vérifie le SKU sur le sachet pour ce colis fractionné.',
  piece_modifiee:'La pièce a changé. Actualise la liste.',vente_indisponible:'Cette vente ne peut plus recevoir cette pièce.',
  vente_deja_affectee:'Tous les exemplaires de cette vente sont déjà affectés.',date_retour_invalide:'Vérifie la date limite indiquée par SHEIN.',
  vente_requise:'Cette pièce est déjà marquée vendue dans Stock physique. Choisis la vente Vinted à laquelle elle part avant de confirmer la réception.'}
function checked({data,error}){
  if(!error)return data
  if(messages[error.message])throw new AppError(messages[error.message],409)
  if(['P0002','P0003','23505','40P01','40001'].includes(error.code))throw new AppError('La commande ou la pièce a changé. Actualise la liste.',409)
  if(['22007','22008','22P02','23514'].includes(error.code))throw new AppError('Vérifie les valeurs saisies.')
  if(error.code==='PGRST202')throw new AppError('Cette action attend la mise à jour de la base de données. Réessaie après son application.',503)
  throw error
}
const fields='stock_id,supplier_line,unit_no,tracking,delivered_on,eligible,return_by,return_stage,account,sale,sale_line,revision,physical:items!inner(id,status,size,emplacement,deleted_at),article:shein_order_items!inner(id,order_ref,sku,title,size,color,photo,quantity,status_text,return_observation)'
async function receipts(db){
  return readBoardRows(()=>db.from('shein_receipts').select(fields,{count:'exact'}).is('physical.deleted_at',null).order('stock_id'))
}
async function lookup(db,tracking){
  tracking=String(tracking||'').trim()
  if(!/^[a-z\d-]{6,40}$/i.test(tracking))throw new AppError('Saisis le numéro de suivi complet du colis.')
  const orders=checked(await db.rpc('shein_lookup_tracking',{p_tracking:tracking}))
  // The SQL lookup lists existing pieces without their status: a piece already « vendu » needs its sale at reception.
  const ids=[...new Set(orders.flatMap(o=>(o.legacy||[]).map(l=>l.id)))],status=new Map()
  for(let start=0;start<ids.length;start+=100)
    for(const row of checked(await db.from('items').select('id,status').in('id',ids.slice(start,start+100))))status.set(row.id,row.status)
  for(const o of orders)for(const l of o.legacy||[])l.status=status.get(l.id)
  return orders
}
// Pièce reprise à la réception alors qu’elle était déjà « vendu », sans vente : la fonction de base ne sait ni l’affecter ni
// confirmer son envoi (elle resterait bloquée dans « À réexpédier »). Ces deux sorties se font ici, sans migration.
const stuck=p=>p?.physical?.status==='vendu'&&!p.sale&&!p.return_stage
const changed=()=>new AppError(messages.piece_modifiee,409)
async function moveStuck(db,id,values){
  const rows=checked(await db.from('items').update(values).eq('id',id).eq('status','vendu').is('deleted_at',null).select('id'))
  if(!rows.length)throw changed()
}
// Panier SHEIN : achats payés, liés à une ligne de vente Scalency encore à envoyer (shein_order_links → ligne archivée → ligne Scalency)
// et pas encore réceptionnés. Deux lectures : les lignes des ventes ouvertes, puis leurs achats avec les réceptions déjà faites.
const paid=['processing','shipped','delivered'],done='cancelled,refunded,returning,returned,expired,suspended,completed,shipped,delivered,ready_for_pickup'
async function paidTransit(db){
  const entries=await readBoardRows(()=>db.from('scalency_order_entries').select('order_id,account_id,login,line_id,archive_line',{count:'exact'})
    .not('archive_line','is',null).gte('order_date',salesStart).or('order_status.is.null,order_status.not.in.('+done+')').order('order_id').order('login').order('line_id'))
  const sales=new Map()
  for(const e of entries){
    const list=sales.get(e.archive_line)||[],sale=String(e.order_id),sale_line=String(e.line_id)
    // The same order can be stored under the account id and under the login: one target per order line.
    if(!list.some(t=>t.sale===sale&&t.sale_line===sale_line))list.push({account:e.account_id,login:e.login,sale,sale_line})
    sales.set(e.archive_line,list)
  }
  const ids=[...sales.keys()],links=[]
  for(let start=0;start<ids.length;start+=40){
    const rows=checked(await db.from('shein_order_links').select('line_id,item:shein_order_items!inner(id,quantity,receipts:shein_receipts(account,sale,sale_line))')
      .in('line_id',ids.slice(start,start+40)).eq('item.present',true).in('item.status',paid))
    for(const row of rows)links.push({item:row.item.id,quantity:row.item.quantity,receipts:row.item.receipts||[],sales:sales.get(row.line_id)||[]})
  }
  return transitUnits(links)
}
// L'ancien lien et l'association par SKU peuvent désigner le même exemplaire : il ne compte qu'une fois.
function mergeTransit([linked,matched]){
  const key=t=>String(t.sale)+'|'+String(t.sale_line),left=linked.map(key)
  return [...linked,...matched.filter(t=>{const at=left.indexOf(key(t));if(at<0)return true;left.splice(at,1);return false})]
}
// Une pièce partie dans un lot de retour n'est plus au stock, même si SHEIN n'a pas encore confirmé. Tant que le lot n'est que
// préparé (en attente, essai réussi, arrêté), la robe est encore sur l'étagère : elle sert une vente au lieu d'être rachetée.
export function withoutLots(pieces,lots){
  const gone=new Map()
  for(const lot of lots)if(goneStates.has(lot.state))for(const i of lot.items||[])gone.set(i.id,(gone.get(i.id)||0)+(Number(i.units)||1))
  return pieces.filter(p=>{const n=!p.sale&&gone.get(p.article?.id);if(!n)return true;gone.set(p.article.id,n-1);return false})
}
// Ce qu'il faut pour savoir quoi acheter, lu sans tolérance : une lecture qui manque arrête le panier automatique.
export async function readCartContext(db,user){
  const board=await readShopBoard(db,user,false)
  const [pieces,linked,matches,lots,stock]=await Promise.all([receipts(db),paidTransit(db),readPurchaseMatches(db,user,{board:async()=>board}),readLots(db),
    readBoardRows(()=>db.from('items').select('id,size,emplacement,shein_url',{count:'exact'}).is('deleted_at',null).eq('status','en_stock').not('shein_url','is',null).order('id'))])
  const received=new Set(pieces.map(p=>p.stock_id)) // déjà suivies par leur réception, avec leur SKU
  return {sales:board.sales,pieces:withoutLots(pieces.filter(p=>!p.return_stage),lots),transit:mergeTransit([linked,matchedTransit(matches)]),returned:matches.returned,
    unclear:matches.unclear,owned:ownedUnits(matches,purchaseDay()),shelf:stock.filter(i=>!received.has(i.id))}
}
// Les commandes Temu rangées sous le SKU de chaque annonce préparée (suivi des commandes Temu).
const temuOrdersOf=(db,user)=>import('./temu-orders.js').then(m=>m.temuSkuOrders(db,user))
export async function parcelLogistics(req,res,{db,user,role,readMatches=readPurchaseMatches,readTemu=temuOrdersOf}){
  res.setHeader('Cache-Control','private, no-store')
  // Sans les ventes, l'écran le dit : « sans vente associée » serait sinon affiché à tort.
  const returnRows=()=>readSheinReturns(db,undefined,{matches:readMatches(db,user).catch(error=>{console.warn('shein_sales_match_failed',{code:error.code||'unknown'});return null})})
  if(req.method==='GET'&&req.query.view==='returns'){
    return res.json(await returnRows())
  }
  // Écran d'emballage : la robe de chaque vente est-elle là ? Une pièce réceptionnée donne aussi son emplacement.
  if(req.method==='GET'&&req.query.view==='arrivals'){
    // Avec l'état du panier SHEIN tenu par le robot : la page Ventes dit pour chaque vente si la robe y est déjà.
    // Et les commandes Temu des articles repris d'un concurrent, lues par le robot (suivi des commandes Temu).
    const [pieces,matches,robot,temu]=await Promise.all([receipts(db),readMatches(db,user),readCartRobot(db).catch(()=>null),
      Promise.resolve().then(()=>readTemu(db,user)).catch(error=>{console.warn('temu_sku_orders_failed',{code:error?.code||'unknown'});return {}})])
    const here=pieces.filter(p=>p.sale&&!p.return_stage).map(p=>({sale:p.sale,sale_line:p.sale_line,state:'arrived',location:p.physical.emplacement||null,ref:p.article.order_ref}))
    const known=new Set(here.map(r=>r.sale+'|'+r.sale_line))
    return res.json({rows:[...here,...saleArrivals(matches).filter(r=>!known.has(r.sale+'|'+r.sale_line))],temu,
      cart:robot&&{paused:!!robot.paused,problem:robot.problem||null,seen_at:robot.seen_at||null,lines:robot.lines||{}}})
  }
  if(req.method==='GET'){
    const cart=req.query.view==='stock'
    // A failed read of the purchases must not hide the stock: `transit:null` makes the cart warn instead of deducting.
    const [pieces,board,orders,transit,robot,lots]=await Promise.all([receipts(db),cart?null:readShopBoard(db,user,false),
      !cart&&req.query.tracking?lookup(db,req.query.tracking):[],
      cart?Promise.all([paidTransit(db),readMatches(db,user).then(matchedTransit).catch(error=>{console.warn('shein_sales_match_failed',{code:error.code||'unknown'});return []})]).then(mergeTransit).catch(error=>{console.warn('logistics_transit_failed',{code:error.code||'unknown'});return null}):null,
      cart?readCartRobot(db).catch(()=>null):null,cart?readLots(db).catch(()=>[]):[]])
    if(cart)return res.json({pieces:withoutLots(pieces.filter(p=>!p.return_stage),lots),transit,robot})
    const associated=await linkedOrderLines(db,[...new Set(orders.flatMap(o=>o.articles.map(i=>i.id)))])
    // Vente retrouvée par SKU et taille, comme dans Ventes : proposée d'office à la réception.
    const matched=orders.length?await readMatches(db,user).catch(error=>{console.warn('shein_sales_match_failed',{code:error.code||'unknown'});return null}):null
    const suggested=Object.fromEntries(orders.flatMap(o=>o.articles.map(i=>[i.id,(matched?.matches.get(i.id)||[]).map(({sale,sale_line})=>({sale,sale_line}))])))
    const choices=new Map()
    for(const article of [...pieces.filter(p=>p.physical.status==='en_stock'||stuck(p)).map(p=>p.article),...orders.flatMap(o=>o.articles)]){
      if(!choices.has(article.id))choices.set(article.id,saleChoices(article,board.sales))
    }
    const linked=pieces.filter(p=>p.sale).map(p=>{const s=board.sales.find(s=>String(s.id)===p.sale&&String(s.accountId||s.account)===p.account)
      // Vinted a déjà scanné le colis : la pièce est partie, sans attendre une deuxième confirmation ici.
      return [p.stock_id,{login:s?.account||p.account,hasLabel:!!s?.hasLabel,shipped:!!s&&['transit','complete'].includes(saleBucket(s))}]})
    return res.json({pieces,orders,associated,suggested,choices:Object.fromEntries(choices),linked:Object.fromEntries(linked),today:purchaseDay()})
  }
  const {op,...params}=req.body||{}
  if(req.method==='POST'&&lotActions.has(op)){
    if(op==='return_lot_label')return res.json(await lotLabel(db,params.id))
    // Une demande envoyée chez SHEIN ne s'annule pas depuis ici : seul l'administrateur la lance.
    if(op!=='return_lot_deposited'&&role!=='admin')throw new AppError('Seul un administrateur peut lancer ou annuler un retour.',403)
    return res.json(op==='return_lot_create'?await createLot(db,params,user,{readRows:returnRows}):await changeLot(db,op,params))
  }
  if(req.method==='POST'&&cartActions.has(op)){
    if(role!=='admin')throw new AppError('Seul un administrateur peut régler le panier automatique.',403)
    return res.json({robot:await changeCart(db,op,params)})
  }
  if(req.method==='POST'&&op==='return_choice')return res.json(await saveReturnChoice(db,params,user))
  if(req.method==='POST'&&op==='return_auto_set'){
    if(role!=='admin')throw new AppError('Seul un administrateur peut régler le retour automatique.',403)
    const {setAuto}=await import('./shein-return-auto.js')
    await setAuto(db,params,user)
    return res.json({saved:true})
  }
  if(req.method!=='POST'||!['receive','assign','send','terms','requested','deposited','refunded','cancel_return'].includes(op))throw new AppError('Action inconnue.')
  // Demande de retour cliquée par erreur : la base remet la pièce en stock seulement si elle est encore « demandée » à cette révision.
  if(op==='cancel_return'){
    const revision=Number(params.revision)
    if(typeof params.id!=='string'||!/^[0-9a-f-]{36}$/i.test(params.id)||!Number.isSafeInteger(revision))throw new AppError('La pièce a changé. Actualise la liste.',409)
    return res.json({id:checked(await db.rpc('shein_cancel_return_request',{p_id:params.id,p_revision:revision}))})
  }
  if(op==='receive'){
    const orders=await lookup(db,params.tracking)
    const order=orders.find(o=>o.articles.some(i=>i.id===params.supplier_line))
    if(!order)throw new AppError('Cette ligne ne figure plus dans cette commande.',409)
    const day=deliveryDay(order.parcel)
    if(day)params.delivered_on=day
    // Same rule as the screen, checked before the SQL function: no reception of a sold piece without its sale.
    if(params.legacy&&!params.sale&&order.legacy?.find(l=>l.id===params.legacy)?.status==='vendu')throw new AppError(messages.vente_requise,409)
  }
  const stockId=typeof params.id==='string'&&/^[0-9a-f-]{36}$/i.test(params.id)
  if(op==='send'&&params.unlinked){
    // Envoi confirmé d’une pièce bloquée : la révision sert de verrou, puis la pièce part comme avec « Confirmer la réexpédition ».
    const row=stockId?checked(await db.from('shein_receipts').select('revision,sale,return_stage,physical:items!inner(status)').eq('stock_id',params.id).maybeSingle()):null
    if(!stuck(row)||row.revision!==Number(params.revision))throw changed()
    const now=new Date().toISOString()
    const held=checked(await db.from('shein_receipts').update({revision:row.revision+1,updated_at:now}).eq('stock_id',params.id).eq('revision',row.revision).is('sale',null).is('return_stage',null).select('stock_id'))
    if(!held.length)throw changed()
    await moveStuck(db,params.id,{status:'envoye',sent_at:now,emplacement:null})
    return res.json({id:params.id})
  }
  if(op==='assign'||(op==='receive'&&params.sale)){
    const article=checked(await (op==='receive'?db.from('shein_order_items').select('sku,size,color').eq('id',params.supplier_line):
      db.from('shein_receipts').select('revision,sale,return_stage,physical:items(status),article:shein_order_items(sku,size,color)').eq('stock_id',params.id)).single())
    const board=await readShopBoard(db,user,false)
    if(!saleChoices(article.article||article,board.sales).some(c=>c.sale===params.sale&&c.account===params.account&&c.sale_line===params.sale_line))
      throw new AppError('La variante ou la vente a changé. Vérifie le SKU, la taille et la couleur.',409)
    if(op==='assign'&&stuck(article)){
      // Affectation d’une pièce bloquée : remise « en stock » le temps de l’appel, puis la fonction de base l’affecte et la repasse « vendu ».
      if(!stockId||article.revision!==Number(params.revision))throw changed()
      // Verrou d’abord : une seule reprise par révision atteint le stock. Sans lui, deux personnes sur la même pièce :
      // la seconde la repasserait « en stock » et le déclencheur effacerait la vente que la première vient d’affecter.
      const held=checked(await db.from('shein_receipts').update({revision:article.revision+1,updated_at:new Date().toISOString()})
        .eq('stock_id',params.id).eq('revision',article.revision).is('sale',null).is('return_stage',null).select('stock_id'))
      if(!held.length)throw changed()
      await moveStuck(db,params.id,{status:'en_stock'})
      try{return res.json({id:checked(await db.rpc('shein_logistics_change',{p_op:op,p_data:{...params,revision:article.revision+1}}))})}
      catch(error){
        // Refus de la base : la pièce retrouve son état, rien n’a changé.
        await db.from('items').update({status:'vendu'}).eq('id',params.id).eq('status','en_stock').then(()=>{},()=>{})
        throw error
      }
    }
  }
  return res.json({id:checked(await db.rpc('shein_logistics_change',{p_op:op,p_data:params}))})
}

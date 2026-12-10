import {readBoardRows} from './team-board.js'
import {readShopBoard} from './shop-board.js'
import {AppError} from './dotb.js'
import {saleChoices,deliveryDay} from '../src/lib/parcelLogistics.js'
import {purchaseDay} from '../src/lib/dailyPurchases.js'

const messages={piece_deja_recue:'Cet exemplaire a déjà été reçu dans un autre colis.',quantite_invalide:'Vérifie le numéro de l’exemplaire.',
  date_livraison_invalide:'Vérifie la date de livraison réelle du colis.',emplacement_requis:'Indique un emplacement (40 caractères maximum).',
  emplacement_occupe:'Cet emplacement est déjà utilisé.',stock_existant:'Choisis la pièce existante ou confirme que tu as reçu un exemplaire supplémentaire.',
  mauvais_colis:'Cet article appartient à un autre colis.',contenu_a_confirmer:'Vérifie le SKU sur le sachet pour ce colis fractionné.',
  piece_modifiee:'La pièce a changé. Actualise la liste.',vente_indisponible:'Cette vente ne peut plus recevoir cette pièce.',
  vente_deja_affectee:'Tous les exemplaires de cette vente sont déjà affectés.',date_retour_invalide:'Vérifie la date limite indiquée par SHEIN.'}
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
  return checked(await db.rpc('shein_lookup_tracking',{p_tracking:tracking}))
}
async function linkedOrderLines(db,ids){
  const result={}
  for(let start=0;start<ids.length;start+=40){
    const links=checked(await db.from('shein_order_links').select('item_id,line_id').in('item_id',ids.slice(start,start+40)))
    for(let j=0;j<links.length;j+=40){
      const chunk=links.slice(j,j+40),lineIds=chunk.map(l=>l.line_id)
      const entries=checked(await db.from('scalency_order_entries').select('order_id,account_id,login,line_id,archive_line,order_status').in('archive_line',lineIds))
      const legacy=checked(await db.from('workspace_sales').select('id,order,source,stage').in('id',lineIds))
      for(const link of chunk){
        const bound=entries.filter(e=>e.archive_line===link.line_id)
        const archived=legacy.find(l=>l.id===link.line_id)
        const rows=result[link.item_id]??=[]
        if(bound.length)rows.push(...bound.map(e=>({sale:String(e.order_id),line:String(e.line_id),account:e.account_id,login:e.login,status:e.order_status})))
        else if(archived)rows.push({sale:archived.order?.transaction_id||archived.id,login:archived.order?.account_login,status:archived.order?.status||archived.stage})
      }
    }
  }
  return result
}
export async function parcelLogistics(req,res,{db,user}){
  res.setHeader('Cache-Control','private, no-store')
  if(req.method==='GET'){
    const cart=req.query.view==='stock'
    const [pieces,board,orders]=await Promise.all([receipts(db),cart?null:readShopBoard(db,user,false),
      !cart&&req.query.tracking?lookup(db,req.query.tracking):[]])
    if(cart)return res.json({pieces:pieces.filter(p=>!p.return_stage)})
    const associated=await linkedOrderLines(db,[...new Set(orders.flatMap(o=>o.articles.map(i=>i.id)))])
    const choices=new Map()
    for(const article of [...pieces.filter(p=>p.physical.status==='en_stock').map(p=>p.article),...orders.flatMap(o=>o.articles)]){
      if(!choices.has(article.id))choices.set(article.id,saleChoices(article,board.sales))
    }
    const linked=pieces.filter(p=>p.sale).map(p=>{const s=board.sales.find(s=>String(s.id)===p.sale&&String(s.accountId||s.account)===p.account)
      return [p.stock_id,{login:s?.account||p.account,hasLabel:!!s?.hasLabel}]})
    return res.json({pieces,orders,associated,choices:Object.fromEntries(choices),linked:Object.fromEntries(linked),today:purchaseDay()})
  }
  const {op,...params}=req.body||{}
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
  }
  if(op==='assign'||(op==='receive'&&params.sale)){
    const article=checked(await (op==='receive'?db.from('shein_order_items').select('sku,size,color').eq('id',params.supplier_line):
      db.from('shein_receipts').select('article:shein_order_items(sku,size,color)').eq('stock_id',params.id)).single())
    const board=await readShopBoard(db,user,false)
    if(!saleChoices(article.article||article,board.sales).some(c=>c.sale===params.sale&&c.account===params.account&&c.sale_line===params.sale_line))
      throw new AppError('La variante ou la vente a changé. Vérifie le SKU, la taille et la couleur.',409)
  }
  return res.json({id:checked(await db.rpc('shein_logistics_change',{p_op:op,p_data:params}))})
}

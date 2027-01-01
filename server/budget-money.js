// L'argent du Budget (demandé le 01/01/2027 : « tu affiches seulement ce que j'ai retiré », « inclure les dépenses Temu »).
// Revenus : seulement les ventes terminées, le jour où elles le sont devenues. Avant, l'argent est encore chez Vinted : il est
// rendu à part (`pending`). Une vente annulée, remboursée ou en retour n'est nulle part.
import {orderClosure,preferOrder} from '../src/lib/scalencyOrderStatus.js'
import {parisDay} from '../src/lib/publications.js'
import {salesStart} from '../src/lib/shopPeriod.js'
import {readAll,readParts} from './paged-read.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const cents=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))||Number(v)<0?null:Math.round(Number(v)*100)
const sum=rows=>rows.reduce((a,b)=>a+b,0)
// Payée par l'acheteuse, pas encore terminée.
const waiting=new Set(['payment_received','label_sent','packed','shipped','ready_for_pickup','delivered'])
const saleKey=(account,id)=>String(account||'').toLowerCase()+'\n'+id

// orders : copie des commandes Scalency. lines : scalency_budget_income (une ligne par article, frais notés déjà retirés).
// costs : frais et remboursements notés sur une vente. archive : état des anciennes ventes, par ligne.
export function saleMoney({orders=[],lines=[],costs=[],archive=[]}){
  const byOrder=new Map(),noted=new Map(),olds=new Map(archive.map(a=>[a.id,a])),live=new Map(),out={received:[],pending:[],unread:0}
  for(const l of lines)if(l.order_key){const k=saleKey(l.account,l.order_key);if(!byOrder.has(k))byOrder.set(k,[]);byOrder.get(k).push(l)}
  for(const c of costs)if(c.fees_amount!=null||c.refund_amount!=null)noted.set(String(c.order_id),(noted.get(String(c.order_id))||0)+(cents(c.fees_amount)||0)+(cents(c.refund_amount)||0))
  // La même vente peut avoir deux copies (nouveau numéro chez Scalency, ancien et nouvel identifiant de compte) : la plus récente seule.
  for(const o of orders){
    const k=o.tx?'tx\n'+o.tx:saleKey(o.account,o.id),old=live.get(k)
    if(!old||preferOrder(o,old))live.set(k,o)
  }
  const put=(done,row,net)=>{
    if(net===null){out.unread++;return}
    if(net)(done?out.received:out.pending).push({...row,type:net<0?'out':'in',cat:'Vente Vinted',source:'vinted',amount:Math.abs(net)/100,...(!done&&{pending:true})})
  }
  for(const o of live.values()){
    const done=o.normalized_status==='completed'
    if(orderClosure(o)||!done&&!waiting.has(o.normalized_status)||o.currency&&o.currency!=='EUR')continue
    const mine=byOrder.get(saleKey(o.account,o.id))||[],prices=(o.items||[]).map(i=>cents(i.selling_price))
    const gross=prices.length&&!prices.includes(null)?sum(prices):null,net=mine.length?sum(mine.map(l=>Math.round(Number(l.amount)*100)*(l.type==='out'?-1:1))):null
    const kept=noted.has(String(o.id))?noted.get(String(o.id)):gross!==null&&net!==null&&mine.length===prices.length?Math.max(0,gross-net):0
    // Le montant versé est déjà net : rien n'en est retiré. Vide chez Scalency : le prix convenu, moins ce qui a été noté.
    const payout=cents(o.payout)||null,paid=cents(o.subtotal)??gross,sold=parisDay(o.order_date||o.sort_at),ended=done&&Number.isFinite(Date.parse(o.status_updated_at))?parisDay(o.status_updated_at):sold
    put(done,{id:'vinted-'+(o.tx||o.account+'-'+o.id),line_id:mine[0]?.line_id||'scalency-order/'+o.account+'/'+o.id,line_ids:mine.map(l=>l.line_id),order_key:String(o.id),account:o.account,
      label:o.title||mine[0]?.label||'Article sans titre',date:done?ended:sold,sold},payout??(paid===null?net:paid-kept))
  }
  // Anciennes ventes, d'avant Scalency. Si Scalency connaît la vente, c'est lui qui décide.
  for(const l of lines){
    const old=!l.order_key&&olds.get(l.line_id)
    if(l.order_key||old&&old.tx&&live.has('tx\n'+old.tx)||old&&orderClosure({status:old.status}))continue
    put(old?.status==='completed',{id:l.id,line_id:l.line_id,line_ids:[l.line_id],order_key:null,account:l.account,label:l.label,date:l.date,sold:l.date},Math.round(Number(l.amount)*100)*(l.type==='out'?-1:1))
  }
  const newest=(a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)
  out.received.sort(newest);out.pending.sort(newest)
  return out
}
export async function readSaleMoney(db){
  const fields='id:remote_id,account,sort_at,tx:payload->>vinted_transaction_id,title:payload->>title,normalized_status:payload->>normalized_status,status_fr:payload->>status_fr,state:payload->>state,'+
    'status_updated_at:payload->>status_updated_at,order_date:payload->>order_date,subtotal:payload->>subtotal,payout:payload->>payout,currency:payload->>currency,items:payload->items'
  const [orders,lines,costs]=await Promise.all([
    readAll(()=>db.from('scalency_records').select(fields).eq('kind','orders').gte('sort_at',salesStart).order('account').order('remote_id')),
    Promise.resolve(db.rpc('scalency_budget_income')).then(check).then(rows=>rows||[]),
    readAll(()=>db.from('scalency_sale_costs').select('order_id,line_id,fees_amount,refund_amount').order('order_id').order('line_id'))])
  const ids=[...new Set(lines.filter(l=>!l.order_key).map(l=>l.line_id))]
  const archive=(await readParts(ids,part=>Promise.resolve(db.from('sales_lines').select('id,order:sales_orders(transaction_id,status)').in('id',part)).then(check))).flat()
    .map(l=>({id:l.id,tx:l.order?.transaction_id||null,status:l.order?.status||null}))
  return saleMoney({orders,lines,costs,archive})
}

// Commandes Temu lues par le robot (server/temu-orders.js), une fois chacune, au jour de la commande.
// Pas payée ou annulée : rien. Remboursée : la dépense, puis le remboursement, comme chez SHEIN. Remboursée en partie : Temu ne
// dit pas combien, la commande est à vérifier. Montant illisible ou autre monnaie : comptée dans `unread`, jamais inventée.
export function temuMoney(orders=[]){
  const expenses=[],refunds=[];let unread=0
  for(const o of new Map(orders.map(o=>[o.sn,o])).values()){
    if(['cancelled','unpaid'].includes(o.state))continue
    const part=o.state==='refunded'&&/partiel|en partie/i.test(o.status_text||''),back=o.state==='refunded'&&!part
    if(!(o.total>0)||o.currency!=='EUR'){if(!back)unread++;continue}
    const date=parisDay(o.at),more=(o.items||[]).length-1,label=(o.items?.[0]?.title||'Commande Temu')+(more>0?' + '+more+' article'+(more>1?'s':''):'')
    expenses.push({id:'temu-'+o.sn,date,type:'out',cat:'Stock Temu',label,amount:o.total,source:'temu',order_ref:o.sn,review_required:part})
    if(back)refunds.push({id:'temu-refund-'+o.sn,date:o.changed_at&&o.changed_at!==o.first_seen?parisDay(o.changed_at):date,type:'in',cat:'Remboursement Temu',label,amount:o.total,source:'temu',order_ref:o.sn})
  }
  return {expenses,refunds,unread}
}
// resolve null : l'affichage du Budget ne fait suivre aucun lien Temu.
export async function readTemuMoney(db,user,now=Date.now()){
  const {listTemuOrders}=await import('./temu-orders.js'),{orders,status}=await listTemuOrders(db,user,now,{resolve:null})
  return {...temuMoney(orders),since:status.since,read_at:status.read_at}
}

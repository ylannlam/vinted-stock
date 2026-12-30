import {purchaseDay,purchaseSize} from './dailyPurchases.js'
import {sheinProduct,sheinSearchUrl} from './catalog.js'
import {saleBucket} from './shopView.js'
import {stockMatch} from './parcelLogistics.js'
import {isRealSku,isDropSku} from './realArticles.js'
import {closedLine} from './scalencyOrderStatus.js'
import {stalledSale} from './packing.js'

// « unknown_product » : Scalency ne reconnaît pas l’article vendu, mais la robe reste à acheter. Elle va au panier, signalée.
const pending=state=>state==='to_order'||state==='unknown_product'
export const isPacked=sale=>!!(sale.packed||sale.localPacked||sale.status==='packed')
const dated=sale=>sale.date&&Number.isFinite(Date.parse(sale.date))
const saleId=sale=>JSON.stringify([sale.accountId||sale.account,sale.id])

// Par défaut : tout ce qui reste à commander jusqu’au jour choisi inclus ; « only » limite au seul jour.
// « packed » : à l'inverse, seulement les colis déjà marqués emballés. Leur robe n'a peut-être jamais été achetée.
// « today » : le vrai jour, quand « day » est un jour choisi dans le passé.
export function scalencyPurchaseCart(sales,day,{only=false,packed=false,today=day}={}){
  const groups=new Map(),incomplete=[],stalled=[]
  let units=0,orders=0,late=0
  for(const sale of sales){
    if(!dated(sale))continue
    const sold=purchaseDay(sale.date)
    if(only?sold!==day:sold>day)continue
    if(isPacked(sale)!==packed||saleBucket(sale)!=='dispatch')continue
    // Payée depuis plus d'une semaine sans bordereau ni date limite : rien à acheter tant que Vinted ne l'a pas fait avancer.
    if(stalledSale(sale,today)){stalled.push(sale);continue}
    // Un article réel est déjà chez l'utilisateur, un article Temu se commande sur Temu : jamais au panier SHEIN.
    const off=line=>isRealSku(line.sku)||isDropSku(line.sku)
    if(sale.lines.length&&sale.lines.every(off))continue
    const lines=sale.lines.filter(line=>(packed?!closedLine(line):pending(line.state||sale.state))&&!off(line))
    if(!lines.length){
      if(!packed&&!sale.lines.length&&pending(sale.state))incomplete.push(sale)
      continue
    }
    orders++
    if(sold<day)late++
    for(const [index,line] of lines.entries()){
      const sku=String(line.sku||'').trim(),size=String(line.size||'').trim(),color=String(line.color||'').trim()
      const product=sheinProduct(line.supplierUrl)||sheinProduct(sku)
      const search=sheinSearchUrl(sku)
      const title=line.title||sale.title||'Article vendu'
      const reference=search?sku:''
      const key=JSON.stringify([reference.toLowerCase(),product?.supplier_id||'',purchaseSize(size),color.toLowerCase()||title.toLowerCase(),
        (!size||(!reference&&!product))?[sale.accountId,sale.id,line.id,index]:null])
      const quantity=Number(line.quantity??1)
      if(!Number.isSafeInteger(quantity)||quantity<=0){
        if(!incomplete.includes(sale))incomplete.push(sale)
        continue
      }
      const group=groups.get(key)||{key,title,sku:reference,size,color,product:product?.supplier_url,search,photo:line.photo,quantity:0,sales:[],entries:[],since:sold,unknown:false}
      group.quantity+=quantity
      if((line.state||sale.state)==='unknown_product')group.unknown=true
      if(!group.sales.includes(sale))group.sales.push(sale)
      group.entries.push({sale,line:line.id,day:sold,quantity})
      if(sold<group.since)group.since=sold
      groups.set(key,group)
      units+=quantity
    }
  }
  // Les ventes du jour choisi d’abord, puis les retards du plus ancien au plus récent.
  const list=[...groups.values()].map(g=>({...g,late:g.since<day,fresh:g.entries.some(e=>e.day===day)}))
    .sort((a,b)=>Number(b.fresh)-Number(a.fresh)||a.since.localeCompare(b.since))
  return {groups:list,units,orders,late,incomplete,stalled}
}

// Ce que sont devenues les ventes d’un jour : le panier explique une vente absente au lieu de rester vide.
// `remaining` = les ventes après déduction des pièces en stock affectées et des achats SHEIN en route.
export function cartDaySummary(sales,remaining,day){
  const out={sold:0,order:0,covered:0,ready:0,packed:0,sent:0,closed:0,other:0}
  for(const {fate} of cartDaySales(sales,remaining,day)){out.sold++;out[fate]++}
  return out
}
// Les ventes d’un jour, une par une, avec ce que chacune est devenue (fate) : à commander (order), couverte par le stock ou un
// achat SHEIN en route (covered), prête chez Scalency (ready), emballée (packed), expédiée (sent), annulée ou en incident
// (closed), à vérifier (other). Celles qui restent à commander d’abord, puis de la plus récente à la plus ancienne.
const fates=['order','covered','ready','packed','sent','closed','other']
export function cartDaySales(sales,remaining,day){
  const left=new Map(remaining.map(s=>[saleId(s),s])),out=[]
  for(const sale of sales){
    if(!dated(sale)||purchaseDay(sale.date)!==day)continue
    const bucket=saleBucket(sale),rest=left.get(saleId(sale))
    out.push({sale,fate:bucket==='closed'?'closed':bucket==='other'?'other':bucket!=='dispatch'?'sent':isPacked(sale)?'packed':!rest?'covered':
      (rest.lines.length?rest.lines.some(l=>pending(l.state||rest.state)):pending(rest.state))?'order':
      // Il ne reste que des lignes annulées ou prêtes : ce qui était à commander a été couvert.
      (sale.lines||[]).some(l=>pending(l.state||sale.state))?'covered':'ready'})
  }
  return out.sort((a,b)=>fates.indexOf(a.fate)-fates.indexOf(b.fate)||Date.parse(b.sale.date)-Date.parse(a.sale.date))
}

// Répartit les pièces physiques disponibles entre les lignes du panier, chaque pièce ne servant qu’une fois :
// d’abord les correspondances complètes (SKU, taille, couleur), puis celles dont une variante manque (« à confirmer »).
// Seules les pièces certaines sont déduites des achats : une pièce à confirmer reste une candidate tant que l’opérateur ne l’a pas vérifiée.
export function cartStock(groups,pieces){
  const used=new Set(),plan=new Map(groups.map(g=>[g.key,[]]))
  for(const level of ['sure','unsure'])for(const g of groups){
    const picked=plan.get(g.key)
    for(const p of pieces){
      if(picked.length>=g.quantity)break
      if(used.has(p.stock_id)||stockMatch(p.article||{},g)!==level)continue
      used.add(p.stock_id)
      picked.push({piece:p,sure:level==='sure',missing:[!(p.article?.size&&g.size)&&'taille',!(p.article?.color&&g.color)&&'couleur'].filter(Boolean)})
    }
  }
  return new Map(groups.map(g=>{
    const picked=plan.get(g.key),sure=picked.filter(p=>p.sure).length
    return [g.key,{pieces:picked,buy:g.quantity-sure,unsure:picked.length-sure}]
  }))
}

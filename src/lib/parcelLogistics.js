import {closedLine} from './scalencyOrderStatus.js'
import {purchaseDay,purchaseSize,shiftPurchaseDay} from './dailyPurchases.js'
import {saleBucket} from './shopView.js'

const norm=v=>String(v??'').normalize('NFKC').trim().toLowerCase()
export const saleKey=(account,sale,line)=>JSON.stringify([account,sale,line].map(String))
export function sameVariant(a,b){
  return !!a.sku&&norm(a.sku)===norm(b.sku)&&
    (!a.size||!b.size||purchaseSize(a.size)===purchaseSize(b.size))&&
    (!a.color||!b.color||norm(a.color)===norm(b.color))
}
// Pièce physique face à une ligne à acheter : 'sure' si taille et couleur sont connues des deux côtés et concordent,
// 'unsure' si l’une manque (correspondance à confirmer), null si incompatible.
export function stockMatch(piece,wanted){
  if(!sameVariant(piece,wanted))return null
  return String(piece.size||'').trim()&&String(wanted.size||'').trim()&&String(piece.color||'').trim()&&String(wanted.color||'').trim()?'sure':'unsure'
}
export function saleChoices(article,sales){
  return sales.filter(s=>saleBucket(s)==='dispatch').flatMap(s=>s.lines
    .filter(l=>l.id!=null&&sameVariant(article,l)&&!closedLine(l)&&l.state!=='shipped')
    .map(l=>({account:String(s.accountId||s.account),sale:String(s.id),sale_line:String(l.id),login:s.account,
      size:l.size,color:l.color,title:l.title,quantity:Number(l.quantity||1),hasLabel:s.hasLabel,
      key:saleKey(s.accountId||s.account,s.id,l.id)})))
}
export function deliveryDay(parcel){
  if(!parcel.delivered)return ''
  const event=(parcel.events||[]).filter(e=>e.at&&Number.isFinite(Date.parse(e.at))&&
    /^(?:cher client,\s+)?(?:(?:le|votre)\s+)?(?:(?:colis|commande)\s+)?(?:(?:a été|est)\s+)?(?:marquée?\s+(?:comme\s+)?)?(?:livrée?|distribuée?|livraison\s+(?:effectuée|réussie|terminée)|delivered|delivery successful)(?:[\s.,!:-]|$)/i.test(String(e.text||'').trim())&&
    !/non livré|pas livré|sera livré|doit être livré|échec|attempt|failed|point relais|point de retrait/i.test(e.text)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0]
  return event?purchaseDay(event.at):''
}
export function returnInfo(r,today=purchaseDay()){
  const observation=r.article?.return_observation||{}
  const eligible=r.eligible??observation.eligible
  const confirmed=r.return_by||observation.deadline
  // Délai lu sur SHEIN pour cet article (14 jours pour certains), compté depuis la livraison réelle ; 30 jours sinon.
  const days=observation.basis!=='order'&&observation.days||30
  const deadline=confirmed||shiftPurchaseDay(r.delivered_on,days)
  const day20=shiftPurchaseDay(r.delivered_on,Math.min(20,Math.max(0,days-7)))
  const actionDay=day20<deadline?day20:deadline
  return {deadline,actionDay,eligible,due:eligible!==false&&today>=actionDay,estimated:!confirmed&&!(observation.days&&observation.basis!=='order')}
}
export const orderPage=ref=>'https://fr.shein.com/user/orders/detail/'+encodeURIComponent(ref)

// Même ligne de vente : le compte est reconnu par son identifiant Scalency ou par son pseudo.
const sameLine=(a,b)=>String(a.sale)===String(b.sale)&&String(a.sale_line)===String(b.sale_line)&&
  [a.account,a.login].some(x=>x!=null&&x!==''&&[b.account,b.login].some(y=>y!=null&&norm(x)===norm(y)))
// Exemplaires payés chez SHEIN, liés à une ligne de vente précise et pas encore réceptionnés.
// links : un par association shein_order_links, {item,quantity,receipts:[{account,sale,sale_line}],sales:[{account,login,sale,sale_line}]}.
// Une réception consomme un exemplaire de sa ligne SHEIN : celui de sa propre vente si la pièce y est affectée, sinon le dernier lié.
export function transitUnits(links){
  const items=new Map()
  for(const l of links){
    const row=items.get(l.item)||{quantity:Number(l.quantity||1),receipts:l.receipts||[],links:[]}
    row.links.push(l);items.set(l.item,row)
  }
  const units=[]
  for(const {quantity,receipts,links:open} of items.values()){
    for(const r of receipts)if(r.sale){
      const at=open.findIndex(l=>l.sales.some(t=>sameLine(t,r)))
      if(at>=0)open.splice(at,1)
    }
    // Un lien = un exemplaire. S’il mène à plusieurs lignes de vente, on ne sait pas laquelle il couvre : rien n’est déduit.
    units.push(...open.slice(0,Math.max(0,quantity-receipts.length)).flatMap(l=>l.sales.length===1?l.sales:[]))
  }
  return units
}
// transit : exemplaires de transitUnits ; ils couvrent leur ligne comme une pièce déjà affectée.
export function uncoveredSales(sales,pieces,transit=[]){
  const assigned=new Map()
  for(const p of pieces)if(p.sale){
    const key=saleKey(p.account,p.sale,p.sale_line)
    assigned.set(key,(assigned.get(key)||0)+1)
  }
  return sales.flatMap(s=>{
    const lines=s.lines.flatMap(l=>{
      const on={account:s.accountId,login:s.account,sale:s.id,sale_line:l.id}
      const count=(assigned.get(saleKey(s.accountId||s.account,s.id,l.id))||0)+transit.filter(t=>sameLine(t,on)).length
      const quantity=Number(l.quantity??1)-count
      return quantity<=0?[]:[{...l,quantity}]
    })
    return s.lines.length&&!lines.length?[]:[{...s,lines}]
  })
}

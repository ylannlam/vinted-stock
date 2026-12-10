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
    /^(?:(?:le|votre)\s+)?(?:colis\s+)?(?:(?:a été|est)\s+)?(?:livrée?|distribuée?|delivered|delivery successful)(?:[\s.,!:-]|$)/i.test(String(e.text||'').trim())&&
    !/non livré|pas livré|sera livré|doit être livré|échec|attempt|failed|point relais|point de retrait/i.test(e.text)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0]
  return event?purchaseDay(event.at):''
}
export function returnInfo(r,today=purchaseDay()){
  const observation=r.article?.return_observation||{}
  const eligible=r.eligible??observation.eligible
  const confirmed=r.return_by||observation.deadline
  const deadline=confirmed||shiftPurchaseDay(r.delivered_on,30)
  const day20=shiftPurchaseDay(r.delivered_on,20)
  const actionDay=day20<deadline?day20:deadline
  return {deadline,actionDay,eligible,due:eligible!==false&&today>=actionDay,estimated:!confirmed}
}
export const orderPage=ref=>'https://fr.shein.com/user/orders/detail/'+encodeURIComponent(ref)

export function uncoveredSales(sales,pieces){
  const assigned=new Map()
  for(const p of pieces)if(p.sale){
    const key=saleKey(p.account,p.sale,p.sale_line)
    assigned.set(key,(assigned.get(key)||0)+1)
  }
  return sales.flatMap(s=>{
    const lines=s.lines.flatMap(l=>{
      const count=assigned.get(saleKey(s.accountId||s.account,s.id,l.id))||0
      const quantity=Number(l.quantity??1)-count
      return quantity<=0?[]:[{...l,quantity}]
    })
    return s.lines.length&&!lines.length?[]:[{...s,lines}]
  })
}

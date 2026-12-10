import {purchaseDay,purchaseSize} from './dailyPurchases.js'
import {sheinProduct,sheinSearchUrl} from './catalog.js'
import {saleBucket} from './shopView.js'
import {stockMatch} from './parcelLogistics.js'

// Par défaut : tout ce qui reste à commander jusqu’au jour choisi inclus ; « only » limite au seul jour.
export function scalencyPurchaseCart(sales,day,{only=false}={}){
  const groups=new Map(),incomplete=[]
  let units=0,orders=0,late=0
  for(const sale of sales){
    if(!sale.date||!Number.isFinite(Date.parse(sale.date)))continue
    const sold=purchaseDay(sale.date)
    if(only?sold!==day:sold>day)continue
    if(sale.packed||sale.status==='packed'||saleBucket(sale)!=='dispatch')continue
    const lines=sale.lines.filter(line=>(line.state||sale.state)==='to_order')
    if(!lines.length){
      if(!sale.lines.length&&sale.state==='to_order')incomplete.push(sale)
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
      const group=groups.get(key)||{key,title,sku:reference,size,color,product:product?.supplier_url,search,photo:line.photo,quantity:0,sales:[],entries:[],since:sold}
      group.quantity+=quantity
      if(!group.sales.includes(sale))group.sales.push(sale)
      group.entries.push({sale,line:line.id,day:sold})
      if(sold<group.since)group.since=sold
      groups.set(key,group)
      units+=quantity
    }
  }
  const list=[...groups.values()].map(g=>({...g,late:g.since<day})).sort((a,b)=>a.since.localeCompare(b.since))
  return {groups:list,units,orders,late,incomplete}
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

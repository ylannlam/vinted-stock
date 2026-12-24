import {purchaseDay,sameSize,shiftPurchaseDay} from './dailyPurchases.js'
import {closedLine} from './scalencyOrderStatus.js'
import {saleBucket} from './shopView.js'
import {returnStage} from './sheinReturns.js'

const norm=v=>String(v??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\s+/g,'')
const paid=new Set(['processing','shipped','delivered'])
export const purchaseWindow=10
// Une vente encore à envoyer attend toujours sa robe : son achat peut arriver plus tard que dix jours après elle.
const windowOf=line=>line.ref.bucket==='dispatch'?20:purchaseWindow
const boughtFor=(item,line)=>line.day<=item.order_date&&item.order_date<=shiftPurchaseDay(line.day,windowOf(line))
const maybeBought=i=>['unknown','unpaid'].includes(i.status)||i.status==='exception'&&Number(i.quantity||1)>1&&String(i.status_text||'').includes(' · ')&&!returnStage(i.status_text)
const lineKey=(sale,line)=>JSON.stringify([String(sale),String(line)])
// Même article : SKU identique, puis taille identique et connue des deux côtés. Une couleur inconnue ne bloque pas
// (le SKU SHEIN est propre à une couleur), deux couleurs différentes si.
export function sameArticle(item,line){
  if(!item.sku||norm(item.sku)!==norm(line.sku))return 'no'
  if(item.color&&line.color&&norm(item.color)!==norm(line.color))return 'no'
  if(!item.size||!line.size)return 'unsure'
  return sameSize(item.size,line.size)?'yes':'no'
}
// Associe chaque exemplaire acheté chez SHEIN à une ligne de vente encore valable.
// items : {id,sku,size,color,quantity,status,order_date} ; sales : ventes du tableau Scalency ;
// fixed : {item,sale,sale_line,origin} déjà établis (réception, ancien lien) ; held : anciens liens dont la vente n’est plus lisible.
// Une vente annulée ou retournée libère son achat : il redevient « à décider ».
export function matchPurchases({items,sales,fixed=[],held={}}){
  const lines=new Map()
  for(const s of sales){
    if(saleBucket(s)==='closed')continue
    for(const l of s.lines||[]){
      if(l.id==null||closedLine(l))continue
      const quantity=Number(l.quantity??1)
      if(quantity>0)lines.set(lineKey(s.id,l.id),{...l,left:quantity,day:purchaseDay(s.date),
        ref:{sale:String(s.id),sale_line:String(l.id),units:quantity,account:String(s.accountId||s.account),login:s.account,title:l.title||s.title||'',
          size:l.size||'',date:purchaseDay(s.date),status:s.status||'',label:s.label||'',bucket:saleBucket(s)}})
    }
  }
  const result=new Map(),rows=items.map(i=>({...i,left:Math.max(0,Number(i.quantity||1)-(held[i.id]||0))}))
  const byId=new Map(rows.map(i=>[i.id,i]))
  const give=(item,line,origin,before=false)=>{
    item.left--;line.left--
    result.set(item.id,[...(result.get(item.id)||[]),{...line.ref,origin,before}])
  }
  // Robe renvoyée à SHEIN : elle ne couvre plus sa vente. Un nouvel achat passe avant elle.
  const sentBack=i=>['returning','refunded'].includes(returnStage(i.status_text)),returned=[]
  const giveFixed=back=>{
    for(const f of fixed){
      const item=byId.get(f.item),line=lines.get(lineKey(f.sale,f.sale_line))
      if(!item||!line||sentBack(item)!==back||item.left<=0||line.left<=0)continue
      give(item,line,f.origin)
      if(back)returned.push({item:item.id,sale:line.ref.sale,sale_line:line.ref.sale_line})
    }
  }
  giveFixed(false)
  const buyable=rows.filter(i=>paid.has(i.status)&&i.order_date).sort((a,b)=>a.order_date.localeCompare(b.order_date)||a.id.localeCompare(b.id))
  const open=[...lines.values()].sort((a,b)=>a.day.localeCompare(b.day)||a.ref.sale.localeCompare(b.ref.sale))
  // 1. Acheté pour une vente : commande passée le jour même ou dans les jours qui suivent. Les plus anciennes d’abord.
  for(const item of buyable)for(const line of open){
    if(item.left<=0)break
    if(line.left>0&&boughtFor(item,line)&&sameArticle(item,line)==='yes')give(item,line,'sku')
  }
  // 2. Exemplaire resté libre (vente annulée, achat d’avance), revendu plus tard.
  for(const item of buyable)for(const line of open){
    if(item.left<=0)break
    if(line.left>0&&line.day>item.order_date&&sameArticle(item,line)==='yes')give(item,line,'sku',true)
  }
  giveFixed(true)
  // Même SKU mais taille inconnue d’un côté : signalé, jamais associé.
  const unsure=new Map()
  for(const item of buyable)if(item.left>0){
    const found=open.filter(l=>l.left>0&&sameArticle(item,l)==='unsure').map(l=>l.ref)
    if(found.length)unsure.set(item.id,found)
  }
  // Vente encore ouverte dont la robe, achetée pour elle, est repartie : à signaler, jamais à racheter sans accord.
  for(const item of rows.filter(i=>sentBack(i)&&i.order_date))for(const line of open){
    if(item.left<=0)break
    if(line.left>0&&boughtFor(item,line)&&sameArticle(item,line)==='yes'){
      item.left--;line.left--;returned.push({item:item.id,sale:line.ref.sale,sale_line:line.ref.sale_line})
    }
  }
  // Commande au statut inconnu, pas encore payée, ou ligne de plusieurs pièces dont une seule est annulée : peut-être déjà achetée.
  // Le panier attend ta vérification au lieu de racheter.
  const unclear=[]
  for(const item of rows.filter(i=>maybeBought(i)&&i.order_date))for(const line of open){
    if(item.left<=0)break
    if(line.left>0&&boughtFor(item,line)&&sameArticle(item,line)==='yes'){item.left--;line.left--;unclear.push({item:item.id,sale:line.ref.sale,sale_line:line.ref.sale_line})}
  }
  return {matches:result,unsure,returned,unclear}
}

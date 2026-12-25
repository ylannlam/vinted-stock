import {deliveryDay} from './parcelLogistics.js'
import {sameSize} from './dailyPurchases.js'
import {firstFreeSlot,getCapacities,getOccupied} from './emplacements.js'

const clean=v=>String(v||'').toLowerCase().trim()
// Emplacements libres, dans l'ordre des cartons. Le stock affiché peut dater du chargement de la page :
// les pièces réceptionnées depuis (lues à l'instant) comptent aussi comme occupées.
export function freeSlots(count,stock=[],pieces=[]){
  const held=[...stock.filter(i=>i.status!=='envoye'),...pieces.filter(p=>p.physical?.status!=='envoye').map(p=>({emplacement:p.physical?.emplacement}))]
  const caps=getCapacities(held),occupied=getOccupied(held),given=new Set(),slots=[]
  for(let n=0;n<count;n++){const slot=firstFreeSlot(caps,occupied,given);if(!slot)break;given.add(slot);slots.push(slot)}
  return slots
}
// Ce qu'un seul clic peut recevoir sans rien deviner : la robe est dans ce carton, aucune pièce du stock n'est à choisir,
// et sa vente est connue (une seule possible) ou elle n'en a pas. Le reste garde son formulaire, avec la raison.
export function receivePlan({orders=[],pieces=[],choices=()=>[],associated={},suggested={},stock=[],today}){
  const auto=[],manual=[],taken=new Map(),units=[]
  for(const order of orders){
    const skus=order.parcel?.skus||[],split=order.parcel_count>1
    for(const article of order.articles.filter(a=>!skus.length||skus.some(s=>clean(s)===clean(a.sku)))){
      const received=pieces.filter(p=>p.supplier_line===article.id)
      const free=Array.from({length:Number(article.quantity)||1},(_,n)=>n+1).filter(n=>!received.some(p=>p.unit_no===n))
      if(!free.length)continue
      const stop=reason=>manual.push({order,article,units:free.length,reason})
      if(split&&!skus.length){stop('commande en plusieurs colis : vérifie le sachet');continue}
      if((order.legacy||[]).some(s=>(!s.sku||clean(s.sku)===clean(article.sku))&&sameSize(s.size,article.size))){stop('déjà notée dans le Stock : choisis la pièce');continue}
      const open=choices(article.id).filter(c=>(taken.get(c.key)||0)<c.quantity)
      const linked=open.filter(c=>(associated[article.id]||[]).some(a=>a.sale===c.sale&&a.line===c.sale_line&&(a.account===c.account||a.login===c.login)))
      const known=linked.length?linked:open.filter(c=>(suggested[article.id]||[]).some(s=>s.sale===c.sale&&s.sale_line===c.sale_line))
      // Plusieurs ventes attendent la même robe : c'est à l'utilisateur de dire laquelle part en premier.
      const places=known.reduce((n,c)=>n+c.quantity-(taken.get(c.key)||0),0)
      if(known.length>1&&places>free.length){stop(known.length+' ventes attendent cette robe : choisis laquelle');continue}
      const queue=known.flatMap(c=>Array.from({length:c.quantity-(taken.get(c.key)||0)},()=>c))
      for(const unit of free){
        const choice=queue.shift()||null
        if(choice)taken.set(choice.key,(taken.get(choice.key)||0)+1)
        units.push({key:article.id+'#'+unit,order,article,unit,choice,split,date:deliveryDay(order.parcel)||today})
      }
    }
  }
  const slots=freeSlots(units.length,stock,pieces)
  for(const u of units)auto.push({...u,location:slots.shift()||''})
  return {auto,manual,split:auto.some(u=>u.split)}
}
// Demande envoyée au site pour une robe du plan : la même que le formulaire, une par une.
export const receiveBody=(row,location)=>({op:'receive',supplier_line:row.article.id,unit:row.unit,tracking:row.order.parcel.tracking_number,delivered_on:row.date,
  location:String(location??row.location).trim(),separate:false,verified:row.split,
  ...(row.choice&&{account:row.choice.account,sale:row.choice.sale,sale_line:row.choice.sale_line})})

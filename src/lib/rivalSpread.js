// Répartition des Concurrents : quels articles vendus par les concurrents vont sur quels comptes Articles, et à quelle heure.
// Ici, rien que du calcul : la page propose la liste, et le serveur refait ses contrôles à chaque création et à chaque envoi.
import {groupSales} from './rivalGroups.js'
import {rivalFilesIssue} from './rivalPost.js'
import {dropSource} from './realArticles.js'

// Un même article part sur 2 comptes au plus.
export const perArticle=2
export const spreadSizes=[5,10,20]
// Départs entre 9 h et 21 h 30, à 45 minutes d'écart au moins sur un même compte. Le premier attend 40 minutes : le temps
// que ChatGPT crée les photos.
const opens=9*60,closes=21*60+30,lead=40,gap=45,wide=120
const pad=n=>String(n).padStart(2,'0')
const dayOf=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
const atMinute=(d,minutes)=>{const x=new Date(d);x.setHours(0,minutes,0,0);return x}

// Le jour de la répartition : aujourd'hui tant qu'il reste une heure de départ, sinon demain matin.
export function spreadDay(now=new Date()){
  const first=Math.max(opens,now.getHours()*60+now.getMinutes()+lead)
  if(first<=closes)return {day:dayOf(now),start:atMinute(now,first),end:atMinute(now,closes),today:true}
  const next=new Date(now);next.setDate(next.getDate()+1)
  return {day:dayOf(next),start:atMinute(next,opens),end:atMinute(next,closes),today:false}
}
// Combien d'annonces un compte peut encore recevoir ce jour-là, à 45 minutes d'écart.
export const slotRoom=({start,end})=>Math.floor((end-start)/60000/gap)+1
// Les heures de n annonces d'un même compte : étalées jusqu'au soir, 2 h d'écart au plus, quelques minutes au hasard.
export function slotTimes(n,{start,end},random=Math.random){
  const count=Math.min(n,slotRoom({start,end}))
  if(count<1)return []
  const step=count>1?Math.min(wide,(end-start)/60000/(count-1)):0
  return Array.from({length:count},(_,i)=>{
    // Le hasard ne rapproche jamais deux annonces à moins de 45 minutes, et ne dépasse jamais l'heure de fin.
    const shake=Math.floor(random()*(step?Math.min(12,Math.max(1,step-gap+1)):12))
    return new Date(Math.min(end.getTime(),start.getTime()+Math.round(i*step+shake)*60000))
  })
}

export const soldPhotos=item=>dropSource({sold:item?.photos?.length?item.photos:[item?.image]}).sold
export const sourceOf=item=>({temu:item?.temu?.image||'',sold:soldPhotos(item)})
// Une vente qu'on peut reprendre sans y regarder : le robot est sûr du produit, son prix est lu, on ne vend pas à perte, et
// les photos nécessaires sont là.
const sure=item=>item?.temu?.state==='found'&&item.temu.sure===true
const sound=item=>item?.price>0&&!(item.temu?.price>0&&item.price<=item.temu.price)&&!rivalFilesIssue(sourceOf(item))&&String(item.title||'').trim().length>=3
// Les articles à répartir, les plus vendus d'abord. Jamais un vêtement : ses comptes et ses tailles se gèrent à part.
// unsure : ceux où le robot hésite, laissés au bouton « Poster ».
export function postable(accounts){
  const sales=(accounts||[]).flatMap(a=>(a.sold||[]).filter(i=>!i.clothes).map(i=>({...i,login:a.login})))
  const ready=[];let unsure=0
  for(const group of groupSales(sales)){
    const item=group.items.find(i=>sure(i)&&sound(i))
    if(item)ready.push({...group,item})
    else if(group.items.some(i=>(i.temu?.state==='found'||i.temu?.state==='maybe')&&sound(i)))unsure++
  }
  return {ready,unsure}
}
// Ce qui est déjà préparé ou parti pour chaque article : combien d'annonces, et sur quels comptes.
export function usage(groups,prepared){
  const bySale=new Map()
  for(const a of prepared||[]){
    const sale=a?.fields?.drop?.sale
    if(sale)bySale.set(sale,[...(bySale.get(sale)||[]),a.fields.account_id||a.fields.drop.plan?.account||''])
  }
  return new Map(groups.map(g=>{
    const accounts=g.items.flatMap(i=>bySale.get(String(i.id))||[])
    return [g.key,{count:accounts.length,accounts:new Set(accounts.filter(Boolean))}]
  }))
}
// Les articles qui peuvent encore recevoir une annonce : pas déjà sur 2 comptes.
export const stillOpen=(groups,prepared)=>{const used=usage(groups,prepared);return groups.filter(g=>(used.get(g.key)?.count||0)<perArticle)}
// La liste proposée : chaque article va sur le compte Articles le moins servi qui a encore une place et ne l'a pas déjà.
// accounts : ceux de « drop-articles » ({id,login,kind,free}). limit : nombre d'annonces voulu.
export function spreadPlan({groups,accounts,prepared,limit=10,now=new Date(),random=Math.random,window=spreadDay(now)}){
  const used=usage(groups,prepared),room=slotRoom(window)
  const open=(accounts||[]).filter(a=>a.kind==='articles'&&a.free>0).map(a=>({...a,left:Math.min(a.free,room),got:[]}))
  for(const group of groups){
    if(open.reduce((n,a)=>n+a.got.length,0)>=limit||!open.some(a=>a.left>0))break
    const seen=used.get(group.key)||{count:0,accounts:new Set()}
    if(seen.count>=perArticle)continue
    const target=open.filter(a=>a.left>0&&!seen.accounts.has(a.id)).sort((x,y)=>x.got.length-y.got.length||y.left-x.left||x.login.localeCompare(y.login,'fr'))[0]
    if(!target)continue
    target.left--;target.got.push(group)
  }
  return open.flatMap(a=>{
    const times=slotTimes(a.got.length,window,random)
    return a.got.slice(0,times.length).map((group,i)=>({key:group.key+'@'+a.id,group,item:group.item,account:a.id,login:a.login,at:times[i]}))
  }).sort((x,y)=>x.at-y.at||x.login.localeCompare(y.login,'fr'))
}
// Pourquoi il n'y a rien à répartir, en une phrase. '' quand la liste peut se faire.
export function spreadIssue({ready,accounts}){
  const mine=(accounts||[]).filter(a=>a.kind==='articles')
  if(!mine.length)return 'Aucun compte Articles : coche d’abord les comptes qui reçoivent des articles.'
  if(mine.every(a=>a.free===null))return 'Les places du jour sont indisponibles pour le moment. Actualise dans un instant.'
  if(!mine.some(a=>a.free>0))return 'Tes comptes Articles n’ont plus de place ce jour-là.'
  if(!ready.length)return 'Aucun article sûr à répartir pour l’instant : le robot continue de chercher.'
  return ''
}
// Prix écrit comme sur Vinted (39,90 et non 39,9).
export const shownPrice=value=>{const n=Number(value);return n>0?(Number.isInteger(n)?String(n):n.toFixed(2).replace('.',',')):''}
export const validPrice=text=>/^\d{1,5}(?:[.,]\d{1,2})?$/.test(String(text).trim())&&Number(String(text).replace(',','.'))>0

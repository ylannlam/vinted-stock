// Répartition des Concurrents : quels articles vendus par les concurrents vont sur quels comptes, et à quelle heure.
// Deux côtés qui ne se mélangent jamais : les articles vont sur les comptes Articles, les vêtements sur les comptes Vêtements.
// Ici, rien que du calcul : la page propose la liste, et le serveur refait ses contrôles à chaque création et à chaque envoi.
import {groupSales} from './rivalGroups.js'
import {rivalFilesIssue} from './rivalPost.js'
import {dropSource} from './realArticles.js'

// Un même article est en ligne sur 2 comptes au plus. Une de tes annonces vendue libère sa place : l'article repart.
export const perArticle=2
// Nombre d'annonces d'une répartition. 0 : toutes les places du jour, chaque compte reçoit son nombre d'annonces par jour.
export const spreadSizes=[0,5,10,20]
// Marge minimum entre le prix de vente et le prix du fournisseur (Temu ou SHEIN), en euros.
export const marginSteps=[0,3,5,10,15],marginDefault=5
// En ligne chez toi depuis ce nombre de jours sans une seule vente : l'article n'est plus reposté.
export const staleDays=10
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
// Un vêtement part avec la taille de l'annonce vendue : sans elle, l'annonce resterait « à compléter ».
const sound=(item,clothes)=>item?.price>0&&!(item.temu?.price>0&&item.price<=item.temu.price)&&!rivalFilesIssue(sourceOf(item))&&String(item.title||'').trim().length>=3&&(!clothes||!!String(item.size||'').trim())
// Ce qu'il reste entre le prix de vente et le prix du fournisseur. null : le prix du fournisseur n'est pas connu.
export const marginOf=(item,price=item?.price)=>{const n=Number(String(price??'').replace(',','.'));return item?.temu?.price>0&&n>0?Math.round((n-item.temu.price)*100)/100:null}
const rich=(item,margin)=>!(margin>0)||marginOf(item)!==null&&marginOf(item)>=margin
// Les articles à répartir, les plus vendus d'abord. kind : « articles » (tout sauf les vêtements) ou « clothes ».
// margin : marge minimum en euros ; au-dessus de 0, un article dont le prix d'achat n'est pas connu attend aussi.
// unsure : ceux où le robot hésite, laissés au bouton « Poster ». thin : ceux écartés pour leur marge.
export function postable(accounts,{kind='articles',margin=0}={}){
  const clothes=kind==='clothes'
  const sales=(accounts||[]).flatMap(a=>(a.sold||[]).filter(i=>!!i.clothes===clothes).map(i=>({...i,login:a.login})))
  const ready=[];let unsure=0,thin=0
  for(const group of groupSales(sales)){
    const good=group.items.filter(i=>sure(i)&&sound(i,clothes)),item=good.find(i=>rich(i,margin))
    if(item)ready.push({...group,item})
    else if(good.length)thin++
    else if(group.items.some(i=>(i.temu?.state==='found'||i.temu?.state==='maybe')&&sound(i,clothes)))unsure++
  }
  return {ready,unsure,thin}
}
// Ce qui est déjà préparé ou parti pour chaque article. count, accounts : les annonces encore en jeu (pas vendues) et leurs
// comptes. sold : combien de tes annonces de cet article se sont vendues. stale : en ligne depuis longtemps sans aucune vente.
export function usage(groups,prepared,now=Date.now()){
  const bySale=new Map()
  for(const a of prepared||[]){
    const sale=a?.fields?.drop?.sale
    if(sale)bySale.set(sale,[...(bySale.get(sale)||[]),a])
  }
  return new Map(groups.map(g=>{
    const mine=g.items.flatMap(i=>bySale.get(String(i.id))||[]),live=mine.filter(a=>!a.sold),sold=mine.length-live.length
    const old=live.some(a=>a.state==='published'&&now-Date.parse(a.published_at||'')>staleDays*86400000)
    return [g.key,{count:live.length,accounts:new Set(live.map(a=>a.fields.account_id||a.fields.drop.plan?.account||'').filter(Boolean)),sold,stale:!sold&&old}]
  }))
}
const closed=seen=>!!seen&&(seen.count>=perArticle||seen.stale)
// Les articles qui peuvent encore recevoir une annonce : pas déjà sur 2 comptes, pas arrêtés faute de vente.
export const stillOpen=(groups,prepared,now=Date.now())=>{const used=usage(groups,prepared,now);return groups.filter(g=>!closed(used.get(g.key)))}
// La liste proposée : chaque article va sur le compte le moins servi qui a encore une place et ne l'a pas déjà. Ceux que tu
// as déjà vendus passent en premier, puis les plus vendus par les concurrents.
// accounts : ceux de « drop-articles » ({id,login,kind,free}). limit : nombre d'annonces voulu, 0 pour remplir les places
// de chaque compte. kind : le côté réparti.
export function spreadPlan({groups,accounts,prepared,limit=0,now=new Date(),random=Math.random,window=spreadDay(now),kind='articles'}){
  const used=usage(groups,prepared,now.getTime()),room=slotRoom(window),none={count:0,accounts:new Set(),sold:0,stale:false},most=limit>0?limit:Infinity
  const open=(accounts||[]).filter(a=>a.kind===kind&&a.free>0).map(a=>({...a,left:Math.min(a.free,room),got:[]}))
  const winners=groups.filter(g=>used.get(g.key)?.sold>0)
  for(const group of [...winners,...groups.filter(g=>!winners.includes(g))]){
    if(open.reduce((n,a)=>n+a.got.length,0)>=most||!open.some(a=>a.left>0))break
    const seen=used.get(group.key)||none
    if(closed(seen))continue
    const target=open.filter(a=>a.left>0&&!seen.accounts.has(a.id)).sort((x,y)=>x.got.length-y.got.length||y.left-x.left||x.login.localeCompare(y.login,'fr'))[0]
    if(!target)continue
    target.left--;target.got.push(group)
  }
  return open.flatMap(a=>{
    const times=slotTimes(a.got.length,window,random)
    return a.got.slice(0,times.length).map((group,i)=>({key:group.key+'@'+a.id,group,item:group.item,account:a.id,login:a.login,at:times[i],mine:used.get(group.key)?.sold||0}))
  }).sort((x,y)=>x.at-y.at||x.login.localeCompare(y.login,'fr'))
}
// Les places qu'une répartition peut remplir ce jour-là : celles de chaque compte, sans dépasser les heures de la journée.
export function spreadRoom({accounts,kind='articles',window}){
  const room=slotRoom(window)
  return {room,places:(accounts||[]).filter(a=>a.kind===kind&&a.free>0).reduce((n,a)=>n+Math.min(a.free,room),0)}
}
const sideName=kind=>kind==='clothes'?'Vêtements':'Articles'
// Pourquoi il n'y a rien à répartir, en une phrase. '' quand la liste peut se faire.
export function spreadIssue({ready,accounts,kind='articles',thin=0}){
  const mine=(accounts||[]).filter(a=>a.kind===kind),clothes=kind==='clothes'
  if(!mine.length)return clothes?'Aucun compte Vêtements disponible : un compte neuf, bloqué ou coché « Articles » ne reçoit pas de vêtements.':'Aucun compte Articles : coche d’abord les comptes qui reçoivent des articles.'
  if(mine.every(a=>a.free===null))return 'Les places du jour sont indisponibles pour le moment. Actualise dans un instant.'
  if(!mine.some(a=>a.free>0))return 'Tes comptes '+sideName(kind)+' n’ont plus de place ce jour-là.'
  if(!ready.length)return thin?(clothes?'Aucun vêtement':'Aucun article')+' n’atteint ta marge minimum : baisse-la pour en voir.':clothes?'Aucun vêtement sûr à répartir pour l’instant : le robot continue de chercher.':'Aucun article sûr à répartir pour l’instant : le robot continue de chercher.'
  return ''
}
// Tes annonces venues des Concurrents, d'un côté : en ligne, vendues, et celles qui traînent sans vente.
// prepared : les annonces de « drop-articles ». Une annonce d'avant les deux côtés (sans genre) compte avec les articles.
export function myResults(prepared,kind='articles',now=Date.now()){
  const mine=(prepared||[]).filter(a=>a?.fields?.drop&&(a.fields.drop.kind||'articles')===kind&&a.state==='published')
  const sold=mine.filter(a=>a.sold),online=mine.filter(a=>!a.sold),days=a=>Math.max(0,Math.floor((now-Date.parse(a.published_at||''))/86400000))
  const gain=a=>a.fields.drop.cost>0&&Number(a.fields.price)>0?Math.round((Number(a.fields.price)-a.fields.drop.cost)*100)/100:null
  return {online:online.length,sold:sold.map(a=>({id:a.id,title:a.fields.title,price:Number(a.fields.price)||0,login:a.login||'',photo:a.photo||null,gain:gain(a)})),
    slow:online.filter(a=>days(a)>=staleDays).map(a=>({id:a.id,title:a.fields.title,price:Number(a.fields.price)||0,login:a.login||'',photo:a.photo||null,days:days(a)}))}
}
// Prix écrit comme sur Vinted (39,90 et non 39,9).
export const shownPrice=value=>{const n=Number(value);return n>0?(Number.isInteger(n)?String(n):n.toFixed(2).replace('.',',')):''}
export const validPrice=text=>/^\d{1,5}(?:[.,]\d{1,2})?$/.test(String(text).trim())&&Number(String(text).replace(',','.'))>0

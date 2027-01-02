// Répartition des Concurrents : quels articles vendus par les concurrents vont sur quels comptes, et à quelle heure.
// Deux côtés qui ne se mélangent jamais : les articles vont sur les comptes Articles, les vêtements sur les comptes Vêtements.
// Ici, rien que du calcul : la page propose la liste, et le serveur refait ses contrôles à chaque création et à chaque envoi.
import {groupSales} from './rivalGroups.js'
import {proofOf} from './rivalBanger.js'
import {rivalFilesIssue,shotsOf} from './rivalPost.js'
import {dropSource,soldShots} from './realArticles.js'
import {isBag} from './rivalCategory.js'

// Un même article est en ligne sur 2 comptes au plus. Une de tes annonces vendue libère sa place : l'article repart.
export const perArticle=2
// Un « winner » : vendu au moins ce nombre de fois par les concurrents, ou déjà vendu chez toi. Il part sur 2 comptes dans la
// même répartition, à 2 heures d'écart si la journée le permet, jamais moins de 45 minutes.
export const winnerSales=3
// Nombre d'annonces d'une répartition. 0 : toutes les places du jour, chaque compte reçoit son nombre d'annonces par jour.
export const spreadSizes=[0,5,10,20]
// Marge minimum : combien de fois le prix du fournisseur (Temu ou SHEIN) l'article est vendu. Jamais sous ×1,8.
export const ratioSteps=[1.8,2,2.5,3],ratioDefault=1.8
// Vêtements (sa consigne du 02/01/2027 : « pour les habits la marge minimum c'est 2,2 ») : jamais sous ×2,2.
export const clothesSteps=[2.2,2.5,3]
export const stepsOf=kind=>kind==='clothes'?clothesSteps:ratioSteps
export const leastOf=kind=>stepsOf(kind)[0]
export const shownRatio=n=>'×'+String(Math.floor(n*10+1e-6)/10).replace('.',',')
// Prix trop bas montés (demandé le 31/12/2026) : un article que le concurrent a vendu moins de « aim » fois son prix d'achat
// est affiché à « aim » fois ce prix, parce que l'acheteur va négocier. Celui qui se vend déjà au-dessus garde le prix du
// concurrent. 0 : aucun prix n'est monté. Remplace l'ancienne hausse en pour cent, qui montait tous les articles pareil.
export const aimSteps=[0,2,2.5,3],aimDefault=2.5
// Jusqu'où un prix trop bas est monté : jamais moins que la marge minimum. 0 : on ne monte rien.
export const aimOf=({ratio=0,aim=0}={})=>aim>0?Math.max(aim,ratio):0
// Sacs (demandé le 02/01/2027) : 2 annonces de sac par jour au plus, tous comptes confondus. Seuls les sacs qui marchent
// vraiment partent : ceux que tu as déjà vendus d'abord, puis les plus vendus par les concurrents. Les autres attendent.
export const bagsPerDay=2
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
// Les heures déjà prises d'un compte (annonces programmées, en file chez Scalency, tout juste parties) qui comptent ce jour-là.
const far=gap*60000,busy=(taken,{start,end})=>[...new Set((taken||[]).map(t=>new Date(t).getTime()))].filter(t=>t>start-far&&t<+end+far).sort((a,b)=>a-b)
// Jusqu'à n départs, « step » minutes entre eux, en sautant les 45 minutes autour de chaque heure prise.
function fill(n,{start,end},times,step){
  const out=[]
  for(let at=+start;out.length<n;at+=step*60000){
    for(const t of times)if(Math.abs(t-at)<far)at=t+far
    if(at>+end)break
    out.push(at)
  }
  return out
}
// Combien d'annonces un compte peut encore recevoir ce jour-là, à 45 minutes d'écart. taken : ses heures déjà prises.
export function slotRoom(window,taken){
  const times=busy(taken,window)
  return times.length?fill(Infinity,window,times,gap).length:Math.floor((window.end-window.start)/60000/gap)+1
}
// Les heures de n annonces d'un même compte : étalées jusqu'au soir, 2 h d'écart au plus, quelques minutes au hasard.
export function slotTimes(n,{start,end},random=Math.random,taken=[]){
  const count=Math.min(n,slotRoom({start,end},taken)),times=busy(taken,{start,end})
  if(count<1)return []
  if(times.length){
    let step=wide
    while(step>gap&&fill(count,{start,end},times,step).length<count)step--
    const list=fill(count,{start,end},times,step)
    for(let i=list.length-1;i>=0;i--){
      const next=Math.min(+end,...(i+1<list.length?[list[i+1]-far]:[]),...times.filter(t=>t>list[i]).map(t=>t-far))
      list[i]=Math.min(next,list[i]+Math.floor(random()*12)*60000)
    }
    return list.map(t=>new Date(t))
  }
  const step=count>1?Math.min(wide,(end-start)/60000/(count-1)):0
  return Array.from({length:count},(_,i)=>{
    // Le hasard ne rapproche jamais deux annonces à moins de 45 minutes, et ne dépasse jamais l'heure de fin.
    const shake=Math.floor(random()*(step?Math.min(12,Math.floor(step-gap)+1):12))
    return new Date(Math.min(end.getTime(),start.getTime()+Math.round(i*step+shake)*60000))
  })
}

export const soldPhotos=item=>dropSource({sold:item?.photos?.length?item.photos:[item?.image]}).sold
// shots : la fiche de l'annonce vendue est lue, on sait combien de photos elle avait.
export const sourceOf=item=>({temu:item?.temu?.image||'',sold:soldPhotos(item),...(item?.photos?.length?{shots:soldShots(item.photos)}:{})})
// Combien d'images seront créées pour cette vente, et pour une liste de lignes d'une répartition.
export const shotsFor=item=>shotsOf(sourceOf(item))
export const shotsNeeded=rows=>rows.reduce((n,r)=>n+shotsFor(r.item),0)
// Une vente qu'on peut reprendre sans y regarder : le robot est sûr du produit et a son lien direct, son prix est lu, on ne vend pas à perte, et
// les photos nécessaires sont là.
const sure=item=>item?.temu?.state==='found'&&item.temu.sure===true&&!item.temu.nolink
// Un vêtement part avec la taille de l'annonce vendue : sans elle, l'annonce resterait « à compléter ».
// Une vente dont le robot n'a pas lu la fiche (rubrique absente) n'est pas proposée : rien à reprendre, ni rubrique, ni mesures.
const sound=(item,clothes)=>item?.price>0&&!!item.category_id&&!(item.temu?.price>0&&item.price<=item.temu.price)&&!rivalFilesIssue(sourceOf(item))&&String(item.title||'').trim().length>=3&&(!clothes||!!String(item.size||'').trim())
// Ce qu'il reste entre le prix de vente et le prix du fournisseur. null : le prix du fournisseur n'est pas connu.
export const marginOf=(item,price=item?.price)=>{const n=Number(String(price??'').replace(',','.'));return item?.temu?.price>0&&n>0?Math.round((n-item.temu.price)*100)/100:null}
// Combien de fois le prix du fournisseur. null : ce prix n'est pas connu.
export const ratioOf=(item,price=item?.price)=>{const n=Number(String(price??'').replace(',','.'));return item?.temu?.price>0&&n>0?n/item.temu.price:null}
export const under=(item,price,ratio)=>{const r=ratioOf(item,price);return r!==null&&r<ratio-1e-9}
// Le prix proposé : celui du concurrent. Avec aim, un prix sous « aim » fois le prix d'achat est monté jusque-là, à l'euro du
// dessus. Sous la marge minimum sans aim, ou prix d'achat inconnu : null, l'article attend.
export function askPrice(item,{ratio=0,aim=0}={}){
  const whole=n=>Math.ceil(n-1e-6),price=item.price,goal=aimOf({ratio,aim})
  if(!(ratio>0)&&!goal)return price
  if(ratioOf(item)===null)return ratio>0?null:price
  if(goal&&under(item,price,goal))return whole(item.temu.price*goal)
  return under(item,price,ratio)?null:price
}
// Les articles à répartir, les plus vendus d'abord. kind : « articles » (tout sauf les vêtements) ou « clothes ».
// ratio, aim : marge minimum et prix trop bas montés (voir askPrice). price : le prix proposé pour l'article.
// unsure : ceux où le robot hésite ou n'a pas encore le lien direct, laissés au bouton « Poster ». thin : ceux écartés pour leur marge.
// Vêtements : les plus fortes preuves de vente d'abord (rivalBanger.js). Depuis le 02/01/2027 au soir (« quand tu qualifies un
// compte de bon tu prends tout ce qui est dropshipping dessus ») une vente isolée n'est plus laissée de côté : elle passe après.
export function postable(accounts,{kind='articles',ratio=0,aim=0}={}){
  const clothes=kind==='clothes',goal=aimOf({ratio,aim})
  const sales=(accounts||[]).flatMap(a=>(a.sold||[]).filter(i=>!!i.clothes===clothes).map(i=>({...i,login:a.login})))
  const ready=[];let unsure=0,thin=0
  for(const group of groupSales(sales,{clothes})){
    const proof=clothes?proofOf(group.items):null
    const good=group.items.filter(i=>sure(i)&&sound(i,clothes)),ask=rules=>{const item=good.find(i=>askPrice(i,rules)!==null);return item&&{item,price:askPrice(item,rules)}}
    // Une vente du même article qui passe sans toucher à son prix est préférée.
    const pick=ask({ratio:goal||ratio})||goal&&ask({ratio,aim})
    if(pick)ready.push({...group,...pick,...(proof&&{proof})})
    else if(good.length)thin++
    else if(group.items.some(i=>(i.temu?.state==='found'||i.temu?.state==='maybe')&&sound(i,clothes)))unsure++
  }
  if(clothes)ready.sort((a,b)=>b.proof.points-a.proof.points)
  return {ready,unsure,thin}
}
// Ce qui est déjà préparé ou parti pour chaque article. count, accounts : les annonces encore en jeu (pas vendues) et leurs
// comptes. sold : combien de tes annonces de cet article se sont vendues. stale : en ligne depuis longtemps sans aucune vente.
// waiting : une annonce de cet article attend encore (en préparation ou programmée), elle n'est pas en ligne.
export function usage(groups,prepared,now=Date.now()){
  const bySale=new Map()
  for(const a of prepared||[]){
    const sale=a?.fields?.drop?.sale
    if(sale)bySale.set(sale,[...(bySale.get(sale)||[]),a])
  }
  return new Map(groups.map(g=>{
    const mine=g.items.flatMap(i=>bySale.get(String(i.id))||[]),live=mine.filter(a=>!a.sold),sold=mine.length-live.length
    const old=live.some(a=>a.state==='published'&&now-Date.parse(a.published_at||'')>staleDays*86400000)
    return [g.key,{count:live.length,accounts:new Set(live.map(a=>a.fields.account_id||a.fields.drop.plan?.account||'').filter(Boolean)),sold,stale:!sold&&old,waiting:live.some(a=>a.state!=='published')}]
  }))
}
const closed=seen=>!!seen&&(seen.waiting||seen.count>=perArticle||seen.stale)
// Un sac : l'article proposé ou une de ses ventes en est un (rubrique ou titre de l'annonce vendue).
export const bagGroup=group=>isBag(group?.item)||(group?.items||[]).some(isBag)
// Une de tes annonces est un sac : le titre de l'annonce reprise, ou le tien.
export const bagArticle=a=>(a?.fields?.drop?.kind||'articles')==='articles'&&(isBag({title:a.fields.drop?.sold})||isBag({title:a.fields.title}))
const localDay=value=>{const d=new Date(value||NaN);return Number.isFinite(d.getTime())?dayOf(d):''}
// Le jour où une de tes annonces part : celui de sa répartition, de sa file chez Scalency, ou de sa mise en ligne.
const dayOfArticle=a=>localDay(a.state==='draft'?(a.fields?.drop?.plan&&!a.fields.drop.plan.stopped?a.fields.drop.plan.at:''):a.state==='published'?a.published_at:a.scheduled_at)
// Combien de sacs partent déjà ce jour-là sur tes comptes : préparés avec leur heure, en file, ou déjà en ligne.
export const bagsOn=(prepared,day)=>(prepared||[]).filter(a=>a?.fields?.drop&&bagArticle(a)&&dayOfArticle(a)===day).length
// Les articles qui peuvent encore recevoir une annonce : pas déjà en attente, pas déjà sur 2 comptes, pas arrêtés faute de vente.
export const stillOpen=(groups,prepared,now=Date.now())=>{const used=usage(groups,prepared,now);return groups.filter(g=>!closed(used.get(g.key)))}
// Ceux que la répartition laisse de côté parce qu'une de leurs annonces attend déjà.
export const waitingCount=(groups,prepared)=>[...usage(groups,prepared).values()].filter(u=>u.waiting).length

const minutes=(a,b)=>Math.abs(a-b)/60000
// Les deux annonces d'un même article ne partent jamais à la même heure. Elles s'écartent de 2 h, sinon d'au moins 45 minutes :
// en échangeant l'heure de deux annonces d'un compte, sinon en déplaçant l'une d'elles à une heure libre de son compte.
// Rend les annonces qui n'ont pas pu être écartées.
function spreadPairs(rows,{start,end},takenOn){
  const twin=r=>rows.find(x=>x!==r&&x.group===r.group),mates=r=>rows.filter(x=>x!==r&&x.account===r.account)
  const apart=(r,at,want)=>{const t=twin(r);return !t||minutes(at,t.at)>=want}
  const seconds=rows.filter(r=>r.second)
  for(const want of [wide,gap])for(const second of seconds){
    if(apart(second,second.at,want))continue
    const pair=[second,twin(second)]
    // L'autre annonce échangée garde elle aussi l'écart qu'elle avait avec sa jumelle, jusqu'à l'écart voulu.
    const swap=pair.flatMap(r=>mates(r).map(m=>[r,m])).find(([r,m])=>apart(r,m.at,want)&&apart(m,r.at,twin(m)?Math.min(want,minutes(m.at,twin(m).at)):0))
    if(swap){const [r,m]=swap,at=r.at;r.at=m.at;m.at=at;continue}
    move:for(const r of pair)for(let t=start.getTime();t<=end.getTime();t+=5*60000){
      if(apart(r,t,want)&&mates(r).every(m=>minutes(m.at,t)>=gap)&&takenOn(r.account).every(x=>minutes(x,t)>=gap)){r.at=new Date(t);break move}
    }
  }
  return seconds.filter(r=>!apart(r,r.at,gap))
}
// Ceux que tu as déjà vendus d'abord, puis les plus vendus par les concurrents ; sans ceux qui attendent ou sont déjà en place.
function spreadOrder(groups,used){
  const mine=groups.filter(g=>used.get(g.key)?.sold>0)
  return [...mine,...groups.filter(g=>!mine.includes(g))].filter(g=>!closed(used.get(g.key)))
}
// Une place que son article ne peut pas remplir (aucun titre possible, déjà prévu sur ce compte) : même compte, même heure, et
// le premier article pas encore proposé. rows : la liste proposée au départ, lignes que tu as retirées comprises.
export function spareFor({ready,articles,window},rows,now=Date.now()){
  const used=usage(ready,articles,now),offered=new Set(rows.map(r=>r.group.key)),order=spreadOrder(ready,used)
  // Les sacs de la liste comptent tous, même ceux dont la ligne a été retirée : jamais plus de 2 par jour.
  let bags=(window?bagsOn(articles,window.day):0)+rows.filter(r=>bagGroup(r.group)).length
  return row=>{
    const group=order.find(g=>!offered.has(g.key)&&!used.get(g.key).accounts.has(row.account)&&!(bags>=bagsPerDay&&bagGroup(g)))
    if(!group)return null
    offered.add(group.key)
    if(bagGroup(group))bags++
    return {key:group.key+'@'+row.account,group,item:group.item,account:row.account,login:row.login,at:row.at,mine:used.get(group.key).sold,price:shownPrice(group.price??group.item.price)}
  }
}
// La liste proposée : chaque article va sur le compte le moins servi qui a encore une place et ne l'a pas déjà. Ceux que tu
// as déjà vendus passent en premier, puis les plus vendus par les concurrents. Un winner prend 2 comptes tout de suite.
// accounts : ceux de « drop-articles » ({id,login,kind,free,taken}) ; taken : les heures déjà prises, toujours évitées. limit : nombre d'annonces voulu, 0 pour remplir les places
// de chaque compte. kind : le côté réparti.
export function spreadPlan({groups,accounts,prepared,limit=0,now=new Date(),random=Math.random,window=spreadDay(now),kind='articles'}){
  const used=usage(groups,prepared,now.getTime()),none={count:0,accounts:new Set(),sold:0,stale:false,waiting:false},most=limit>0?limit:Infinity
  const open=(accounts||[]).filter(a=>a.kind===kind&&a.free>0).map(a=>({...a,left:Math.min(a.free,slotRoom(window,a.taken)),got:[]}))
  const order=spreadOrder(groups,used)
  const seenOf=g=>used.get(g.key)||none,planned=new Set()
  // Sacs : ceux déjà prévus ce jour-là comptent. L'ordre met en premier ceux que tu as vendus, puis les plus vendus.
  let bags=kind==='articles'?bagsOn(prepared,window.day):0
  const bag=g=>kind==='articles'&&bagGroup(g)
  for(const group of order){
    const seen=seenOf(group),winner=group.items.length>=winnerSales||seen.sold>0
    for(let copy=0;copy<(winner?perArticle-seen.count:1);copy++){
      if(open.reduce((n,a)=>n+a.got.length,0)>=most)break
      if(bag(group)&&bags>=bagsPerDay)break
      const target=open.filter(a=>a.left>0&&!seen.accounts.has(a.id)&&!a.got.some(x=>x.group===group)).sort((x,y)=>x.got.length-y.got.length||y.left-x.left||x.login.localeCompare(y.login,'fr'))[0]
      if(!target)break
      target.left--;target.got.push({group,second:copy>0});planned.add(group)
      if(bag(group))bags++
    }
  }
  // Première annonce d'un winner tôt dans la journée de son compte, la seconde tard dans celle de l'autre.
  const rows=open.flatMap(a=>{
    const times=slotTimes(a.got.length,window,random,a.taken)
    return [...a.got.filter(x=>!x.second),...a.got.filter(x=>x.second)].map((x,i)=>({...x,account:a.id,login:a.login,at:times[i]}))
  })
  // Journée trop courte pour écarter les deux annonces d'un article : la seconde laisse sa place à un autre article.
  for(const row of spreadPairs(rows,window,id=>busy(open.find(a=>a.id===id)?.taken,window))){
    // La place rendue va à un article qui n'est pas un sac : le compte des sacs du jour ne bouge pas.
    const other=order.find(g=>!planned.has(g)&&!seenOf(g).accounts.has(row.account)&&!bag(g))
    if(other){row.group=other;row.second=false;planned.add(other)}else rows.splice(rows.indexOf(row),1)
  }
  return rows.map(({group,account,login,at})=>({key:group.key+'@'+account,group,item:group.item,account,login,at,mine:seenOf(group).sold}))
    .sort((x,y)=>x.at-y.at||x.login.localeCompare(y.login,'fr'))
}
// Les sacs sûrs laissés pour un autre jour : la limite de 2 par jour est atteinte. rows : la liste proposée.
export function bagsWaiting({ready,articles,window,kind='articles'},rows,now=Date.now()){
  if(kind!=='articles')return 0
  const used=usage(ready,articles,now),listed=new Set(rows.map(r=>r.group.key))
  if(bagsOn(articles,window.day)+rows.filter(r=>bagGroup(r.group)).length<bagsPerDay)return 0
  return spreadOrder(ready,used).filter(g=>bagGroup(g)&&!listed.has(g.key)).length
}
// Les places qu'une répartition peut remplir ce jour-là : celles de chaque compte, sans dépasser les heures de la journée.
export function spreadRoom({accounts,kind='articles',window}){
  return {room:slotRoom(window),places:(accounts||[]).filter(a=>a.kind===kind&&a.free>0).reduce((n,a)=>n+Math.min(a.free,slotRoom(window,a.taken)),0)}
}
const sideName=kind=>kind==='clothes'?'Vêtements':'Articles'
// Pourquoi il n'y a rien à répartir, en une phrase. '' quand la liste peut se faire.
export function spreadIssue({ready,accounts,kind='articles',thin=0,window}){
  const mine=(accounts||[]).filter(a=>a.kind===kind),clothes=kind==='clothes'
  if(!mine.length)return clothes?'Aucun compte Vêtements disponible : un compte neuf, bloqué ou coché « Articles » ne reçoit pas de vêtements.':'Aucun compte Articles : coche d’abord les comptes qui reçoivent des articles.'
  if(mine.every(a=>a.free===null))return 'Les places du jour sont indisponibles pour le moment. Actualise dans un instant.'
  if(!mine.some(a=>a.free>0))return 'Tes comptes '+sideName(kind)+' n’ont plus de place ce jour-là.'
  if(window&&!mine.some(a=>a.free>0&&slotRoom(window,a.taken)>0))return 'Tes comptes '+sideName(kind)+' n’ont plus d’heure libre ce jour-là : 45 minutes d’écart entre deux départs.'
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

// « Poster » : la première heure libre d'un compte, à 45 minutes au moins de ses autres départs déjà prévus. Le temps des
// photos est compté (spreadDay). Journée pleine : le lendemain matin.
// known : les heures déjà prises de ce compte (celles de « drop-articles »), file de Scalency comprise.
export function soonSlot(articles,account,now=new Date(),known=[]){
  const taken=(articles||[]).flatMap(a=>{
    const plan=a.state==='draft'?a.fields?.drop?.plan:null
    const at=plan?plan.account===account&&!plan.stopped&&plan.at:['scheduled','preparing'].includes(a.state)&&a.fields?.account_id===account&&a.scheduled_at
    return Date.parse(at||'')||[]
  }).concat((known||[]).map(t=>Date.parse(t)))
  let day=spreadDay(now),at=day.start.getTime()
  for(let turn=0;turn<500;turn++){
    const near=taken.filter(t=>Math.abs(t-at)<gap*60000)
    if(near.length)at=Math.max(...near)+gap*60000
    if(at>day.end.getTime()){const next=new Date(day.start);next.setDate(next.getDate()+1);day={start:atMinute(next,opens),end:atMinute(next,closes)};at=day.start.getTime()}
    else if(!near.length)break
  }
  return new Date(at)
}

// « Programmer les N » : chaque annonce garde le compte que la répartition lui avait donné et prend la première heure libre
// de ce compte. Compte sans place ce jour-là : le lendemain matin. Un sac en trop pour la journée (2 par jour) part le
// premier jour où il en reste un. rows : les annonces prêtes, dans l'ordre ; accounts, articles : ceux de « drop-articles ».
// Rend send : [{article,account,login,at}], et left : celles sans compte possible (jamais réparties, compte retiré).
export function resendPlan(rows,{accounts,articles,now=new Date()}={}){
  const byId=new Map((accounts||[]).map(a=>[a.id,a])),mine=new Map(),room=new Map(),bags=new Map(),send=[],left=[],today=dayOf(now)
  const bagsThat=day=>{if(!bags.has(day))bags.set(day,bagsOn(articles,day));return bags.get(day)}
  for(const article of rows||[]){
    const drop=article?.fields?.drop,account=byId.get(drop?.plan?.account)
    if(!account||drop.kind&&account.kind!==drop.kind){left.push(article);continue}
    const bag=bagArticle(article)
    // Places du jour inconnues : le site refait le contrôle à l'envoi.
    if(!room.has(account.id))room.set(account.id,account.free===null||account.free===undefined?Infinity:Math.max(0,account.free))
    let from=new Date(now),at=null
    for(let turn=0;turn<21&&!at;turn++){
      const slot=soonSlot(articles,account.id,from,[...(account.taken||[]),...(mine.get(account.id)||[])]),day=dayOf(slot)
      if(day===today&&room.get(account.id)<1||bag&&bagsThat(day)>=bagsPerDay)from=atMinute(new Date(slot.getFullYear(),slot.getMonth(),slot.getDate()+1),0)
      else at=slot
    }
    if(!at){left.push(article);continue}
    const day=dayOf(at)
    if(day===today)room.set(account.id,room.get(account.id)-1)
    if(bag)bags.set(day,bagsThat(day)+1)
    mine.set(account.id,[...(mine.get(account.id)||[]),at.toISOString()])
    send.push({article,account:account.id,login:account.login||account.id,at})
  }
  return {send,left}
}

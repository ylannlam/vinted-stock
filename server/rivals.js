// Suivi des concurrents : le robot lit des dressings Vinted publics, le site en tire les ventes. Les comptes qui vendent sont
// lus chaque heure, les autres moins souvent : le robot passe son temps là où ça se vend.
// Tout tient dans scalency_settings (aucune migration) :
//   rival-config                 comptes suivis, suivi allumé ou non
//   rival-state                  rythme du robot (pause, dernier passage) et calendrier : pour chaque compte suivi, l'heure
//                                de sa prochaine lecture et son rythme. C'est la seule fiche lue quand le robot demande son travail
//   rival-state:<0 à 63>         le résumé de chaque compte (dernière lecture, annonces en ligne, jours de vente), rangé par
//                                paquets : lire ou écrire un compte ne touche que son paquet, même avec des milliers de comptes
//   rival:<compte>               les annonces connues, celles à vérifier, celles déjà vendues
//   rival-log:<compte>:<jour>    les ventes vues ce jour-là (heure de Paris)
// La recherche automatique de nouveaux comptes drop est dans rival-scout.js.
import {AppError} from './dotb.js'
import {readParts} from './paged-read.js'
import {parisDay} from './allocation-performance.js'
import {exampleIdeas,forgetClothes,scoutIdeas,scoutJob,scoutReport,scoutView,setScout} from './rival-scout.js'
import {setTemu,temuJob,temuOn,temuResult,temuView} from './rival-temu.js'
import {fromShein,isClothing,mostlyClothes,phoneJob,phoneResult} from './rival-phone.js'
import {oneByOne} from './rival-log.js'
import {keepWanted} from './rival-wanted.js'
import {isClothesRobot} from '../src/lib/collector.js'
import {lookAt,readReviews,reviewNext,reviewVerdict,sampleAds,selfieCloset} from './rival-review.js'
import {closetJudge} from './photo-muse.js'
import {notifyCollector} from './collector-wake.js'
import {readRobots} from './robot-watch.js'
import {answer,forgetWaiting,readExample,readTrain,signsOf,trainView} from './clothes-train.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const configKey='rival-config',stateKey='rival-state'
const rowKey=id=>'rival:'+id,logKey=(id,day)=>'rival-log:'+id+':'+day
const hour=3600000,day=24*hour
// accounts : garde-fou technique, bien au-dessus de ce qu'un robot peut lire. pause : Vinted demande une vérification ou refuse
// une page, le robot s'arrête, puis réessaie une seule page au bout de ce délai.
// idle, quiet : un compte trouvé par le robot, suivi depuis « idle » et sans vente depuis « quiet », laisse sa place à un
// nouveau si ce garde-fou est atteint.
// sync : le calendrier est refait depuis la liste des comptes à cet intervalle (un écart éventuel se répare tout seul).
// Un seul dressing est donné à la fois : le robot les lit l'un après l'autre, dans une seule fenêtre. À quatre fenêtres
// (décembre 2026), les listes arrivaient incomplètes et Vinted refusait vite les pages.
// Deux robots : celui des vêtements lit les comptes qui vendent surtout des vêtements, l'autre tous les autres. Celui des
// vêtements muet depuis « helper », l'autre relit tout : aucun compte n'est oublié. Vinted en refuse un : les deux s'arrêtent.
// Le robot du portable a deux fenêtres : la seconde ne fait que les vêtements et le dit à chaque demande (« lane »). Elle est
// alors le robot des vêtements. Un seul à la fois : l'autre attend tant que le premier a travaillé depuis « alone ».
// tired, rest : refusé plusieurs fois de suite, le robot des vêtements se repose longtemps au lieu d'arrêter l'autre sans fin.
// sheets : essais pour lire la fiche d'une annonce vendue. blind : essais quand sa page ne se lit pas.
export const pace={sheets:4,blind:24,fails:3,helper:hour,alone:900000,tired:3,rest:6*hour,every:hour,accounts:5000,pause:600000,sync:6*hour,checks:12,ads:1000,closed:800,idle:14*day,quiet:30*day}
const forClothes=(device,body)=>isClothesRobot(device)||body?.lane==='clothes'
const iso=time=>new Date(time).toISOString(),seconds=ms=>Math.max(60,Math.ceil(ms/1000))
const text=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):''
const isAd=id=>typeof id==='string'&&/^\d{1,15}$/.test(id)
const itemUrl=id=>'https://www.vinted.fr/items/'+id,closetUrl=id=>'https://www.vinted.fr/member/'+id

const readSetting=async(db,id)=>check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value||null
const saveSetting=async(db,id,value)=>{check(await db.from('scalency_settings').upsert({id,value},{onConflict:'id'}))}
async function readConfig(db){
  const v=await readSetting(db,configKey)
  // rejected : les comptes marqués « Pas du drop ». La recherche automatique ne les reprend jamais.
  return {on:v?.on!==false,accounts:(Array.isArray(v?.accounts)?v.accounts:[]).filter(a=>isAd(a?.id)).slice(0,pace.accounts),rejected:(Array.isArray(v?.rejected)?v.rejected:[]).filter(isAd).slice(-3000),
    // retired : comptes sans vente sortis du suivi par le robot pour faire de la place.
    retired:(Array.isArray(v?.retired)?v.retired:[]).filter(isAd).slice(-3000),
    // kept : les comptes que l'utilisateur a validés « Drop » dans le tri. Ils ne lui sont plus remontrés.
    kept:(Array.isArray(v?.kept)?v.kept:[]).filter(isAd).slice(-pace.accounts),
    // clothes_from : la dernière remise à zéro de l'onglet Vêtements. Un vêtement vendu avant n'est plus montré ni cherché.
    ...(typeof v?.clothes_from==='string'&&{clothes_from:v.clothes_from})}
}
// Le résumé des comptes est rangé en 64 paquets. ids : ne lire que les paquets de ces comptes (sinon tous). Seuls les paquets
// qui ont changé sont réécrits.
const parts=64,partKey=n=>stateKey+':'+n,partOf=id=>partKey(Number(id)%parts),obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{}
const loaded=new WeakMap()
async function readState(db,ids){
  const keys=ids?[...new Set(ids.filter(isAd).map(partOf))]:Array.from({length:parts},(_,n)=>partKey(n))
  const rows=check(await db.from('scalency_settings').select('id,value').in('id',[stateKey,...keys]))
  const {accounts:old,...main}=obj(rows.find(r=>r.id===stateKey)?.value),before=obj(old)
  // Avant la version 1.14 du robot, tous les comptes tenaient dans une seule fiche : elle est reprise en entier, puis rangée
  // par paquets à la première écriture.
  if(ids&&Object.keys(before).length)return readState(db)
  const accounts={},snap=new Map(keys.map(k=>[k,'{}']))
  for(const r of rows)if(r.id!==stateKey){Object.assign(accounts,obj(r.value?.accounts));snap.set(r.id,JSON.stringify(obj(r.value?.accounts)))}
  Object.assign(accounts,before)
  loaded.set(accounts,{snap,main:Object.keys(before).length?'':JSON.stringify(main)})
  return {...main,accounts}
}
// now : le calendrier (state.due) suit les comptes relus ici : chacun y a [heure de sa prochaine lecture en secondes, rythme
// en heures], et un compte sorti du suivi en est retiré.
async function saveState(db,state,now){
  const {accounts,...main}=state,known=loaded.get(accounts)
  if(!known)throw Error('Résumé des comptes non lu.')
  if(main.due){
    const due={...main.due}
    for(const id of Object.keys(due))if(known.snap.has(partOf(id))&&!followed(accounts[id]))delete due[id]
    for(const [id,entry] of Object.entries(accounts))if(followed(entry)){
      const every=readEvery(entry,now)
      due[id]=[Math.round(((Date.parse(entry.tried_at||'')||0)+every)/1000),every/hour,...(entry.clothes?[1]:[])]
    }
    main.due=state.due=due
  }
  const groups=new Map([...known.snap.keys()].map(k=>[k,{}]))
  for(const [id,v] of Object.entries(accounts)){
    if(!groups.has(partOf(id)))throw Error('Paquet du compte '+id+' non lu.')
    groups.get(partOf(id))[id]=v
  }
  const rows=[...groups].map(([id,part])=>({id,value:{accounts:part},json:JSON.stringify(part)})).filter(r=>r.json!==known.snap.get(r.id))
  if(rows.length)check(await db.from('scalency_settings').upsert(rows.map(({id,value})=>({id,value})),{onConflict:'id'}))
  for(const r of rows)known.snap.set(r.id,r.json)
  const json=JSON.stringify(main)
  if(json!==known.main){await saveSetting(db,stateKey,main);known.main=json}
}
// Un compte est suivi : il a un résumé, et il n'est pas marqué « sorti ». taken : suivi, ou refusé pour de bon (« Pas du drop »).
function followed(entry){return !!entry&&!entry.off}
const taken=entry=>!!entry&&(!entry.off||entry.rejected===true)
const image=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.port&&!u.username&&/(^|\.)vinted\.net$/i.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}}
// Article sans taille (déco, tapis, bijoux…) : Vinted affiche l'état à la place de la taille.
const conditions=/^(neuf (avec|sans) étiquettes?|(très )?bon état|satisfaisant|pas entièrement fonctionnel)$/i
const size=v=>{const s=text(v,40);return conditions.test(s)?'':s}
// Fiche d'une annonce vendue (rubrique Vinted, description, couleur, état, photos), relue champ par champ. Ce qui est vide
// n'est pas gardé : une fiche illisible n'efface jamais ce que la liste du dressing a déjà donné.
const lines=(v,max)=>typeof v==='string'?v.replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim().slice(0,max):''
export function adSheet(v){
  if(!v||typeof v!=='object')return {}
  const list=a=>Array.isArray(a)?a.slice(0,40):[]
  const sheet={category:list(v.category).map(c=>text(c,60)).filter(Boolean).slice(0,8),category_id:typeof v.category_id==='string'&&/^\d{1,9}$/.test(v.category_id)?v.category_id:'',
    description:lines(v.description,1500),color:text(v.color,60),condition:text(v.condition,60),material:text(v.material,60),
    photos:[...new Set(list(v.photos).map(image).filter(Boolean))].slice(0,12),likes:Number.isInteger(v.likes)&&v.likes>=0?v.likes:null}
  return Object.fromEntries(Object.entries(sheet).filter(([,x])=>Array.isArray(x)?x.length:x!==''&&x!==null))
}
// Ce que le robot envoie est relu champ par champ : rien d'autre n'est gardé.
function ad(v){
  if(!v||typeof v!=='object'||!isAd(v.id))return null
  return {id:v.id,title:text(v.title,200),brand:text(v.brand,80),size:size(v.size),price:Number.isFinite(v.price)&&v.price>0&&v.price<100000?v.price:null,
    image:image(v.image),likes:Number.isInteger(v.likes)&&v.likes>=0?v.likes:0,sold:v.sold===true,
    // L'état (neuf, très bon état…) : le robot l'envoie depuis la version 1.21.
    ...(conditions.test(text(v.state,40))&&{state:text(v.state,40)})}
}

// Les liens collés par l'utilisateur : « https://www.vinted.fr/member/3152003743-pseudo », un par ligne ou à la suite.
export function rivalLinks(value){
  const found=new Map()
  for(const part of String(value||'').split(/[\s,;]+/).filter(Boolean).slice(0,2000)){
    const m=part.match(/^(?:https?:\/\/)?(?:www\.)?vinted\.(?:[a-z]{2,3}|co\.uk)\/member\/(\d{1,15})(?:-([^/?#]{1,80}))?(?:[/?#]|$)/i)
    if(!m)return {error:part.slice(0,80)}
    if(!found.has(m[1]))found.set(m[1],{id:m[1],login:text(m[2]||'',80)})
  }
  return {accounts:[...found.values()]}
}

// Rythme d'un compte : chaque heure tant qu'il a vendu ces deux derniers jours ; toutes les 2 heures pendant ses trois
// premiers jours ou s'il a vendu cette semaine ; puis toutes les 6 ou 12 heures à mesure que sa dernière vente s'éloigne.
// Avec des centaines de comptes, le temps du robot va là où ça se vend : une vente est vue de toute façon, seulement plus tard.
// Page illisible : nouvel essai un quart d'heure après, trois fois au plus, pour ne pas voir une vente douze heures trop tard.
// Dressing vide ou compte fermé trois fois de suite : deux passages par jour suffisent pour voir son retour.
export function readEvery(s,now){
  const ago=t=>now-(Date.parse(t||'')||0),fails=s?.fails||0
  if(s?.problem==='page_unavailable'&&fails<pace.fails)return pace.every/4
  if((s?.problem==='empty'||s?.problem==='account_missing')&&fails>=pace.fails)return 12*pace.every
  if(!s?.since||ago(s.sold_at)<2*day)return pace.every
  if(ago(s.since)<3*day||ago(s.sold_at)<7*day)return 2*pace.every
  return (ago(s.sold_at)<21*day?6:12)*pace.every
}
// Le calendrier est refait depuis la liste des comptes suivis : à la première fois (les comptes tenaient alors dans une seule
// fiche), puis de temps en temps. Les comptes refusés (« Pas du drop ») gardent leur marque : la recherche ne les reprend pas.
async function sync(db,now){
  const [config,state]=await Promise.all([readConfig(db),readState(db)]),mine=new Set(config.accounts.map(a=>a.id))
  for(const a of config.accounts){const {off,rejected,...kept}=state.accounts[a.id]||{};state.accounts[a.id]=kept}
  for(const id of config.rejected)if(!mine.has(id))state.accounts[id]={...state.accounts[id],off:true,rejected:true}
  for(const [id,entry] of Object.entries(state.accounts))if(!mine.has(id)&&!entry.off)state.accounts[id]={...entry,off:true}
  const next={...state,v:3,on:config.on,synced_at:iso(now),due:{}}
  await saveState(db,next,now)
  return next
}
// Le compte qui laisse sa place quand le suivi est plein : trouvé par le robot (jamais un compte ajouté à la main), suivi
// depuis deux semaines, sans vente depuis un mois. Celui qui n'a jamais vendu part d'abord.
function idleAccount(config,state,now){
  const ago=t=>now-(Date.parse(t||'')||0),of=a=>state.accounts[a.id]||{}
  return config.accounts.filter(a=>a.found&&of(a).since&&ago(of(a).since)>=pace.idle&&ago(of(a).sold_at)>=pace.quiet)
    .sort((a,b)=>(of(a).sold_at||'')<(of(b).sold_at||'')?-1:(of(a).sold_at||'')>(of(b).sold_at||'')?1:of(a).since<of(b).since?-1:1)[0]||null
}
// Les jours où le compte a vendu : la page ne lit que ces jours-là, même avec des centaines de comptes.
const lastDays=(from,now)=>{const out=[];for(let t=Math.max(from,now-39*day);out.length<41&&parisDay(t)<=parisDay(now);t+=day)out.push(parisDay(t));return [...new Set([...out,parisDay(now)])].sort()}
function mark(s,sold,now){
  const days=s?.days||(s?.since?lastDays(Date.parse(s.since),now):[])
  return sold?{...s,days:[...new Set([...days,parisDay(now)])].slice(-40),sold_at:iso(now)}:{...s,days}
}

const helped=(state,now)=>now-(Date.parse(state.clothes_at||'')||0)<pace.helper&&!(Date.parse(state.clothes_rest||'')>now)
// Le robot demande quels dressings lire : les plus en retard sur leur propre rythme d'abord.
export const rivalNext=(db,device,body,now=Date.now())=>oneByOne(()=>nextWork(db,device,body,now))
// Contrôle de démarrage du robot : ce que le site a pour lui. Rien n'est donné à lire, aucun compte n'est marqué.
// paused : secondes avant le prochain essai, après un refus de Vinted (reason) ou pendant le repos du robot des vêtements.
export const rivalStatus=(db,device,body,now=Date.now())=>oneByOne(async()=>{
  if(!device?.enabled)return {enabled:false}
  let state=await readState(db,[])
  if(state.v!==3||now-(Date.parse(state.synced_at||'')||0)>pace.sync)state=await sync(db,now)
  const clothes=forClothes(device,body),until=Date.parse(state.paused_until||''),rest=clothes?Date.parse(state.clothes_rest||''):0
  const refused=until>now&&until-now<=pace.pause,shared=helped(state,now)
  const list=Object.values(state.due||{}).filter(v=>clothes?v[2]===1:!shared||v[2]!==1)
  return {enabled:true,on:!!state.on,accounts:list.length,due:list.filter(v=>v[0]<=now/1000).length,
    ...(refused?{paused:seconds(until-now),reason:state.reason||'refused'}:rest>now?{paused:seconds(rest-now),reason:'rest'}:{})}
})
async function nextWork(db,device,body,now){
  if(!device?.enabled)return {wait:1800}
  // Seule la petite fiche du calendrier est lue : le robot peut demander son travail à chaque page sans que le site relise
  // des milliers de comptes.
  let state=await readState(db,[])
  if(state.v!==3||now-(Date.parse(state.synced_at||'')||0)>pace.sync)state=await sync(db,now)
  if(!state.on)return {wait:600}
  const until=Date.parse(state.paused_until||'')
  // Une pause plus longue vient d'avant ce réglage (deux ou six heures) : elle ne compte plus.
  if(until>now&&until-now<=pace.pause)return {wait:seconds(until-now),paused:true}
  const clothes=forClothes(device,body),rest=Date.parse(state.clothes_rest||'')
  if(clothes&&rest>now)return {wait:Math.min(600,seconds(rest-now)),paused:true}
  if(clothes){
    const last=now-(Date.parse(state.clothes_at||'')||0),mine=!state.clothes_by||state.clothes_by===device.id
    if(!mine&&last<pace.alone)return {wait:600}
    // Fin d'une pause : la première fenêtre du portable essaie une page seule, la seconde ne la suit que si elle est passée.
    if(body?.lane&&state.reason&&now-until<3*60000)return {wait:60}
    if(!mine||last>5*60000){state={...state,clothes_at:iso(now),clothes_by:device.id};await saveState(db,state,now)}
  }
  const shared=helped(state,now),list=Object.entries(state.due).filter(([,v])=>clothes?v[2]===1:!shared||v[2]!==1),at=now/1000
  const due=list.filter(([,v])=>v[0]<=at).map(([id,v])=>[(at-v[0])/(v[1]*3600),id]).sort((x,y)=>y[0]-x[0]||(x[1]<y[1]?-1:1)).map(x=>x[1])
  // Un robot qui sait chercher (version 1.12) le dit : entre deux dressings, il reçoit une recherche de nouveaux comptes.
  // Après un blocage, un compte suivi passe d'abord : c'est lui qui dit si Vinted laisse de nouveau lire.
  if(body?.scout===true&&!(state.reason&&due.length)){
    const job=await scoutJob(db,{busy:due.length>0,now,closetUrl,itemUrl,clothes})
    if(job)return {scout:job}
  }
  if(!list.length)return {wait:600}
  // Dix minutes au plus : un compte ajouté sur le site est lu sans attendre l'heure suivante.
  if(!due.length)return {wait:Math.min(600,seconds(list.reduce((m,[,v])=>Math.min(m,v[0]),Infinity)*1000-now))}
  // Seul le paquet du compte donné au robot est relu et réécrit.
  const id=due[0],next=await readState(db,[id]),known=followed(next.accounts[id])
  if(known)next.accounts[id]={...next.accounts[id],tried_at:iso(now)}
  await saveState(db,{...next,paused_until:null,reason:null,last_at:iso(now)},now)
  return known?{closet:{id,url:closetUrl(id)}}:{wait:60}
}

// La lecture d'un dressing comparée à la précédente. Seules les ventes comptent : une annonce qui a quitté le dressing est
// « à vérifier », et sa propre page dira si elle est vendue. « Disparue » ne se dit que si le dressing a été lu en entier, à
// quelques annonces près : Vinted en compte parfois une de plus que la liste, et une annonce crue disparue à tort coûte une
// page ouverte, jamais une fausse vente.
// Une liste qui s'arrête toujours avant la fin (dressing de plus de mille annonces, liste qui cale) n'est jamais « complète ».
// Elle va des annonces récentes aux anciennes : une annonce connue, plus récente que le bas de ce qui a été lu et absente, a
// quitté le dressing. Seulement s'il y en a peu : beaucoup d'absentes veut dire que la liste a changé d'ordre ou a mal chargé.
export function compareCloset(before,reading,now){
  const at=iso(now),old=before||{},ads={...old.ads},missing={...old.missing},closed=new Map((old.closed||[]).map(c=>[c[0],c]))
  const seen=new Set(),sold=[],back=[]
  // Mise en ligne entre les deux dernières lectures : la durée de vente sera connue. Il faut que la lecture d'avant ait été
  // complète ; un numéro plus petit que ceux déjà vus est une vieille annonce qui revient (démasquée).
  const top=Math.max(0,...[...Object.keys(ads),...Object.keys(missing),...closed.keys()].map(Number))
  const posted=old.complete?[old.read_at,at]:null
  // Liste longue jamais lue jusqu'au bout : son début, les annonces récentes, l'a été. Le numéro suffit à dire « nouvelle ».
  const fresh=top&&(old.complete||Object.keys(old.ads||{}).length>=20)
  for(const {sold:gone,...item} of reading.items){
    seen.add(item.id)
    const known=ads[item.id]||missing[item.id]
    if(gone){
      // Déjà vendue à la première lecture : elle ne compte pas. Vendue depuis : elle compte. Jamais vue, et plus récente que tout
      // ce qui était connu : mise en ligne et vendue entre deux lectures, les ventes les plus rapides.
      if(known){const {since,tries,...kept}=known;sold.push({...kept,...item,image:item.image||kept.image,since:since||old.read_at});delete ads[item.id];delete missing[item.id]}
      else if(fresh&&Number(item.id)>top&&!closed.has(item.id))sold.push({...item,...(posted&&{posted}),since:old.read_at})
      if(!closed.has(item.id))closed.set(item.id,[item.id,parisDay(now)])
      continue
    }
    if(closed.has(item.id)){back.push(closed.get(item.id));closed.delete(item.id)}
    delete missing[item.id]
    const born=known?known.posted:Number(item.id)>top?posted:null
    ads[item.id]={...item,image:item.image||known?.image||'',...(born&&{posted:born})}
  }
  const online=reading.items.filter(i=>!i.sold).length,complete=reading.count!==null&&reading.items.length>=Math.floor(reading.count*.95)
  const gone=Object.keys(ads).filter(id=>!seen.has(id)),order=[...seen].map(Number).sort((a,b)=>a-b),floor=order[Math.floor(order.length*.05)]
  const inside=complete?gone:seen.size>=20?gone.filter(id=>Number(id)>floor):[]
  if(complete||inside.length<=Math.max(5,seen.size*.05))for(const id of inside){missing[id]={...ads[id],since:old.read_at||at,tries:0};delete ads[id]}
  // Les fiches encore à lire : celles des ventes vues dans la liste, et celles dont la page ne s'est pas ouverte la dernière fois.
  const sheets={...old.sheets}
  for(const i of sold)sheets[i.id]=0
  for(const [id] of back)delete sheets[id]
  return {sold,back,row:{sheets,login:reading.login||old.login||'',read_at:at,online,count:reading.count,complete,ads,missing,closed:[...closed.values()].slice(-pace.closed)}}
}

async function readLog(db,id,day){
  const v=await readSetting(db,logKey(id,day))
  return {id,day,sold:Array.isArray(v?.sold)?v.sold:[]}
}
async function addSales(db,id,now,sold){
  if(!sold.length)return
  const day=parisDay(now),log=await readLog(db,id,day)
  // Une même vente n'est comptée qu'une fois, même si le robot renvoie son relevé.
  for(const item of sold)if(!log.sold.some(i=>i.id===item.id))log.sold.push({...item,at:iso(now)})
  await saveSetting(db,logKey(id,day),log)
}
// La fiche d'une annonce déjà comptée comme vendue (bandeau « Vendu » dans la liste) : elle complète la vente d'aujourd'hui
// ou d'hier, sans la compter une deuxième fois.
async function addSheets(db,id,now,sheets){
  for(const day of sheets.size?[parisDay(now),parisDay(now-24*hour)]:[]){
    const log=await readLog(db,id,day)
    if(!log.sold.some(i=>sheets.has(i.id)))continue
    await saveSetting(db,logKey(id,day),{...log,sold:log.sold.map(i=>sheets.has(i.id)?{...i,...sheets.get(i.id)}:i)})
    for(const i of log.sold)sheets.delete(i.id)
  }
}
// Une annonce vendue qui revient en ligne (vente annulée) : elle sort des ventes de ce jour-là.
async function undo(db,id,back){
  for(const day of new Set(back.map(b=>b[1]))){
    const ids=new Set(back.filter(b=>b[1]===day).map(b=>b[0])),log=await readLog(db,id,day)
    if(log.sold.some(i=>ids.has(i.id)))await saveSetting(db,logKey(id,day),{...log,sold:log.sold.filter(i=>!ids.has(i.id))})
  }
}
// Un compte « selfie » : l'habit est porté sur ses photos. Le robot l'a vu en le trouvant, ou l'IA en relisant ses photos.
const isSelfie=async(db,id)=>{const [config,looked]=await Promise.all([readConfig(db),readReviews(db)]);return config.accounts.find(a=>a.id===id)?.found?.selfie===true||selfieCloset(looked.accounts[id])}
async function stop(db,state,problem,now,clothes){
  const refused=clothes?(state.clothes_refused||0)+1:0,tired=refused>=pace.tired
  await saveState(db,{...state,paused_until:iso(now+pace.pause),reason:problem,...(refused&&{clothes_refused:tired?0:refused}),...(tired&&{clothes_rest:iso(now+pace.rest)})},now)
  return {saved:true,paused:true,check:[]}
}
const blocked=problem=>problem==='human_check'||problem==='refused'

// Le robot rend un dressing lu ; le site répond avec les annonces disparues à aller vérifier une par une.
export const rivalReport=(db,device,body,now=Date.now())=>oneByOne(()=>closetRead(db,device,body,now))
async function closetRead(db,device,body,now){
  const id=isAd(body?.id)?body.id:'',state=id?await readState(db,[id]):null
  if(!followed(state?.accounts[id]))return {saved:false,check:[]}
  const problem=text(body.problem,40),clothes=forClothes(device,body)
  if(blocked(problem))return stop(db,state,problem,now,clothes)
  const before=problem?null:await readSetting(db,rowKey(id))
  const items=[...new Map((Array.isArray(body.items)?body.items.slice(0,pace.ads):[]).map(ad).filter(Boolean).map(i=>[i.id,i])).values()]
  const count=Number.isInteger(body.count)&&body.count>=0?body.count:null
  // Un dressing soudain vide (vacances, compte bloqué, page mal chargée) n'est pas une journée où tout s'est vendu.
  const failed=problem||(!items.length&&Object.keys(before?.ads||{}).length>=3?'empty':'')
  if(failed){
    state.accounts[id]={...state.accounts[id],problem:failed,fails:(state.accounts[id].fails||0)+1}
    await saveState(db,state,now)
    return {saved:true,check:[]}
  }
  if(clothes&&state.clothes_refused)state.clothes_refused=0
  const {row,sold,back}=compareCloset(before,{login:text(body.login,80),count,items},now)
  if(back.length)await undo(db,id,back)
  // Le jour de vente d'abord, puis les ventes : si une écriture échoue ensuite, la vente reste visible, et la prochaine
  // lecture la retrouve sans la compter deux fois.
  if(sold.length){state.accounts[id]=mark(state.accounts[id],true,now);await saveState(db,state,now)}
  await addSales(db,id,now,sold)
  await saveSetting(db,rowKey(id),row)
  state.accounts[id]={...mark(state.accounts[id],false,now),login:row.login,read_at:row.read_at,online:row.online,complete:row.complete,problem:null,fails:undefined,
    since:state.accounts[id]?.since||row.read_at,waiting:Object.keys(row.missing).length,
    clothes:items.length?mostlyClothes(items)||undefined:state.accounts[id]?.clothes}
  await saveState(db,state,now)
  // Tout est enregistré : une panne de la recherche de nouveaux comptes ne coûte jamais une vente.
  await scoutIdeas(db,Object.values(row.ads),sold,{selfie:state.accounts[id]?.clothes===true&&await isSelfie(db,id).catch(()=>false)}).catch(()=>{})
  // Un bon compte montré par l'utilisateur, lu pour la première fois : il entre dans l'entraînement et donne ses recherches.
  if(!before&&await readExample(db,id,items,now).catch(()=>false))await exampleIdeas(db,items).catch(()=>{})
  // Le regard sur les photos se fait à côté : le robot n'attend pas l'IA.
  void rivalReview(db,now).catch(e=>console.warn('rival_review_failed',e.message))
  const list=Object.values(row.missing).sort((a,b)=>a.tries-b.tries||(a.since<b.since?-1:a.since>b.since?1:0)).slice(0,pace.checks)
  // Vendue directement dans la liste : sa page est ouverte quand même, pour garder la fiche de l'annonce.
  // Une fiche déjà manquée ne prend que la place qui reste : les annonces disparues d'abord.
  const sheets=Object.entries(row.sheets),unread=[...sheets.filter(s=>!s[1]).slice(0,pace.checks),...sheets.filter(s=>s[1]).slice(0,Math.max(0,pace.checks-list.length))].map(([id])=>({id}))
  return {saved:true,check:[...unread,...list].map(i=>({id:i.id,url:itemUrl(i.id)}))}
}

// Un compte pas encore regardé : quelques photos de son dressing passent devant l'IA (rival-review.js).
export async function rivalReview(db,now=Date.now(),tools){
  if(!tools&&!process.env.gemini_vinted)return null
  const {accounts,kept}=await readConfig(db),state=await readState(db)
  // Gemini au quota ou en panne : Muse regarde à sa place, dans son plafond du mois (photo-muse.js).
  const r=await reviewNext(db,{accounts,adsOf:async id=>Object.values((await readSetting(db,rowKey(id)))?.ads||{}),now,tools:tools||{judge:closetJudge(db,now)},again:a=>state.accounts[a.id]?.clothes===true})
  // Suivi sans avoir été regardé (l'IA ne répondait pas ce jour-là) : ce n'était pas du drop, il ressort de lui-même.
  // Sauf si l'utilisateur l'a validé lui-même dans le tri : son avis passe avant celui de l'IA.
  if(r?.verdict==='out'&&accounts.find(a=>a.id===r.id)?.found?.waiting&&!kept.includes(r.id))await saveRivals(db,{action:'rival-reject',id:r.id,auto:true},now)
  return r
}
// Les avis, avec les annonces montrées à l'IA.
export async function listReviews(db){
  const [config,state,reviews]=await Promise.all([readConfig(db),readState(db),readReviews(db)])
  return {until:reviews.until,left:config.accounts.filter(a=>!reviews.accounts[a.id]).length,
    accounts:config.accounts.filter(a=>reviews.accounts[a.id]).map(a=>({id:a.id,login:state.accounts[a.id]?.login||a.login||a.id,url:closetUrl(a.id),note:a.found?.note??null,...reviews.accounts[a.id],verdict:reviewVerdict(reviews.accounts[a.id])}))}
}

// Tri des comptes par l'utilisateur : les comptes suivis qu'il n'a pas encore validés, quelques-uns à la fois, avec des photos
// de leur dressing. Ceux que l'IA juge hors sujet passent d'abord, puis les douteux, puis ceux qu'elle n'a pas regardés.
// skip : les comptes remis à plus tard pendant ce tri.
const sortRank={out:0,doubt:1,unknown:2,drop:3}
export async function listSort(db,{limit=6,skip=''}={}){
  const [config,state,reviews]=await Promise.all([readConfig(db),readState(db),readReviews(db)])
  const later=new Set(String(skip||'').split(',').filter(isAd).slice(0,200)),kept=new Set(config.kept)
  // Les comptes de vêtements se jugent dans l'entraînement (listTrain), pas ici.
  const waiting=config.accounts.filter(a=>!kept.has(a.id)&&!state.accounts[a.id]?.clothes).map(a=>({a,review:reviews.accounts[a.id]||null}))
    .map(x=>({...x,verdict:x.review?reviewVerdict(x.review):'unknown'}))
    .sort((x,y)=>sortRank[x.verdict]-sortRank[y.verdict]||(x.a.found?.note??9)-(y.a.found?.note??9)||(x.a.id<y.a.id?-1:1))
  const accounts=await Promise.all(waiting.filter(x=>!later.has(x.a.id)).slice(0,Math.min(12,Math.max(1,Number(limit)||6))).map(async({a,review,verdict})=>{
    // Pas encore regardé par l'IA : quelques annonces prises d'un bout à l'autre de son dressing.
    const shown=review?.shown?.length?review.shown:sampleAds(Object.values((await readSetting(db,rowKey(a.id)))?.ads||{}))
    const s=state.accounts[a.id]||{}
    return {id:a.id,login:s.login||a.login||a.id,url:closetUrl(a.id),verdict,n:review?.n||0,other:review?.other||0,found:!!a.found,online:s.online??null,sold_at:s.sold_at||null,
      photos:shown.map(p=>({title:text(p.title,90),price:Number.isFinite(p.price)?p.price:null,image:image(p.image)})).filter(p=>p.image).slice(0,8)}
  }))
  return {left:waiting.length,kept:config.accounts.filter(a=>kept.has(a.id)).length,accounts}
}
// L'entraînement du robot des vêtements : les vendeurs qu'il vient de trouver, puis les comptes de vêtements déjà suivis que
// l'utilisateur n'a pas encore jugés. Chacun avec ses photos ; il répond « Bon compte » ou « Pas bon » (action rival-train).
const cards=list=>list.map(p=>({title:text(p.title,90),price:Number.isFinite(p.price)?p.price:null,image:image(p.image)})).filter(p=>p.image).slice(0,8)
export async function listTrain(db,{limit=6,skip=''}={}){
  const [config,state,doc]=await Promise.all([readConfig(db),readState(db),readTrain(db)])
  const later=new Set(String(skip||'').split(',').filter(isAd).slice(0,200)),max=Math.min(12,Math.max(1,Number(limit)||6))
  // Ceux qui vendent le plus d'abord. Parmi les comptes déjà suivis : ceux suivis d'office parce qu'ils vendent beaucoup, puis
  // par dernière vente vue.
  const fresh=doc.waiting.map(w=>({id:w.id,login:w.login||w.id,url:closetUrl(w.id),fresh:true,online:null,sales:w.sales,...(w.pace>w.sales&&{pace:w.pace}),sold_at:null,why:w.why||[],photos:cards(w.photos||[])}))
    .sort((a,b)=>(b.pace||b.sales||0)-(a.pace||a.sales||0))
  const old=toTrain(config,state).sort((a,b)=>Number(!!b.found?.busy)-Number(!!a.found?.busy)||((state.accounts[b.id].sold_at||'')<(state.accounts[a.id].sold_at||'')?-1:1))
  const accounts=await Promise.all([...fresh,...old].filter(a=>!later.has(a.id)).slice(0,max).map(async a=>{
    if(a.fresh)return a
    const s=state.accounts[a.id]
    return {id:a.id,login:s.login||a.login||a.id,url:closetUrl(a.id),fresh:false,online:s.online??null,sales:a.found?.busy?a.found.sales:null,...(a.found?.busy&&{busy:true,...(a.found.pace>a.found.sales&&{pace:a.found.pace})}),sold_at:s.sold_at||null,why:a.found?.busy?a.found.why||[]:[],photos:cards(sampleAds(await adsOf(db,a.id)))}
  }))
  return {...trainView(doc),left:fresh.length+old.length,accounts}
}
const adsOf=async(db,id)=>Object.values((await readSetting(db,rowKey(id)))?.ads||{})
// Un compte suivi tout seul après l'entraînement (auto) n'est pas redemandé : « Pas du drop » reste dans la liste des comptes.
const toTrain=(config,state)=>{const kept=new Set(config.kept);return config.accounts.filter(a=>!kept.has(a.id)&&!a.found?.auto&&state.accounts[a.id]?.clothes)}
// Son avis sur un compte de vêtements suivi, d'où qu'il vienne, sert aussi à l'entraînement.
async function teach(db,id,good,now){
  const ads=await adsOf(db,id)
  if(ads.length<4||!mostlyClothes(ads))return
  await answer(db,{id,good,signs:signsOf(ads)},now)
  if(good)await exampleIdeas(db,ads)
}

// Le robot rend une recherche de nouveaux comptes : résultats d'une recherche, vendeur d'une annonce, ou dressing d'un vendeur.
export async function rivalScout(db,device,body,now=Date.now(),look=process.env.gemini_vinted?(ads,note)=>lookAt(ads,note,{tools:{judge:closetJudge(db,now)}}):lookAt){
  const problem=text(body?.problem,40),head=await readState(db,[]),clothes=forClothes(device,body)
  const items=[...new Map((Array.isArray(body?.items)?body.items.slice(0,300):[]).map(ad).filter(Boolean).map(i=>[i.id,i])).values()]
  // Garde-fou atteint : un nouveau compte drop n'entre que si un compte sans vente peut lui laisser sa place. C'est le seul cas
  // où toute la liste est relue ; sinon une page de recherche ne lit que le paquet du vendeur concerné.
  const count=head.v===3?Object.keys(head.due).length:(await readConfig(db)).accounts.length
  const full=count>=pace.accounts,idle=full?idleAccount(await readConfig(db),await readState(db),now):null
  const known=async id=>taken((await readState(db,[id])).accounts[id])
  const {saved,follow}=await scoutReport(db,{taken:known,room:!full||!!idle,swap:full,look,body:{...body,problem},items,login:text(body?.login,80),now,clothes})
  // Relu ici : l'autre robot a pu écrire pendant que l'IA regardait les photos.
  if(blocked(problem))return oneByOne(async()=>stop(db,await readState(db,[]),problem,now,clothes))
  if(clothes&&!problem&&head.clothes_refused)await oneByOne(async()=>saveState(db,{...await readState(db,[]),clothes_refused:0},now))
  if(follow)await oneByOne(async()=>{
    // Relu juste avant d'écrire : un compte ajouté à la main pendant la lecture n'est pas perdu.
    const fresh=await readConfig(db)
    if(!fresh.accounts.some(a=>a.id===follow.id)&&!fresh.rejected.includes(follow.id)){
      const out=fresh.accounts.length>=pace.accounts&&idle&&fresh.accounts.some(a=>a.id===idle.id)?idle.id:''
      const accounts=fresh.accounts.filter(a=>a.id!==out)
      if(accounts.length<pace.accounts){
        await saveSetting(db,configKey,{...fresh,accounts:[...accounts,follow],retired:out?[...fresh.retired.filter(id=>id!==out),out]:fresh.retired})
        // Le nouveau compte reçoit son résumé ; celui du compte sorti ne sert plus. Ses ventes passées restent enregistrées.
        const state=await readState(db,[follow.id,...(out?[out]:[])]),{off,rejected,...kept}=state.accounts[follow.id]||{}
        if(out)delete state.accounts[out]
        state.accounts[follow.id]={...kept,added_at:follow.added_at,...(clothes&&{clothes:true})}
        await saveState(db,state,now)
      }
    }
  })
  return {saved}
}

// Ce que disent les pages des annonces disparues. Vendue : elle compte. Introuvable (masquée ou supprimée) : on l'oublie.
// Encore là, ou page pas lisible : on regarde à nouveau aux passages suivants, puis on l'oublie.
export const rivalChecked=(db,device,body,now=Date.now())=>oneByOne(()=>pagesRead(db,device,body,now))
async function pagesRead(db,device,body,now){
  const id=isAd(body?.id)?body.id:'',row=id?await readSetting(db,rowKey(id)):null
  if(!row)return {saved:false}
  const sold=[],sheets=new Map(),missing={...row.missing},closed=[...(row.closed||[])],unread={...row.sheets}
  for(const r of Array.isArray(body.results)?body.results.slice(0,50):[]){
    const item=isAd(r?.id)?missing[r.id]:null
    if(!item){
      // Pas une annonce disparue : c'est la fiche d'une vente déjà comptée, ou rien.
      const sheet=isAd(r?.id)&&r.state==='sold'?adSheet(r.details):{}
      if(Object.keys(sheet).length){sheets.set(r.id,sheet);delete unread[r.id]}
      // Page à moitié chargée : sans sa fiche, la vente n'a ni rubrique ni mesures et ne peut pas être reprise. Nouvel essai.
      else if(r?.id in unread&&(r.state==='gone'||++unread[r.id]>=pace.sheets))delete unread[r.id]
      continue
    }
    const {tries,...kept}=item,again=(tries||0)+1
    if(r.state==='sold'){const sheet=adSheet(r.details);sold.push({...kept,...sheet});if(!Object.keys(sheet).length)unread[r.id]=1;closed.push([r.id,parisDay(now)])}
    // Réservée : l'achat est souvent en cours, on lui laisse une journée. Page qui ne s'ouvre pas : elle n'a rien dit, pareil.
    if(r.state==='sold'||r.state==='gone'||again>=(r.state==='reserved'?24:r.state==='online'?6:pace.blind))delete missing[r.id]
    else missing[r.id]={...item,tries:again}
  }
  const state=await readState(db,[id])
  if(sold.length&&state.accounts[id]){state.accounts[id]=mark(state.accounts[id],true,now);await saveState(db,state,now)}
  await addSales(db,id,now,sold)
  await addSheets(db,id,now,sheets)
  await saveSetting(db,rowKey(id),{...row,sheets:unread,missing,closed:closed.slice(-pace.closed)})
  if(state.accounts[id])state.accounts[id]={...state.accounts[id],waiting:Object.keys(missing).length}
  if(blocked(body.problem))return stop(db,state,body.problem,now,forClothes(device,body))
  await saveState(db,state,now)
  // Un article qui vient de se vendre : la recherche de nouveaux comptes ira voir qui d'autre le vend.
  await scoutIdeas(db,[],sold,{selfie:state.accounts[id]?.clothes===true&&await isSelfie(db,id).catch(()=>false)}).catch(()=>{})
  return {saved:true,sold:sold.length}
}

// Temps passé en ligne, en heures, du milieu d'un passage du robot au milieu de l'autre. Inconnu si l'annonce était déjà là
// au début du suivi, ou si le robot est resté éteint trop longtemps pour que la durée veuille dire quelque chose.
function hoursOnline({posted,since,at}){
  const [a,b,c,d]=[posted?.[0],posted?.[1],since,at].map(v=>Date.parse(v||'')/hour),long=(c+d-a-b)/2,doubt=(b-a+d-c)/2
  return long>=0&&(doubt<=1.5||long>=doubt*3)?Math.max(1,Math.round(long)):null
}
export function periodDays(period,now=Date.now()){
  const noon=Date.parse(parisDay(now)+'T12:00:00Z'),day=k=>parisDay(noon-k*24*hour)
  return period==='yesterday'?[day(1)]:period==='week'||period==='month'?Array.from({length:period==='week'?7:30},(_,k)=>day(k)):[day(0)]
}
// Les journaux de vente des comptes suivis pour ces jours-là.
async function readLogs(db,config,state,days){
  // Un compte suivi avant ce repère des jours de vente n'en a pas encore : tous ses jours sont lus, comme avant.
  const keys=config.accounts.flatMap(a=>days.filter(d=>state.accounts[a.id]?.days?.includes(d)??true).map(d=>logKey(a.id,d)))
  // Sans ce que le robot ne relève plus (chaussures, sacs de marque ou peu aimés, bijoux de marque : rival-wanted.js).
  const logs=keys.length?await keepWanted(db,(await readParts(keys,async part=>check(await db.from('scalency_settings').select('id,value').in('id',part)))).flat().map(r=>r.value)):[]
  const from=config.clothes_from,old=i=>isClothing(i)&&i.at<from
  return from?logs.map(l=>Array.isArray(l?.sold)&&l.sold.some(old)?{...l,sold:l.sold.filter(i=>!old(i))}:l):logs
}
// Recherche Temu : le robot demande quel article vendu chercher. Les ventes d'hier et d'aujourd'hui alimentent la file.
// tools : l'IA et le téléchargement des photos, remplacés dans les tests.
const salesOf=(db,days)=>async()=>{
  const [config,state]=await Promise.all([readConfig(db),readState(db)])
  return (await readLogs(db,config,state,days)).flatMap(l=>(Array.isArray(l?.sold)?l.sold:[]).map(i=>({id:i.id,day:l.day,title:i.title,price:i.price,image:image(i.image),at:i.at,category:i.category||[],size:size(i.size),likes:i.likes||0,
    photos:(Array.isArray(i.photos)?i.photos:[]).map(image).filter(Boolean).slice(0,4)})))
}
const recentSales=(db,now)=>salesOf(db,[...periodDays('today',now),...periodDays('yesterday',now)])
// Le téléphone cherche plus loin : les ventes des sept derniers jours, pour ne perdre aucun article quand la file est longue.
const weekSales=(db,now)=>salesOf(db,periodDays('week',now))
export async function temuNext(db,device,body,now=Date.now(),tools={}){
  return device?.enabled?temuJob(db,{...tools,now,sales:recentSales(db,now)}):{wait:1800}
}
// La même recherche par photo, dans les applis SHEIN et Temu du téléphone du robot. Le même interrupteur l'allume.
export async function phoneNext(db,device,body,now=Date.now()){
  return device?.enabled?phoneJob(db,{now,on:await temuOn(db),sales:weekSales(db,now),clothes:isClothesRobot(device)}):{wait:1800}
}
export const phoneReport=async(db,device,body,now=Date.now(),tools={})=>device?.enabled?phoneResult(db,body,now,{...tools,clothes:isClothesRobot(device)}):{saved:false}
export const temuReport=async(db,device,body,now=Date.now(),tools={})=>device?.enabled?temuResult(db,body,now,tools):{saved:false}

// L'onglet « Concurrents » : les comptes suivis et leurs ventes sur la période.
export async function listRivals(db,period,now=Date.now()){
  const days=periodDays(period,now),[config,state,scout,temu,robots,worn,train,looked]=await Promise.all([readConfig(db),readState(db),scoutView(db,now),temuView(db,days,now,periodDays('month',now)),readRobots(db,now).catch(()=>[]),scoutView(db,now,true),readTrain(db),readReviews(db).catch(()=>({accounts:{}}))])
  const logs=await readLogs(db,config,state,days)
  const paused=Date.parse(state.paused_until||'')>now
  // En retard : pas relu depuis plus de deux fois son rythme. Avec beaucoup de comptes, le robot lit d'abord ceux qui vendent.
  const late=config.accounts.filter(a=>{const s=state.accounts[a.id]||{},last=Date.parse(s.read_at||a.added_at||'')||0;return !s.problem&&last&&now-last>2*readEvery(s,now)+hour}).length
  const sorted=new Set(config.kept)
  // Vêtements : SHEIN seulement (consigne du 02/01/2027). Un vêtement trouvé sur Temu avant elle est montré « en recherche » : le
  // téléphone le recherche sur SHEIN. Vendu il y a plus de sept jours, le téléphone ne le cherche plus : « pas trouvé ».
  const week=new Set(periodDays('week',now))
  const match=i=>{const r=temu.results.get(i.id)||null;return r&&(r.state==='found'||r.state==='maybe')&&isClothing(i)&&!fromShein(r)?{state:week.has(parisDay(Date.parse(i.at)||0))?'waiting':'none'}:r}
  return {on:config.on,scout,scout_clothes:worn,train:{...trainView(train),left:train.waiting.length+toTrain(config,state).length},temu:temu.status,robots,unsorted:config.accounts.filter(a=>!sorted.has(a.id)&&!state.accounts[a.id]?.clothes).length,max:pace.accounts,late,last_at:state.last_at||null,paused_until:paused?state.paused_until:null,reason:paused?state.reason||null:null,
    accounts:config.accounts.map(a=>{
      const s=state.accounts[a.id]||{},mine=logs.filter(l=>l?.id===a.id)
      const sold=mine.flatMap(l=>Array.isArray(l.sold)?l.sold:[]).sort((x,y)=>x.at<y.at?1:x.at>y.at?-1:x.id<y.id?1:-1)
      // selfie : compte de vêtements dont les photos montrent l'habit porté (vu par l'IA, à la découverte ou depuis).
      return {id:a.id,login:s.login||a.login||a.id,url:closetUrl(a.id),found:a.found||null,...(s.clothes&&(a.found?.selfie||selfieCloset(looked.accounts[a.id]))&&{selfie:true}),every:readEvery(s,now)/hour,read_at:s.read_at||null,since:s.since||null,online:s.online??null,complete:s.complete!==false,problem:s.problem||null,waiting:s.waiting||0,
        sold:sold.map(({posted,...i})=>({...i,size:size(i.size),hours:hoursOnline({...i,posted}),url:itemUrl(i.id),temu:match(i),...(isClothing(i)&&{clothes:true})}))}
    })}
}

// Le compte sort du suivi : son résumé est gardé (remettre le compte retrouve ses ventes), marqué « sorti ».
async function leave(db,id,rejected,now){
  const state=await readState(db,[id])
  state.accounts[id]={...state.accounts[id],off:true,...(rejected&&{rejected:true})}
  await saveState(db,state,now)
}
// Des comptes de vêtements entrent dans le suivi : chacun reçoit son résumé.
async function follow(db,accounts,now){
  if(!accounts.length)return
  const state=await readState(db,accounts.map(a=>a.id))
  for(const a of accounts){const {off,rejected,...kept}=state.accounts[a.id]||{};state.accounts[a.id]={...kept,added_at:a.added_at,clothes:true}}
  await saveState(db,state,now)
}
// Remise à zéro de l'onglet Vêtements (sa demande du 02/01/2027, après le modèle de son concurrent : « on repart à zéro ») :
// les comptes de vêtements sortent du suivi, leurs annonces et leurs ventes sont effacées, les vêtements déjà vendus par les
// autres comptes ne sont plus montrés (clothes_from), et le robot des vêtements oublie ce qu'il a vu et ce qu'il cherchait.
// Restent : les comptes d'articles et leurs ventes, ses réponses d'entraînement, ses « Pas bon ».
// sure : sans lui, rien n'est touché ; la réponse dit seulement ce qui partirait.
async function resetClothes(db,config,sure,now){
  const state=await readState(db),worn=Object.keys(state.accounts).filter(id=>state.accounts[id]?.clothes),gone=new Set(worn)
  const out=config.accounts.filter(a=>gone.has(a.id))
  if(!sure){
    // articles : les vêtements montrés sur trente jours. objects : ce que ces comptes ont vendu d'autre, qui partirait aussi.
    const logs=await readLogs(db,config,state,periodDays('month',now)),sold=l=>Array.isArray(l?.sold)?l.sold:[]
    return {reset:false,accounts:out.length,kept:out.filter(a=>config.kept.includes(a.id)).length,articles:logs.flatMap(sold).filter(isClothing).length,
      objects:logs.filter(l=>gone.has(l.id)).flatMap(sold).filter(i=>!isClothing(i)).length,waiting:(await readTrain(db)).waiting.length}
  }
  await saveSetting(db,configKey,{...config,accounts:config.accounts.filter(a=>!gone.has(a.id)),kept:config.kept.filter(id=>!gone.has(id)),retired:config.retired.filter(id=>!gone.has(id)),clothes_from:iso(now)})
  // Les fiches d'abord, les résumés ensuite : interrompue, la remise à zéro se relance et finit le travail.
  for(let k=0;k<worn.length;k+=100)check(await db.from('scalency_settings').delete().in('id',worn.slice(k,k+100).map(rowKey)))
  for(let k=0;k<worn.length;k+=8)await Promise.all(worn.slice(k,k+8).map(async id=>check(await db.from('scalency_settings').delete().like('id',logKey(id,'%')))))
  // Un « Pas bon » reste refusé : son résumé garde seulement cela.
  for(const id of worn){if(state.accounts[id].rejected===true)state.accounts[id]={off:true,rejected:true,clothes:true};else delete state.accounts[id]}
  await saveState(db,state,now)
  await forgetClothes(db);await forgetWaiting(db)
  return {reset:true,accounts:out.length}
}
export const saveRivals=(db,body,now=Date.now(),wake=notifyCollector)=>oneByOne(()=>change(db,body,now,wake))
async function change(db,body,now,wake){
  const config=await readConfig(db)
  if(body?.action==='rival-reset-clothes')return resetClothes(db,config,body.sure===true,now)
  if(body?.action==='rival-add'){
    const {accounts,error}=rivalLinks(body.links)
    if(error)throw new AppError('« '+error+' » n’est pas un lien de profil Vinted. Ouvre le profil du vendeur et copie son adresse (vinted.fr/member/…).')
    if(!accounts.length)throw new AppError('Colle le lien du profil Vinted à suivre.')
    const added=accounts.filter(a=>!config.accounts.some(b=>b.id===a.id))
    if(!added.length)throw new AppError(accounts.length>1?'Ces comptes sont déjà suivis.':'Ce compte est déjà suivi.',409)
    if(config.accounts.length+added.length>pace.accounts)throw new AppError('Tu peux suivre '+pace.accounts+' comptes au plus.')
    await saveSetting(db,configKey,{...config,accounts:[...config.accounts,...added.map(a=>({...a,added_at:iso(now)}))]})
    // Chaque compte reçoit son résumé : c'est lui qui dit au robot que le compte est suivi.
    const state=await readState(db,added.map(a=>a.id))
    for(const a of added){const {off,rejected,...kept}=state.accounts[a.id]||{};state.accounts[a.id]={...kept,added_at:iso(now)}}
    await saveState(db,state,now)
    return {added:added.length}
  }
  if(body?.action==='rival-remove'){
    // L'historique reste : remettre le compte le retrouve.
    if(!config.accounts.some(a=>a.id===body.id))throw new AppError('Ce compte n’est plus suivi.',409)
    await saveSetting(db,configKey,{...config,accounts:config.accounts.filter(a=>a.id!==body.id)})
    await leave(db,body.id,false,now)
    return {removed:1}
  }
  if(body?.action==='rival-keep'){
    // « Drop : je garde » : le compte reste suivi et ne revient plus dans le tri.
    if(!config.accounts.some(a=>a.id===body.id))throw new AppError('Ce compte n’est plus suivi.',409)
    await saveSetting(db,configKey,{...config,kept:[...config.kept.filter(id=>id!==body.id),body.id]})
    await teach(db,body.id,true,now)
    return {kept:1}
  }
  if(body?.action==='rival-reject'){
    // « Pas du drop » : le compte sort du suivi et la recherche automatique ne le reprendra pas.
    if(!config.accounts.some(a=>a.id===body.id))throw new AppError('Ce compte n’est plus suivi.',409)
    await saveSetting(db,configKey,{...config,accounts:config.accounts.filter(a=>a.id!==body.id),rejected:[...config.rejected.filter(id=>id!==body.id),body.id]})
    await leave(db,body.id,true,now)
    // auto : c'est l'IA qui l'écarte, pas l'utilisateur. L'entraînement n'apprend que de lui.
    if(!body.auto)await teach(db,body.id,false,now)
    return {removed:1}
  }
  if(body?.action==='rival-train'){
    if(!isAd(body.id)||typeof body.good!=='boolean')throw new AppError('Réponse invalide.')
    const found=(await readTrain(db)).waiting.find(w=>w.id===body.id)
    // Un compte déjà suivi : gardé, ou sorti du suivi pour de bon.
    if(!found)return change(db,{action:body.good?'rival-keep':'rival-reject',id:body.id},now,wake)
    const others=config.accounts.filter(a=>a.id!==body.id),rejected=config.rejected.filter(id=>id!==body.id)
    if(body.good){
      if(others.length>=pace.accounts)throw new AppError('Tu peux suivre '+pace.accounts+' comptes au plus.')
      const account={id:body.id,login:found.login,added_at:iso(now),found:{at:iso(now),note:found.note,sales:found.sales,likes:found.likes,why:found.why,q:found.q}}
      await saveSetting(db,configKey,{...config,rejected,accounts:[...others,account],kept:[...config.kept.filter(id=>id!==body.id),body.id]})
      await follow(db,[account],now)
    }else{
      await saveSetting(db,configKey,{...config,accounts:others,rejected:[...rejected,body.id]})
      await leave(db,body.id,true,now)
    }
    // La réponse en dernier : si une écriture échoue avant, le compte est encore à juger et le même clic recommence tout.
    if(body.good)await exampleIdeas(db,found.photos||[])
    await answer(db,{id:body.id,good:body.good,signs:found.signs},now)
    return body.good?{kept:1}:{removed:1}
  }
  if(body?.action==='rival-train-add'){
    // De bons comptes que l'utilisateur connaît : suivis, validés, et montrés en exemple au robot.
    const {accounts,error}=rivalLinks(body.links)
    if(error)throw new AppError('« '+error+' » n’est pas un lien de profil Vinted. Ouvre le profil du vendeur et copie son adresse (vinted.fr/member/…).')
    if(!accounts.length)throw new AppError('Colle le lien d’un bon compte Vinted.')
    const ids=new Set(accounts.map(a=>a.id)),added=accounts.filter(a=>!config.accounts.some(b=>b.id===a.id)).map(a=>({...a,added_at:iso(now)}))
    if(config.accounts.length+added.length>pace.accounts)throw new AppError('Tu peux suivre '+pace.accounts+' comptes au plus.')
    await saveSetting(db,configKey,{...config,accounts:[...config.accounts,...added],rejected:config.rejected.filter(id=>!ids.has(id)),kept:[...config.kept.filter(id=>!ids.has(id)),...ids]})
    await follow(db,added,now)
    const waiting=(await readTrain(db)).waiting
    for(const {id} of accounts){
      const ads=await adsOf(db,id),seen=waiting.find(w=>w.id===id)?.signs||(ads.length>=4?signsOf(ads):null)
      await answer(db,{id,good:true,signs:seen},now)
      if(ads.length)await exampleIdeas(db,ads)
    }
    return {added:added.length,examples:accounts.length}
  }
  if(body?.scout!==undefined){
    if(typeof body.scout!=='boolean')throw new AppError('Réglage invalide.')
    await setScout(db,body.scout)
  }
  if(body?.temu!==undefined||body?.temu_resume!==undefined){
    if(body.temu!==undefined&&typeof body.temu!=='boolean'||body.temu_resume!==undefined&&body.temu_resume!==true)throw new AppError('Réglage invalide.')
    await setTemu(db,{on:body.temu,resume:body.temu_resume})
  }
  if(body?.on!==undefined&&typeof body.on!=='boolean')throw new AppError('Réglage invalide.')
  if(body?.on!==undefined)await saveSetting(db,configKey,{...config,on:body.on})
  // Le calendrier porte aussi l'interrupteur du suivi : le robot n'a que cette fiche à lire.
  if(body?.on!==undefined||body?.resume===true)await saveState(db,{...await readState(db,[]),...(body.on!==undefined&&{on:body.on}),...(body.resume===true&&{paused_until:null,reason:null,clothes_rest:null,clothes_refused:0})},now)
  // Reprise ou allumage : le robot est prévenu tout de suite, au lieu d'attendre son prochain passage (jusqu'à dix minutes).
  if(body?.resume===true||body?.temu_resume===true||body?.on===true||body?.temu===true)await Promise.resolve(wake(db)).catch(()=>{})
  return {on:body?.on??config.on}
}

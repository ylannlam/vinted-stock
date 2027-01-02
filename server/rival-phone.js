// Recherche par photo des articles vendus par les concurrents, dans les applis SHEIN et Temu du téléphone Android du robot.
// Un vêtement : SHEIN seulement (consigne du 02/01/2027, « pour les vêtements c'est exclusivement de la recherche shein »).
// Tout le reste : Temu d'abord, puis SHEIN. Aucune limite de nombre.
// Rien de sûr dans les deux applis : une seconde passe, avec une autre photo de l'annonce et deux fois plus de produits lus.
// Une panne n'est jamais un « pas trouvé » : photo illisible, appli muette, comparaison impossible ou lien non copié sont notés
// (why, nolink) et l'article est repris plus tard, deux fois au plus.
// Les ventes des sept derniers jours sont cherchées, les plus récentes d'abord. Celles d'aujourd'hui et d'hier : sans limite.
// Le rattrapage (ventes plus anciennes, secondes passes) a un nombre de recherches par jour, pour laisser du quota gratuit
// de l'IA aux textes des annonces ; ce qui dépasse attend le lendemain, rien n'est abandonné.
// Le robot rend les premiers produits (photo, titre, prix) ; une IA (Gemini, quota gratuit) dit lequel est le même ; le robot
// copie alors son lien, et la photo officielle vient de ce lien. Rien trouvé dans les deux applis : l'ancienne recherche par
// mots (rival-temu.js) essaie à son tour.
//   rival-phone              file d'attente, article en cours, pauses de chaque appli
//   rival-phone-clothes      la même chose pour le téléphone du robot des vêtements. Tant qu'il cherche, il prend tous les
//                            vêtements et l'autre téléphone garde le reste ; s'il s'arrête une heure, l'autre reprend tout
//   rival-temu-log:<jour>    les résultats, les mêmes que ceux de la recherche par mots
// Un article de l'utilisateur qui vient de se vendre (own, sold-fresh.js) passe avant tous les autres : une passe, dans le même ordre
// d'applis, pour savoir s'il se trouve moins cher aujourd'hui. Son résultat va avec sa vente, jamais dans ce journal.
import {parisDay} from './allocation-performance.js'
import {plain} from './drop-score.js'
import {pickTemuMatch} from './listing-gemini-free.js'
import {shadow} from './photo-trial.js'
import {museSecond,museView} from './photo-muse.js'
import {dropLink,sheinPhoto,temuPhoto} from '../src/lib/realArticles.js'
import {titleWords} from '../src/lib/rivalGroups.js'
import {isBag,rivalType} from '../src/lib/rivalCategory.js'
import {beats,freshPace,goodsIn,saveFresh,soldToSearch} from './sold-fresh.js'
import {ago,cheapest,copyKey,iso,keyOf,list,locked,phoneKey,piecesOf,read,readLog,save,seconds,small,text,tick,writeLog} from './rival-log.js'

const minute=60000,hour=60*minute
// deep : produits lus à la seconde passe. queue : articles gardés en file à la fois (les suivants entrent au remplissage d'après).
// extra : recherches de rattrapage par jour et par téléphone. again, retry : reprises d'un article après une panne, et leur délai.
// winner : vendu autant de fois dans la semaine, un article passe avec les ventes du jour même si la sienne est plus ancienne.
// hot : favoris d'un vêtement qui plaît, puis d'un vêtement qui plaît beaucoup ; ceux-là passent devant (les vêtements rapportent le plus).
export const phonePace={hot:[20,40],fill:10*minute,idle:300,login:3*hour,check:6*hour,missing:hour,unread:hour,ai:hour,aiShort:10*minute,tries:3,cards:8,deep:16,queue:300,extra:80,active:hour,again:2,retry:6*hour,winner:3}
const shops=['shein','temu']

// Un vêtement ? La rubrique de l'annonce le dit. Sans elle (annonce déjà masquée), les mots du titre.
const clothes=/\b(?:robes?|jupes?|pulls?|pullover|sweats?|sweat-?shirts?|hoodies?|vestes?|blousons?|manteaux?|doudounes?|parkas?|trench|blazers?|pantalons?|jeans?|joggings?|leggings?|shorts?|bermudas?|bodys?|bodies|tops?|t-?shirts?|tee-?shirts?|chemises?|chemisiers?|blouses?|tuniques?|gilets?|cardigans?|combinaisons?|combishorts?|maillots?|bikinis?|pyjamas?|nuisettes?|lingerie|soutiens?-gorge|corsets?|bustiers?|debardeurs?|polos?|costumes?|kimonos?|collants?|survetements?|deguisements?)\b/
const notClothes=/\b(?:porte-? ?(?:manteaux?|vetements?)|cintres?|housses?|pateres?|poupees?|barbie|rangements?|armoires?|penderies?|figurines?|tableaux?|posters?|stickers?|tapis|coussins?|plaids?|table tops?|set tops?)\b/
const clothingSize=/^(?:\d{0,2}x{0,4}[sl]|m|\d+ (?:ans|mois))\b/i
export function isClothing({category,title,size}={}){
  const path=list(category).map(c=>plain(c))
  if(path.length)return path.some(c=>/vetements?/.test(c))
  const words=plain(title)
  return (clothes.test(words)||clothingSize.test(size||''))&&!notClothes.test(words)
}
export const mostlyClothes=items=>items.length>0&&items.filter(isClothing).length>=items.length/2
// Sa consigne du 02/01/2027 : « il faut trouver des comptes qui font seulement des habits, pas de mélanges ». Un compte de
// vêtements ne vend que des habits. Une annonce sur dix peut ne pas en être un : l'annonce n'a pas de rubrique ici, un
// habit se reconnaît à son titre ou à sa taille, et un titre sans mot d'habit (« ensemble deux pièces ») ne doit pas faire
// écarter un vrai compte. Sur les comptes suivis ce jour-là, les vrais comptes d'habits étaient tous sous 5 %.
export const mixedLimit=.1
// Sa remarque du 02/01/2027 sur un compte proposé (« vend aussi des sacs ») : 6 sacs pour 96 annonces, sous la tolérance.
// Un sac, une paire de chaussures ou un bijou se reconnaît sans doute possible à son titre : deux ou plus, le compte mélange.
export const strayLimit=2
const stray=i=>!clothes.test(plain(i?.title))&&(isBag(i)||['shoes','jewelry'].includes(rivalType(i,'articles')))
export const onlyClothes=items=>items.length>0&&items.filter(i=>!isClothing(i)).length<=items.length*mixedLimit&&items.filter(stray).length<strayLimit
export const shopOrder=sale=>isClothing(sale)?['shein']:['temu','shein']
// Le résultat vient de SHEIN ? Son appli le dit ; pour un ancien résultat, son adresse.
export const fromShein=e=>e?.shop?e.shop==='shein':dropLink(e?.url)?.name==='SHEIN'
// Un vêtement resté en file avec Temu dans son ordre (file d'avant la consigne) : Temu en sort, et ce que Temu avait trouvé aussi.
// SHEIN déjà fait sans produit sûr : il repart pour sa seconde passe.
const sheinOnly=kept=>{
  const {best,want,...row}=kept
  return {...row,...(best?.shop==='shein'&&{best}),...(want?.shop==='shein'&&{want}),order:['shein'],done:[],...(kept.done.includes('shein')&&{pass:2})}
}

const laneKey=clothes=>clothes?phoneKey+'-clothes':phoneKey
async function readState(db,key){
  const v=await read(db,key)
  return {queue:list(v?.queue),current:v?.current&&typeof v.current==='object'?v.current:null,filled_at:v?.filled_at||null,own_at:v?.own_at||null,seen_at:v?.seen_at||null,
    shops:v?.shops&&typeof v.shops==='object'?v.shops:{},ai_until:v?.ai_until||null,free_until:v?.free_until||null,today:v?.today&&typeof v.today==='object'?v.today:{},bad:v?.bad||0,off:v?.off===true}
}
export const phoneActive=(v,now)=>!!v?.seen_at&&v.off!==true&&ago(now,v.seen_at)<phonePace.active
const closed=(s,shop,now)=>Date.parse(s.shops[shop]?.until||'')>now

// Les ventes des sept derniers jours, les plus récentes d'abord. Celles que la recherche par mots n'a pas trouvées, ou pas à
// coup sûr, sont reprises. Le même article vendu deux fois n'est cherché qu'une fois : son résultat est recopié.
// Un article resté introuvable avant la seconde passe (« deep ») y a droit une fois. Classé pour de bon : trouvé, ou
// introuvable après la seconde passe ou après la recherche par mots.
const settled=e=>e.state==='found'||e.deep===true||e.web===true
// Trouvé, mais sans son lien : l'adresse gardée n'est qu'une page de recherche (les articles d'avant la version 1.26 compris).
export const noLink=e=>e?.state==='found'&&e.phone===true&&/search_result\.html|\/pdsearch\//.test(e.url||'')
const rank=e=>e.state==='found'?noLink(e)?2:3:settled(e)?1:0
// À reprendre après une panne : il reste un essai, et son délai est passé.
const due=(e,now)=>(noLink(e)||!!e.why)&&(e.again||0)<phonePace.again&&!(Date.parse(e.retry_at||'')>now)
// L'autre photo de l'annonce ; si elle n'en a qu'une, la même en grand (celle de la liste est petite et coupée).
const second=sale=>{const all=list(sale.photos).filter(p=>typeof p==='string'&&p&&p!==sale.image);return list(sale.photos).find((p,k)=>k>0&&all.includes(p))||all[0]||''}
// Combien de fois chaque article s'est vendu. Chaque vendeur écrit son titre : deux ventes vont ensemble quand elles partagent au
// moins trois mots, et les trois quarts du titre le plus court. Un vêtement : seulement le même titre, trop de robes se ressemblent.
function soldTimes(all){
  const titled=sale=>{const key=isClothing(sale)?copyKey(sale.title,true):keyOf(sale.title);return key.split(' ').length>=3?key:''}
  const count=new Map(),exact=new Map(),byWord=new Map(),words=new Map()
  for(const sale of all){
    const key=titled(sale)
    if(key)exact.set(key,(exact.get(key)||0)+1)
    if(isClothing(sale))continue
    const w=titleWords(sale.title);words.set(sale.id,w)
    for(const x of w){if(!byWord.has(x))byWord.set(x,[]);byWord.get(x).push(sale.id)}
  }
  for(const sale of all){
    const mine=words.get(sale.id)||[],shared=new Map()
    if(mine.length>=3)for(const x of mine)for(const id of byWord.get(x))shared.set(id,(shared.get(id)||0)+1)
    const alike=[...shared].filter(([id,n])=>n>=3&&n>=Math.min(mine.length,words.get(id).length)*.75).length
    count.set(sale.id,Math.max(1,alike,exact.get(titled(sale))||0))
  }
  return count
}
async function fill(db,s,now,sales,mine){
  const all=(await sales()).filter(i=>i?.id&&i.day&&i.title&&i.image&&mine(i)).sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0)
  await locked(async()=>{
    const days=[...new Set(all.map(i=>i.day))],logs=new Map(await Promise.all(days.map(async day=>[day,await readLog(db,day)])))
    const known=new Map(),changed=new Set(),old=new Map(s.queue.map(q=>[q.id,q])),queue=[],keys=new Set(),sold=soldTimes(all),likes=new Map(all.map(i=>[i.id,i.likes||0]))
    // Pour un même titre, le meilleur résultat connu : trouvé, sinon introuvable pour de bon, sinon introuvable à revoir. Un
    // résultat recopié ne sert de modèle que si le titre le permettait (same).
    const keyFor=sale=>copyKey(sale.title,isClothing(sale))
    // Vêtements : SHEIN seulement. Un vêtement trouvé sur Temu avant cette consigne n'est plus un résultat : il est recherché sur
    // SHEIN, en seconde passe (SHEIN l'a déjà cherché une fois sans être sûr).
    for(const sale of all){
      const items=logs.get(sale.day),e=items[sale.id]
      if(e?.state==='found'&&isClothing(sale)&&!fromShein(e)){items[sale.id]={state:'none',phone:true,key:keyOf(sale.title),at:e.at||iso(now),moved:'shein'};changed.add(sale.day)}
    }
    for(const copies of [false,true])for(const sale of all){
      const e=logs.get(sale.day)[sale.id],key=keyFor(sale)
      if(key&&e?.phone&&!!e.copy===copies&&(!copies||e.same)&&(!known.has(key)||!copies&&rank(e)>rank(known.get(key))))known.set(key,e)
    }
    for(const sale of all){
      const items=logs.get(sale.day),key=keyFor(sale),best=key?known.get(key):null
      let entry=items[sale.id]
      // Recopié du même article : il suit son modèle (un lien enfin copié, par exemple).
      if(entry?.same&&best&&best!==entry){if(best.at!==entry.at){items[sale.id]={...best,copy:true,same:true};changed.add(sale.day)}continue}
      // Recopié avant la version 1.26 d'un titre trop court ou d'une autre couleur : ce n'est peut-être pas ce produit. Il est
      // cherché pour lui-même, et montré comme « pas sûr » en attendant.
      if(entry?.phone&&entry.copy&&!entry.same){
        if(!best&&entry.sure){items[sale.id]={...entry,sure:false};changed.add(sale.day)}
        entry=null
      }
      const again=!!entry?.phone&&!settled(entry),retry=!!entry?.phone&&!again&&due(entry,now)
      if(entry&&!again&&!retry&&(entry.phone||entry.state==='found'&&entry.sure))continue
      if(best&&best!==entry&&rank(best)>(entry?rank(entry):0)){items[sale.id]={...best,copy:true,same:true};changed.add(sale.day);continue}
      if(key&&keys.has(key))continue
      if(key)keys.add(key)
      // Déjà cherché une fois sans succès (lui-même, ou le même article vendu une autre fois) : directement la seconde passe.
      const other=second(sale),n=sold.get(sale.id)||1,worn=isClothing(sale),liked=likes.get(sale.id)||0,hot=worn?liked>=phonePace.hot[1]?2:liked>=phonePace.hot[0]?1:0:0
      let kept=old.get(sale.id)
      if(kept&&worn&&kept.order.some(o=>o!=='shein')){
        // Il ne lui manquait que son lien Temu : il est recherché sur SHEIN comme un nouveau.
        if(kept.relink)kept=null
        // Ses deux passes SHEIN sont faites, il n'attendait plus que Temu : il est classé avec ce que SHEIN a donné.
        else if(kept.pass===2&&kept.done.includes('shein')){
          const best=kept.best?.shop==='shein'?kept.best:null
          items[sale.id]={...(best||{}),state:best?'found':'none',phone:true,key:keyOf(sale.title),at:iso(now),deep:true};changed.add(sale.day);continue
        }
        else kept=sheinOnly(kept)
      }
      if(kept){queue.push({...kept,n,...(hot&&{hot}),...(!kept.image2&&!kept.one&&other&&{image2:other})});continue}
      const row={id:sale.id,day:sale.day,title:text(sale.title,200),image:sale.image,...(other&&{image2:other}),n,...(hot&&{hot}),order:shopOrder(sale),done:[]}
      if(!retry)queue.push({...row,...((again||best)&&{pass:2})})
      // Il ne manque que le lien : le même produit est recherché dans la même appli, et reconnu à son titre.
      else if(noLink(entry))queue.push({...row,order:[entry.shop],again:(entry.again||0)+1,...(entry.deep&&{pass:2}),relink:true,
        want:{shop:entry.shop,title:entry.title,price:entry.price,sure:entry.sure===true,...(entry.from&&{from:true}),...(entry.ai&&{ai:entry.ai}),...(typeof entry.muse==='boolean'&&{muse:entry.muse})},...(typeof entry.muse==='boolean'&&{muse:entry.muse}),best:clean(entry)})
      else queue.push({...row,order:list(entry.missed).length?row.order.filter(o=>entry.missed.includes(o)):row.order,pass:2,again:(entry.again||0)+1})
    }
    // Un article déjà commencé passe devant les nouveaux ; le rattrapage vient après ; plus de sept jours : hors de la file.
    // Dans chaque groupe, l'article vendu le plus de fois passe devant, puis le vêtement qui plaît (hot), puis le plus aimé ; à
    // égalité, le plus récent (le tri garde l'ordre). Un produit sûr à qui il ne manque que son lien passe avant les nouveaux : une recherche, et il est prêt.
    const late=lateAt(now),begun=q=>q.done.length>0,winners=rows=>[...rows].sort((a,b)=>b.n-a.n||(b.hot||0)-(a.hot||0)||(likes.get(b.id)||0)-(likes.get(a.id)||0))
    const rest=queue.filter(q=>!begun(q)&&!ready(q))
    s.queue=[...s.queue.filter(q=>q.own),...[...queue.filter(begun),...winners(queue.filter(q=>!begun(q)&&ready(q))),...winners(rest.filter(q=>!late(q))),...winners(rest.filter(late))].slice(0,phonePace.queue)]
    for(const day of changed)await writeLog(db,day,logs.get(day))
  })
  s.filled_at=iso(now)
}
// Le résultat d'un article, sans ce qui ne concerne que son dernier essai.
const clean=({state,phone,key,at,copy,same,deep,why,missed,again,retry_at,nolink,step,...hit})=>hit
const ready=q=>q.relink===true&&q.want?.sure===true
// Rattrapage : une seconde passe, ou une vente d'avant-hier et plus (sauf un article qui se vend beaucoup, ou un vêtement qui plaît beaucoup).
const lateAt=now=>{const yesterday=parisDay(now-24*hour);return q=>!ready(q)&&(q.pass===2||q.relink===true||q.day<yesterday&&!(q.n>=phonePace.winner||q.hot===2))}
const nextShop=(s,item,now)=>item.order.find(shop=>!item.done.includes(shop)&&!closed(s,shop,now))

// Les articles de l'utilisateur vendus, relus toutes les deux minutes au plus (freshPace.every) ; entre deux lectures, ceux de la file y
// restent. Vente annulée ou commande passée entre-temps, l'article sort de la file.
// Un article déjà commencé garde où il en est. Lecture en panne : rien ne change dans la file, et les concurrents continuent.
async function ownFirst(db,s,now,worn,orders){
  if(ago(now,s.own_at)<freshPace.every)return
  try{
    const other=!worn&&phoneActive(await read(db,laneKey(true)),now),old=new Map(s.queue.filter(q=>q.own).map(q=>[q.id,q]))
    const mine=(await soldToSearch(db,now,{orders})).filter(q=>worn?q.own.worn:!q.own.worn||!other)
    // Un vêtement à lui resté en file avec Temu dans son ordre : il reprend sa recherche, sur SHEIN seulement.
    s.queue=[...mine.map(q=>{const kept=old.get(q.id);return kept&&!(q.own.worn&&kept.order.some(o=>o!=='shein'))?kept:q}),...s.queue.filter(q=>!q.own)];s.own_at=iso(now)
  }catch(error){console.warn('sold_fresh_failed',{code:error?.code||'unknown'})}
}

// Le robot demande quelle photo chercher, et dans quelle appli.
export async function phoneJob(db,{now,on,sales,clothes:worn=false,orders}){
  const key=laneKey(worn),s=await readState(db,key)
  s.seen_at=iso(now);s.off=false
  const rest=async wait=>{s.current=null;await save(db,key,s);return {wait}}
  if(!on)return rest(600)
  if(Date.parse(s.ai_until||'')>now)return rest(Math.min(600,seconds(Date.parse(s.ai_until)-now)))
  if(ago(now,s.filled_at)>=phonePace.fill){
    const shared=!worn&&phoneActive(await read(db,laneKey(true)),now)
    await fill(db,s,now,sales,sale=>worn?isClothing(sale):!shared||!isClothing(sale))
  }
  await ownFirst(db,s,now,worn,orders)
  // Le quota gratuit de l'IA est compté : un article commencé d'abord, puis les ventes d'aujourd'hui et d'hier jamais
  // cherchées, et seulement ensuite le rattrapage, tant que son compte du jour n'est pas atteint.
  const late=lateAt(now),spare=(s.today.day===parisDay(now)?s.today.extra||0:0)<phonePace.extra,open=q=>nextShop(s,q,now)&&(spare||!late(q))
  const item=s.queue.find(q=>q.own&&open(q))||s.queue.find(q=>open(q)&&(q.done.length>0||!late(q)))||s.queue.find(open)
  if(!item)return rest(phonePace.idle)
  if(late(item))tick(s,now,'extra')
  const shop=nextShop(s,item,now)
  // Seconde passe : l'autre photo de l'annonce quand elle en a une, et deux fois plus de produits lus.
  const deep=item.pass===2
  s.current={id:item.id,shop,...(deep&&{deep:true})};tick(s,now,'pages')
  await save(db,key,s)
  return {job:{id:item.id,shop,image:deep&&item.image2||item.image,...(deep&&{cards:phonePace.deep})}}
}

// Le lien de partage mène à la fiche : son numéro et la photo officielle du produit s'y lisent, sans rien ouvrir d'autre.
const shareLink={temu:/^https:\/\/share\.temu\.com\/[A-Za-z0-9_-]{4,40}$/,shein:/^https:\/\/onelink\.shein\.com\/[A-Za-z0-9_-]{1,12}\/[A-Za-z0-9_-]{4,40}(?:\?shc=[A-Za-z0-9_-]{1,60})?$/}
export async function readShare(shop,link,request){
  if(!shareLink[shop]?.test(link))return null
  try{
    const response=await request(link,{redirect:'manual',signal:AbortSignal.timeout(12000)})
    if(shop==='temu'){
      const to=new URL(response.headers.get('location')||''),id=to.searchParams.get('goods_id')||''
      return {url:link,goods:/^\d{6,20}$/.test(id)&&/(^|\.)temu\.com$/.test(to.hostname)?id:'',image:temuPhoto(to.searchParams.get('thumb_url'))}
    }
    const page=(await response.text()).slice(0,200000)
    return {url:link,goods:page.match(/goods_id%22%3A%22(\d{5,20})%22/)?.[1]||'',image:sheinPhoto(page.match(/property="og:image" content="([^"]{10,400})"/)?.[1]||page.match(/og:image" content="([^"]{10,400})"/)?.[1])}
  }catch{return {url:link,goods:'',image:''}}
}
const searchPage={temu:t=>'https://www.temu.com/fr/search_result.html?search_key='+encodeURIComponent(t),shein:t=>'https://fr.shein.com/pdsearch/'+encodeURIComponent(t)+'/'}

// Un article vendu par l'utilisateur. Une copie sûre règle la question, moins chère ou non ; sinon l'autre appli est essayée, une fois.
// Le lien ne change que si la copie est moins chère, son lien copié, et le produit confirmé par Muse ou déjà le même qu'avant.
// Chez Temu, il faut aussi le numéro du produit : sans lui, la commande passée ne serait pas reconnue, et l'article racheté.
async function settleOwn(db,s,item,hit,now){
  const sure=hit?.sure===true,refused=item.muse===false
  if(!sure&&!refused&&item.order.some(o=>!item.done.includes(o)))return
  const better=sure&&beats(item.own,hit),lost=Object.values(item.missed)[0]
  const proven=hit?.muse===true||hit?.ai==='muse'||hit?.known===true
  const [state,why]=refused?['kept','muse']:sure&&!better?['kept','']:better&&(noLink({...hit,state:'found',phone:true})||hit.shop==='temu'&&!hit.goods)?['failed','link']:better&&!proven?['kept','muse']:better?['found','']:lost?['failed',lost]:['none','']
  s.queue=s.queue.filter(q=>q.id!==item.id)
  await saveFresh(db,item.own,state,now,{hit,why})
}
// Le même produit que celui du lien d'avant ? Son numéro le dit, sans Muse.
async function sameGoods(old,shop,goods,request){
  const before=dropLink(old.url),at=before?.name==='SHEIN'?'shein':'temu'
  if(!goods||!before||at!==shop)return false
  return (goodsIn(before.url)||(await readShare(at,before.url,request))?.goods||'')===goods
}

// Cette appli a donné sa réponse. Un produit sûr règle l'article ; sinon l'autre appli est essayée, et le meilleur est gardé.
// why : elle n'a pas pu répondre (photo, appli ou comparaison en panne). Ce n'est pas un « pas trouvé ». step : où le lien a manqué.
async function settle(db,s,item,shop,hit,now,{why='',step=''}={}){
  item.done=[...new Set([...item.done,shop])];item.tries=0;item.links=0;s.current=null
  const missed={...item.missed};delete missed[shop];if(why)missed[shop]=why
  item.missed=missed
  const linked=h=>!noLink({...h,state:'found',phone:true})
  if(item.own)return settleOwn(db,s,item,hit,now)
  // Refusé par Muse : l'article est réglé, comme quand il était « sûr ». Aucune recherche de plus sur le téléphone.
  const refused=hit?.muse===false
  if(hit&&(!item.best||refused||hit.sure&&!item.best.sure||hit.sure===item.best.sure&&linked(hit)&&!linked(item.best)))item.best=hit
  if(!item.relink&&!refused){
    if(!item.best?.sure&&item.order.some(o=>!item.done.includes(o)))return
    // Rien de sûr dans les deux applis : l'article repart pour une seconde passe, une seule.
    if(!item.best?.sure&&item.pass!==2){item.pass=2;item.done=[];return}
  }
  const state=item.best?'found':'none',lost=Object.keys(missed),open=item.best&&!linked(item.best)
  const later={again:item.again||0,retry_at:iso(now+phonePace.retry)}
  await locked(async()=>{
    const items=await readLog(db,item.day)
    items[item.id]={...(item.best||{}),state,phone:true,key:keyOf(item.title),at:iso(now),...(item.pass===2&&{deep:true}),
      ...(open?{...later,...(step&&{step})}:state==='none'&&lost.length?{...later,why:missed[lost[0]],missed:lost}:{})}
    await writeLog(db,item.day,items)
  })
  s.queue=s.queue.filter(q=>q.id!==item.id)
  // Un lien repris plus tard : l'article était déjà compté comme trouvé.
  if(!item.relink)tick(s,now,state)
}
const picture=v=>typeof v==='string'&&v.length<900000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(v)?v:null
const amount=v=>Number.isFinite(v)&&v>0&&v<100000?Math.round(v*100)/100:null

// Qui compare les photos. L'IA gratuite d'abord ; au quota ou en panne, elle se repose (free_until) et Muse (Meta, payante)
// répond à sa place. Muse absente, au plafond ou en panne : l'erreur de l'IA gratuite remonte, et l'article attend comme avant.
async function judge(db,s,question,now,{pick,second}){
  let failure=null
  if(!(Date.parse(s.free_until||'')>now)){
    try{const verdict=await pick(question);s.free_until=null;return {verdict,by:'free'}}
    catch(error){failure=error;s.free_until=iso(now+(error?.status===429?phonePace.ai:phonePace.aiShort))}
  }
  const paid=await second(db,question,now).catch(error=>{failure=failure||error;return null})
  if(paid)return {verdict:paid,by:'muse'}
  if(failure)throw failure
  s.free_until=null
  return {verdict:await pick(question),by:'free'}
}

// Demandé le 01/01/2027 (« Oui, branche-la ») : l'IA gratuite se dit sûre même d'un autre article (7 sur 48). Muse (Meta, payante)
// revérifie ce produit seul, avec sa consigne souple : à l'essai, elle en a refusé 6 sur 7, et 2 bons sur 41. Deux comparaisons au
// plus, une seule fois par article, dans le plafond du mois de museSecond. Refusé, il reste montré mais n'est plus « sûr ».
//   item.muse   true : confirmé ; false : refusé ; null : Muse n'a pas pu répondre, tout reste comme sans elle, sans réessayer
async function confirm({near,chosen,item,ask}){
  const check=async card=>{
    const answer=await ask([{n:1,title:card.title,image:card.image}]).catch(()=>null)
    return answer?answer.match===1&&answer.sure===true:null
  }
  const {card,equal}=chosen,first=await check(card)
  item.muse=first
  if(first===null)return chosen
  // Confirmé : l'exemplaire au même prix, essayé si le lien ne se copie pas, est vérifié lui aussi ; refusé, il est laissé.
  if(first)return {card,equal:equal.length&&await check(equal[0])!==false?equal.slice(0,1):[]}
  // Refusé : si c'était un exemplaire moins cher, celui que l'IA gratuite trouvait le plus proche a sa chance.
  if(card!==near)item.muse=await check(near)
  return {card:near,equal:[]}
}

// Le robot rend les produits lus, puis le lien de celui que le site a choisi, ou dit ce qui l'a arrêté.
export async function phoneResult(db,body,now,{pick=pickTemuMatch,second=museSecond,request=fetch,clothes:worn=false,trial=shadow}={}){
  const key=laneKey(worn),s=await readState(db,key),cur=s.current,shop=body?.shop
  if(!cur||cur.id!==body?.id||cur.shop!==shop||!shops.includes(shop))return {saved:false}
  const item=s.queue.find(q=>q.id===cur.id),problem=text(body.problem,40),done=async more=>{await save(db,key,{...s,seen_at:iso(now)});return {saved:true,...more}}
  if(!item){s.current=null;return done()}
  const close=(reason,time)=>{s.shops={...s.shops,[shop]:{until:iso(now+time),reason}};s.current=null}
  if(problem==='login'||problem==='human_check'){
    // L'article garde sa place : il sera repris dans cette appli après la pause, et l'autre appli continue.
    close(problem,problem==='login'?phonePace.login:phonePace.check)
    return done({paused:true})
  }
  if(problem==='app_missing'){close(problem,phonePace.missing);return done({paused:true})}
  // Téléphone éteint pour de bon : la recherche par mots reprend tout de suite la main.
  if(problem==='phone_off'){s.current=null;s.off=true;return done()}
  const used=cur.deep&&item.image2||item.image
  if(problem==='no_photo'){
    // Cette photo ne s'ouvre plus : l'article est cherché avec l'autre photo de l'annonce, s'il en a une.
    const other=[item.image,item.image2].find(p=>p&&p!==used)
    if(other){item.image=other;delete item.image2;item.one=true;s.current=null;return done()}
    item.done=[...item.order];item.pass=2
    await settle(db,s,item,shop,null,now,{why:'photo'})
    return done()
  }
  if(problem){
    s.bad+=1;s.current=null
    if(cur.pick){
      // Lien non copié après le bon produit trouvé : un nouvel essai, puis il est gardé avec la page de recherche de son titre, et
      // son lien est repris plus tard. Le produit est retenu (want) : inutile de comparer les photos une deuxième fois.
      // Un autre exemplaire au même prix est essayé à sa place, s'il y en a un.
      item.links=(item.links||0)+1;item.want={...cur.pick,shop}
      const other=item.links<2&&!item.relink&&list(cur.equal).find(t=>t!==cur.pick.title)
      if(other)item.want={...item.want,title:other}
      if(item.links>=2||item.relink)await settle(db,s,item,shop,{...cur.pick,shop,url:searchPage[shop](cur.pick.title),image:''},now,{step:text(body.step,20)})
      else s.queue=[...s.queue.filter(q=>q.id!==item.id),item]
    }else{
      item.tries=(item.tries||0)+1
      if(item.tries>=phonePace.tries)await settle(db,s,item,shop,null,now,{why:'unread'})
      else s.queue=[...s.queue.filter(q=>q.id!==item.id),item]
    }
    if(s.bad>=5){s.bad=0;close('unreadable',phonePace.unread)}
    return done()
  }
  if(cur.pick){
    const share=await readShare(shop,String(body.link||''),request)
    if(!share)return {saved:false}
    s.bad=0
    const known=!!item.own&&cur.pick.muse!==true&&await sameGoods(item.own.old,shop,share.goods,request)
    await settle(db,s,item,shop,{...cur.pick,shop,...share,...(known&&{known})},now)
    return done()
  }
  s.bad=0
  // raw : le titre comme le robot l'a lu. Coupé à 200 lettres, il finit parfois par un espace : rendu sans lui, le robot ne
  // retrouvait plus ce produit dans sa liste, et l'article restait sans lien.
  const cards=list(body.cards).slice(0,cur.deep?phonePace.deep:phonePace.cards).map(c=>({title:text(c?.title,200),price:amount(c?.price),from:c?.from===true,image:picture(c?.image),raw:String(c?.title||'').slice(0,200)})).filter(c=>c.title&&c.image)
  if(!cards.length){await settle(db,s,item,shop,null,now);return done()}
  // Le produit à ouvrir. Deux boutiques écrivent parfois le même titre : le prix dit alors laquelle.
  const opened=card=>done({open:card.raw,...(card.price!==null&&cards.some(c=>c!==card&&c.title===card.title)&&{price:card.price})})
  // Un produit déjà reconnu, à qui il manquait son lien : le même titre dans la même appli, c'est lui.
  const same=item.want?.shop===shop&&(cards.find(c=>c.title===item.want.title&&c.price===item.want.price)||cards.find(c=>c.title===item.want.title))
  if(same){
    const {shop:at,...pick}=item.want
    s.current={...cur,pick:{...pick,...(same.price!==null&&{price:same.price,from:same.from})}}
    return opened(same)
  }
  let verdict=null,sold=null,by='free',why=''
  const candidates=cards.map((c,k)=>({n:k+1,title:c.title,image:c.image}))
  try{
    for(const photo of new Set([used,item.image,item.image2]))if(photo&&!sold)sold=await small(photo,request)
    if(!sold)why='photo'
    else ({verdict,by}=await judge(db,s,{sold,title:item.title,shop:shop==='shein'?'SHEIN':'Temu',candidates},now,{pick,second}))
    if(sold&&!verdict)why='ai'
    item.ai=0
  }catch(error){
    // L'IA ne répond pas : l'article garde sa place, la photo sera recherchée plus tard. Quota atteint : une heure d'attente.
    item.ai=(item.ai||0)+(error?.status===429?0:1)
    console.warn('phone_match_failed',{status:error?.status||0,tries:item.ai})
    if(item.ai<phonePace.tries){s.current=null;s.ai_until=iso(now+(error?.status===429?phonePace.ai:phonePace.aiShort));return done()}
    item.ai=0;why='ai'
  }
  s.ai_until=null
  // Essai : Claude Haiku et Muse répondent aussi quand l'IA gratuite a répondu. C'est noté à part et ne change rien ici, panne comprise.
  if(verdict&&by==='free'&&!item.own)await Promise.resolve().then(()=>trial(db,{id:item.id,shop,deep:cur.deep===true,sold,title:item.title,candidates,free:verdict},now)).catch(()=>{})
  const near=verdict&&cards[verdict.match-1]
  if(!near){await settle(db,s,item,shop,null,now,{why});return done()}
  // Les deux titres annoncent un nombre de pièces différent (lot de 5, lot de 2) : ressemblant, mais jamais « sûr ».
  const [asked,given]=[item.title,near.title].map(piecesOf);let sure=verdict.sure===true&&!(asked.length&&given.length&&!asked.some(n=>given.includes(n)))
  // Le bon produit est reconnu : le moins cher de ses exemplaires est gardé. Un produit pas sûr reste celui qui ressemble le plus.
  let chosen=cheapest(cards,sure?verdict:{match:verdict.match})
  // Un article vendu par l'utilisateur : rien de sûr ou rien de moins cher, inutile de payer Muse ou d'ouvrir le produit.
  const pays=c=>beats(item.own,c)
  if(item.own){
    if(sure&&!pays(chosen.card)&&pays(near))chosen={card:near,equal:[]}
    if(!sure||!pays(chosen.card)){await settle(db,s,item,shop,{title:chosen.card.title,price:chosen.card.price,shop,sure},now);return done()}
  }
  if(sure&&by==='free'&&item.muse===undefined&&!item.relink)chosen=await confirm({near,chosen,item,ask:candidates=>second(db,{sold,title:item.title,shop:shop==='shein'?'SHEIN':'Temu',candidates},now)})
  if(item.muse===false)sure=false
  if(item.own&&(!sure||!pays(chosen.card))){await settle(db,s,item,shop,{title:chosen.card.title,price:chosen.card.price,shop,sure},now);return done()}
  const {card,equal}=chosen
  s.current={...cur,pick:{title:card.title,price:card.price,...(card.from&&{from:true}),sure,...(by==='muse'&&{ai:'muse'}),...(typeof item.muse==='boolean'&&{muse:item.muse})},...(equal.length&&{equal:equal.map(c=>c.title)})}
  return opened(card)
}

// Pour l'onglet « Concurrents » : les deux téléphones ensemble.
export async function phoneView(db,now){
  const lanes=await Promise.all([false,true].map(async worn=>{const v=await read(db,laneKey(worn));return v&&{active:phoneActive(v,now),s:await readState(db,laneKey(worn))}}))
  const known=lanes.filter(Boolean),day=known.map(l=>l.s.today.day||'').sort().at(-1),today=day?{day}:{}
  if(!known.length)return null
  for(const {s} of known)if(s.today.day===day)for(const [k,n] of Object.entries(s.today))if(k!=='day')today[k]=(today[k]||0)+n
  const running=known.some(l=>l.active)?known.filter(l=>l.active):known,theirs=l=>l?.s.queue.filter(q=>!q.own)||[],ids=[...new Set(known.flatMap(l=>theirs(l).map(q=>q.id)))]
  const paused=shops.flatMap(shop=>running.filter(l=>closed(l.s,shop,now)).slice(0,1).map(l=>({shop,...l.s.shops[shop]})))
  // Ce qu'il reste à chercher de chaque côté : le robot des articles, puis celui des vêtements.
  return {active:known.some(l=>l.active),paused,ids,queue:ids.length,queues:{articles:theirs(lanes[0]).length,clothes:theirs(lanes[1]).length},today,ai_late:running.some(l=>Date.parse(l.s.ai_until||'')>now),paid:await museView(db,now)}
}
export async function resumePhone(db){
  for(const key of [laneKey(false),laneKey(true)])if(await read(db,key))await save(db,key,{...await readState(db,key),shops:{},ai_until:null,free_until:null,bad:0,filled_at:null})
}

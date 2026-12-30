// Recherche par photo des articles vendus par les concurrents, dans les applis SHEIN et Temu du téléphone Android du robot.
// Un vêtement : SHEIN d'abord, Temu s'il n'y est pas. Tout le reste : Temu d'abord, puis SHEIN. Aucune limite de nombre.
// Le robot rend les premiers produits (photo, titre, prix) ; une IA (Gemini, quota gratuit) dit lequel est le même ; le robot
// copie alors son lien, et la photo officielle vient de ce lien. Rien trouvé dans les deux applis : l'ancienne recherche par
// mots (rival-temu.js) essaie à son tour.
//   rival-phone              file d'attente, article en cours, pauses de chaque appli
//   rival-phone-clothes      la même chose pour le téléphone du robot des vêtements. Tant qu'il cherche, il prend tous les
//                            vêtements et l'autre téléphone garde le reste ; s'il s'arrête une heure, l'autre reprend tout
//   rival-temu-log:<jour>    les résultats, les mêmes que ceux de la recherche par mots
import {plain} from './drop-score.js'
import {pickTemuMatch} from './listing-gemini-free.js'
import {sheinPhoto,temuPhoto} from '../src/lib/realArticles.js'
import {ago,iso,keyOf,list,locked,phoneKey,read,readLog,save,seconds,small,text,tick,writeLog} from './rival-log.js'

const minute=60000,hour=60*minute
export const phonePace={fill:10*minute,idle:300,login:3*hour,check:6*hour,missing:hour,unread:hour,ai:hour,aiShort:10*minute,tries:3,cards:8,active:hour}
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
export const shopOrder=sale=>isClothing(sale)?['shein','temu']:['temu','shein']

const laneKey=clothes=>clothes?phoneKey+'-clothes':phoneKey
async function readState(db,key){
  const v=await read(db,key)
  return {queue:list(v?.queue),current:v?.current&&typeof v.current==='object'?v.current:null,filled_at:v?.filled_at||null,seen_at:v?.seen_at||null,
    shops:v?.shops&&typeof v.shops==='object'?v.shops:{},ai_until:v?.ai_until||null,today:v?.today&&typeof v.today==='object'?v.today:{},bad:v?.bad||0,off:v?.off===true}
}
export const phoneActive=(v,now)=>!!v?.seen_at&&v.off!==true&&ago(now,v.seen_at)<phonePace.active
const closed=(s,shop,now)=>Date.parse(s.shops[shop]?.until||'')>now

// Les ventes d'hier et d'aujourd'hui, les plus récentes d'abord. Celles que la recherche par mots n'a pas trouvées, ou pas à
// coup sûr, sont reprises. Le même article vendu deux fois n'est cherché qu'une fois : son résultat est recopié.
async function fill(db,s,now,sales,mine){
  const all=(await sales()).filter(i=>i?.id&&i.day&&i.title&&i.image&&mine(i)).sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0)
  await locked(async()=>{
    const days=[...new Set(all.map(i=>i.day))],logs=new Map(await Promise.all(days.map(async day=>[day,await readLog(db,day)])))
    const known=new Map(),changed=new Set(),old=new Map(s.queue.map(q=>[q.id,q])),queue=[],keys=new Set()
    for(const items of logs.values())for(const e of Object.values(items))if(e?.key&&e.phone&&!known.has(e.key))known.set(e.key,e)
    for(const sale of all){
      const items=logs.get(sale.day),entry=items[sale.id],key=keyOf(sale.title)
      if(entry&&(entry.phone||entry.state==='found'&&entry.sure))continue
      if(key&&known.has(key)){items[sale.id]={...known.get(key),copy:true};changed.add(sale.day);continue}
      if(key&&keys.has(key))continue
      keys.add(key)
      queue.push(old.get(sale.id)||{id:sale.id,day:sale.day,title:text(sale.title,200),image:sale.image,order:shopOrder(sale),done:[]})
    }
    // Un article déjà commencé passe devant les nouveaux ; ceux d'avant-hier sortent de la file.
    s.queue=[...queue.filter(q=>q.done.length),...queue.filter(q=>!q.done.length)]
    for(const day of changed)await writeLog(db,day,logs.get(day))
  })
  s.filled_at=iso(now)
}
const nextShop=(s,item,now)=>item.order.find(shop=>!item.done.includes(shop)&&!closed(s,shop,now))

// Le robot demande quelle photo chercher, et dans quelle appli.
export async function phoneJob(db,{now,on,sales,clothes:worn=false}){
  const key=laneKey(worn),s=await readState(db,key)
  s.seen_at=iso(now);s.off=false
  const rest=async wait=>{s.current=null;await save(db,key,s);return {wait}}
  if(!on)return rest(600)
  if(Date.parse(s.ai_until||'')>now)return rest(Math.min(600,seconds(Date.parse(s.ai_until)-now)))
  if(ago(now,s.filled_at)>=phonePace.fill){
    const shared=!worn&&phoneActive(await read(db,laneKey(true)),now)
    await fill(db,s,now,sales,sale=>worn?isClothing(sale):!shared||!isClothing(sale))
  }
  const item=s.queue.find(q=>nextShop(s,q,now))
  if(!item)return rest(phonePace.idle)
  const shop=nextShop(s,item,now)
  s.current={id:item.id,shop};tick(s,now,'pages')
  await save(db,key,s)
  return {job:{id:item.id,shop,image:item.image}}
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

// Cette appli a donné sa réponse. Un produit sûr règle l'article ; sinon l'autre appli est essayée, et le meilleur est gardé.
async function settle(db,s,item,shop,hit,now){
  item.done=[...new Set([...item.done,shop])];item.tries=0;s.current=null
  if(hit&&(!item.best||hit.sure&&!item.best.sure))item.best=hit
  if(!item.best?.sure&&item.order.some(o=>!item.done.includes(o)))return
  const state=item.best?'found':'none'
  await locked(async()=>{
    const items=await readLog(db,item.day)
    items[item.id]={...(item.best||{}),state,phone:true,key:keyOf(item.title),at:iso(now)}
    await writeLog(db,item.day,items)
  })
  s.queue=s.queue.filter(q=>q.id!==item.id)
  tick(s,now,state)
}
const picture=v=>typeof v==='string'&&v.length<900000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(v)?v:null
const amount=v=>Number.isFinite(v)&&v>0&&v<100000?Math.round(v*100)/100:null

// Le robot rend les produits lus, puis le lien de celui que le site a choisi, ou dit ce qui l'a arrêté.
export async function phoneResult(db,body,now,{pick=pickTemuMatch,request=fetch,clothes:worn=false}={}){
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
  if(problem==='no_photo'){item.done=[...item.order];await settle(db,s,item,shop,null,now);return done()}
  if(problem){
    // Lien non copié après le bon produit trouvé : il est gardé, avec la page de recherche de son titre à la place du lien.
    item.tries=(item.tries||0)+1;s.bad+=1;s.current=null
    if(item.tries>=(cur.pick?2:phonePace.tries))await settle(db,s,item,shop,cur.pick?{...cur.pick,shop,url:searchPage[shop](cur.pick.title),image:''}:null,now)
    else s.queue=[...s.queue.filter(q=>q.id!==item.id),item]
    if(s.bad>=5){s.bad=0;close('unreadable',phonePace.unread)}
    return done()
  }
  if(cur.pick){
    const share=await readShare(shop,String(body.link||''),request)
    if(!share)return {saved:false}
    s.bad=0
    await settle(db,s,item,shop,{...cur.pick,shop,...share},now)
    return done()
  }
  s.bad=0
  const cards=list(body.cards).slice(0,phonePace.cards).map(c=>({title:text(c?.title,200),price:amount(c?.price),from:c?.from===true,image:picture(c?.image)})).filter(c=>c.title&&c.image)
  if(!cards.length){await settle(db,s,item,shop,null,now);return done()}
  let verdict=null
  try{
    const sold=await small(item.image,request)
    if(sold)verdict=await pick({sold,title:item.title,shop:shop==='shein'?'SHEIN':'Temu',candidates:cards.map((c,k)=>({n:k+1,title:c.title,image:c.image}))})
    item.ai=0
  }catch(error){
    // L'IA ne répond pas : l'article garde sa place, la photo sera recherchée plus tard. Quota atteint : une heure d'attente.
    item.ai=(item.ai||0)+(error?.status===429?0:1)
    console.warn('phone_match_failed',{status:error?.status||0,tries:item.ai})
    if(item.ai<phonePace.tries){s.current=null;s.ai_until=iso(now+(error?.status===429?phonePace.ai:phonePace.aiShort));return done()}
    item.ai=0
  }
  s.ai_until=null
  const card=verdict&&cards[verdict.match-1]
  if(!card){await settle(db,s,item,shop,null,now);return done()}
  s.current={...cur,pick:{title:card.title,price:card.price,...(card.from&&{from:true}),sure:verdict.sure===true}}
  return done({open:card.title})
}

// Pour l'onglet « Concurrents » : les deux téléphones ensemble.
export async function phoneView(db,now){
  const lanes=await Promise.all([false,true].map(async worn=>{const v=await read(db,laneKey(worn));return v&&{active:phoneActive(v,now),s:await readState(db,laneKey(worn))}}))
  const known=lanes.filter(Boolean),day=known.map(l=>l.s.today.day||'').sort().at(-1),today=day?{day}:{}
  if(!known.length)return null
  for(const {s} of known)if(s.today.day===day)for(const [k,n] of Object.entries(s.today))if(k!=='day')today[k]=(today[k]||0)+n
  const running=known.some(l=>l.active)?known.filter(l=>l.active):known,ids=[...new Set(known.flatMap(l=>l.s.queue.map(q=>q.id)))]
  const paused=shops.flatMap(shop=>running.filter(l=>closed(l.s,shop,now)).slice(0,1).map(l=>({shop,...l.s.shops[shop]})))
  // Ce qu'il reste à chercher de chaque côté : le robot des articles, puis celui des vêtements.
  return {active:known.some(l=>l.active),paused,ids,queue:ids.length,queues:{articles:lanes[0]?.s.queue.length||0,clothes:lanes[1]?.s.queue.length||0},today,ai_late:running.some(l=>Date.parse(l.s.ai_until||'')>now)}
}
export async function resumePhone(db){
  for(const key of [laneKey(false),laneKey(true)])if(await read(db,key))await save(db,key,{...await readState(db,key),shops:{},ai_until:null,bad:0,filled_at:null})
}

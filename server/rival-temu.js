// Recherche Temu des articles vendus par les concurrents. Pour chaque vente vue, le robot ouvre une page de recherche Temu
// France avec quelques mots du titre et rend les premiers résultats. Une IA (Gemini, quota gratuit) compare la photo vendue
// aux photos Temu et dit laquelle montre le même produit ; sinon elle propose d'autres mots, pour un second et dernier essai.
// Le robot ne se connecte pas et ne fait aucune vérification : si Temu en demande une, la recherche se met en pause.
//   rival-temu               réglage, file d'attente, article en cours, pause, compteurs du jour
//   rival-temu-log:<jour>    le résultat de chaque vente de ce jour-là (jour de la vente, heure de Paris)
import {parisDay} from './allocation-performance.js'
import {plain} from './drop-score.js'
import {pickTemuMatch} from './listing-gemini-free.js'
import {ago,cheapest,iso,keyOf,list,locked,logKey,phoneKey,read,readLog,save,seconds,small,text,tick,writeLog} from './rival-log.js'
import {noLink,phoneActive,phoneView,resumePhone} from './rival-phone.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const stateKey='rival-temu'
const minute=60000,hour=60*minute
// gap : écart minimal entre deux pages Temu, vu du site (le robot attend 35 secondes de son côté).
// login, check, checkAgain, unread : durée des pauses. ai : attente quand l'IA ne répond pas. shown : photos comparées.
// words : la recherche par mots, coupée le 29/12/2026 à la demande de l'utilisateur. Seul le téléphone cherche, par photo ; sans
// recherche à faire, le robot ferme de lui-même sa fenêtre Temu.
export const temuPace={words:false,gap:25000,fill:30*minute,login:3*hour,check:6*hour,checkAgain:24*hour,unread:6*hour,ai:hour,aiShort:10*minute,tries:3,results:12,shown:8,waiting:40*minute}

// Les mots de la recherche : les quatre premiers mots utiles du titre, puis les trois premiers. Courts et simples : c'est ce
// que la recherche de Temu comprend le mieux.
const skip=new Set('de du des la le les a en et ou avec pour sur par dans sans au aux un une d l style effet lot set ensemble piece pieces pcs cm mm design tendance deco neuf neuve taille tres bon etat the'.split(' '))
export function temuWords(title){
  const words=String(title||'').toLowerCase().split(/[^\p{L}]+/u).filter(w=>w.length>=3&&!skip.has(plain(w)))
  const unique=[...new Set(words)]
  return unique.length<2?[]:[...new Set([unique.slice(0,4).join(' '),unique.slice(0,3).join(' ')])]
}

async function readState(db){
  const v=await read(db,stateKey)
  return {on:v?.on!==false,queue:list(v?.queue),current:v?.current&&typeof v.current==='object'?v.current:null,filled_at:v?.filled_at||null,last_at:v?.last_at||null,
    paused_until:v?.paused_until||null,reason:v?.reason||null,waiting:v?.waiting||null,ai_until:v?.ai_until||null,today:v?.today&&typeof v.today==='object'?v.today:{},bad:v?.bad||0,checks:v?.checks||0}
}

// Ce que le robot envoie est relu champ par champ : rien d'autre n'est gardé.
const badges=/^(?:(?:top sélection|sélection|entrepôt local|meilleure vente|pub|offre éclair|nouveau)\s+)+/i
function result(v){
  if(!v||typeof v!=='object'||typeof v.id!=='string'||!/^\d{6,20}$/.test(v.id))return null
  let image='',path=''
  try{const u=new URL(v.image);if(u.protocol==='https:'&&u.hostname==='img.kwcdn.com'&&!u.port&&!u.username&&/^\/product\/[A-Za-z0-9/_.-]{5,200}\.(?:jpe?g|png|webp)$/i.test(u.pathname))image=u.origin+u.pathname}catch{}
  if(typeof v.path==='string'&&/^\/fr\/[A-Za-z0-9%._~-]{0,480}-g-\d{6,20}\.html$/.test(v.path)&&v.path.endsWith('-g-'+v.id+'.html'))path=v.path
  return {id:v.id,title:text(v.title,200).replace(badges,''),price:Number.isFinite(v.price)&&v.price>0&&v.price<100000?Math.round(v.price*100)/100:null,image,path}
}
const thumb=url=>url&&url+'?imageMogr2/thumbnail/300x/format/webp/quality/70'

// L'article est réglé : son résultat va dans le journal du jour de la vente, il sort de la file.
async function finish(db,s,sale,entry,now){
  const old=await locked(async()=>{
    const items=await readLog(db,sale.day),before=items[sale.id]
    // La recherche par photo a parlé entre-temps : son produit trouvé n'est jamais remplacé.
    items[sale.id]=before?.phone&&before.state==='found'?{...before,web:true}:{...entry,...(before?.phone&&{phone:true}),web:true,key:keyOf(sale.title),at:iso(now)}
    await writeLog(db,sale.day,items)
    return before
  })
  s.queue=s.queue.filter(q=>q.id!==sale.id)
  s.current=null
  // Déjà compté par la recherche par photo : seul un produit retrouvé ici change le compte du jour.
  if(old?.phone){if(old.state==='none'&&entry.state==='found'){tick(s,now,'found');tick(s,now,'saved')}}
  else if(entry.state==='found'||entry.state==='none')tick(s,now,entry.state)
}
const found=(item,more)=>({state:'found',id:item.id,title:item.title,price:item.price,image:item.image,path:item.path,...more})

// Les résultats d'une recherche sont là : l'IA dit lequel est le même produit. Sans réponse de l'IA, les résultats sont
// gardés et elle est redemandée plus tard, sans rouvrir de page Temu.
async function judge(db,s,now,{pick,request}){
  const cur=s.current,sale=s.queue.find(q=>q.id===cur.id)
  if(!sale){s.current=null;return}
  const items=list(cur.items),words=temuWords(sale.title)
  let verdict={match:0,sure:false,words:''}
  if(items.length){
    try{
      const shown=items.slice(0,temuPace.shown),[sold,...photos]=await Promise.all([small(sale.image,request),...shown.map(i=>small(thumb(i.image),request))])
      const candidates=shown.map((i,k)=>({n:k+1,title:i.title,image:photos[k]})).filter(c=>c.image)
      // Photo vendue introuvable, aucune photo Temu, ou IA non branchée : rien à comparer.
      verdict=sold&&candidates.length?await pick({sold,title:sale.title,candidates}):null
      if(verdict&&verdict.match!==0&&!candidates.some(c=>c.n===verdict.match))verdict={match:0,sure:false,words:''}
    }catch(error){
      cur.ai=(cur.ai||0)+1
      console.warn('temu_match_failed',{status:error?.status||0,tries:cur.ai})
      if(cur.ai<temuPace.tries){s.ai_until=iso(now+(error?.status===429?temuPace.ai:temuPace.aiShort));return}
      verdict=null
    }
    s.ai_until=null
    // Pas de comparaison possible : le premier résultat est gardé, marqué « à vérifier ».
    if(!verdict)return finish(db,s,sale,items[0].price?found(items[0],{state:'maybe',text:cur.text||''}):{state:'none'},now)
    if(verdict.match)return finish(db,s,sale,found(cheapest(items,verdict.sure===true?verdict:{match:verdict.match}).card,{sure:verdict.sure===true,text:cur.text||''}),now)
  }
  // Rien de pareil : un second essai avec les mots proposés par l'IA, sinon avec moins de mots. Puis on arrête.
  const tried=list(cur.tried),better=temuWords(verdict.words)[0]||text(String(verdict.words||'').replace(/[^\p{L}\p{N} ]+/gu,' '),60).toLowerCase()
  const next=[better,...words].find(w=>w&&w.length>=5&&w.length<=60&&!tried.includes(w))
  if(next&&tried.length<2){s.current={id:cur.id,words:next,tried};return}
  return finish(db,s,sale,{state:'none'},now)
}

// La file : les ventes d'hier et d'aujourd'hui sans résultat, les plus récentes d'abord. Le même article vendu deux fois
// (mêmes mots dans le titre) n'est cherché qu'une fois : son résultat est recopié.
// after : la recherche par photo tourne. Celle-ci ne reprend alors que les articles qu'elle n'a trouvés dans aucune appli.
async function fill(db,s,now,sales,after){
  const all=(await sales()).filter(i=>i?.id&&i.day&&i.title&&i.image).sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0)
  await locked(async()=>{
  const days=[...new Set(all.map(i=>i.day))],logs=new Map(await Promise.all(days.map(async day=>[day,await readLog(db,day)])))
  const known=new Map(),changed=new Set()
  for(const items of logs.values())for(const e of Object.values(items))if(e?.key&&!known.has(e.key))known.set(e.key,e)
  const waiting=new Set(s.queue.map(q=>keyOf(q.title)))
  for(const sale of all){
    const items=logs.get(sale.day),key=keyOf(sale.title),entry=items[sale.id]
    if(after){
      if(entry?.phone&&entry.state==='none'&&!entry.web&&!entry.copy&&!s.queue.some(q=>q.id===sale.id))s.queue.push({id:sale.id,day:sale.day,title:text(sale.title,200),price:sale.price||null,image:sale.image,after:true})
      continue
    }
    if(entry||s.queue.some(q=>q.id===sale.id))continue
    if(key&&known.has(key)){items[sale.id]={...known.get(key),copy:true};changed.add(sale.day);continue}
    if(key&&waiting.has(key))continue
    waiting.add(key)
    s.queue.push({id:sale.id,day:sale.day,title:text(sale.title,200),price:sale.price||null,image:sale.image})
  }
  for(const day of changed)await writeLog(db,day,logs.get(day))
  })
  s.filled_at=iso(now)
}

// Le robot demande quoi chercher. sales : les ventes récentes des comptes suivis (lues seulement quand la file est vide).
export async function temuJob(db,{now,sales,pick=pickTemuMatch,request=fetch}){
  if(!temuPace.words)return {wait:600}
  const s=await readState(db)
  if(!s.on)return {wait:600}
  const until=Date.parse(s.paused_until||'')
  if(until>now)return {wait:Math.min(600,seconds(until-now)),paused:true}
  if(list(s.current?.items).length){
    if(Date.parse(s.ai_until||'')>now)return {wait:Math.min(600,seconds(Date.parse(s.ai_until)-now))}
    await judge(db,s,now,{pick,request})
    if(list(s.current?.items).length){await save(db,stateKey,s);return {wait:Math.min(600,seconds(Date.parse(s.ai_until)-now))}}
  }
  if(!s.current){
    const after=phoneActive(await read(db,phoneKey),now)
    if(after)s.queue=s.queue.filter(q=>q.after)
    if(!s.queue.length&&ago(now,s.filled_at)>=temuPace.fill)await fill(db,s,now,sales,after)
    if(s.queue.length)s.current={id:s.queue[0].id}
  }
  const sale=s.current&&s.queue.find(q=>q.id===s.current.id)
  if(!sale){s.current=null;await save(db,stateKey,s);return {wait:600}}
  const words=s.current.words||temuWords(sale.title)[0]
  if(!words){await finish(db,s,sale,{state:'none'},now);await save(db,stateKey,s);return {wait:60}}
  if(ago(now,s.last_at)<temuPace.gap){await save(db,stateKey,s);return {wait:60}}
  tick(s,now,'pages')
  s.current={...s.current,text:words,tried:[...new Set([...list(s.current.tried),words])],items:null}
  await save(db,stateKey,{...s,last_at:iso(now),paused_until:null,reason:null})
  return {job:{id:sale.id,text:words}}
}

// Le robot rend une page de résultats, ou dit ce qui l'a arrêté.
export async function temuResult(db,body,now,{pick=pickTemuMatch,request=fetch}={}){
  const s=await readState(db),id=typeof body?.id==='string'?body.id:'',cur=s.current
  if(!cur||cur.id!==id)return {saved:false}
  // Temu demande une connexion ou une vérification : le robot attend devant la page, l'utilisateur peut la faire lui-même.
  if(body.waiting==='login'||body.waiting==='check'){await save(db,stateKey,{...s,waiting:{kind:body.waiting,at:iso(now)}});return {saved:true}}
  const problem=text(body.problem,40),sale=s.queue.find(q=>q.id===id)
  s.waiting=null
  if(problem==='login'||problem==='human_check'){
    const checks=problem==='human_check'?s.checks+1:s.checks
    // L'article reste en tête de file : il sera repris après la pause.
    await save(db,stateKey,{...s,current:null,checks,paused_until:iso(now+(problem==='login'?temuPace.login:checks>1?temuPace.checkAgain:temuPace.check)),reason:problem})
    return {saved:true,paused:true}
  }
  if(!sale){await save(db,stateKey,{...s,current:null});return {saved:false}}
  if(problem){
    // Page illisible : l'article repasse en fin de file, trois essais au plus. Trois pages illisibles de suite : Temu a
    // peut-être changé sa page, la recherche s'arrête six heures au lieu d'insister.
    sale.tries=(sale.tries||0)+1;s.bad+=1
    if(sale.tries>=temuPace.tries)await finish(db,s,sale,{state:'none',unread:true},now)
    else{s.queue=[...s.queue.filter(q=>q.id!==id),sale];s.current=null}
    if(s.bad>=3)Object.assign(s,{bad:0,paused_until:iso(now+temuPace.unread),reason:'unreadable'})
    await save(db,stateKey,s)
    return {saved:true,paused:!!s.paused_until&&s.reason==='unreadable'}
  }
  s.bad=0;s.checks=0
  // Un même produit listé deux fois : le premier est gardé.
  cur.items=list(body.items).slice(0,temuPace.results).map(result).filter((i,k,all)=>i&&all.findIndex(o=>o?.id===i.id)===k)
  cur.ai=0
  if(!cur.items.length)cur.items=null
  await judge(db,s,now,{pick,request})
  await save(db,stateKey,s)
  return {saved:true}
}

// Pour l'onglet « Concurrents » : où en est la recherche, et le résultat de chaque vente des jours affichés.
// wide : les jours où compter combien de fois chaque produit trouvé s'est vendu (trente jours pour la page « Concurrents »). Un
// vêtement vendu une seule fois peut être un coup de chance ; le même produit SHEIN vendu trois fois, non.
export async function temuView(db,days,now,wide=days){
  const all=[...new Set([...days,...wide])],shown=new Set(days.map(logKey))
  const [state,phone,rows]=await Promise.all([readState(db),phoneView(db,now),all.length?db.from('scalency_settings').select('id,value').in('id',all.map(logKey)).then(check):[]])
  const logs=rows.filter(r=>shown.has(r.id)),product=e=>e?.state==='found'&&e.goods?(e.shop||'temu')+':'+e.goods:'',times=new Map()
  for(const row of rows)for(const e of Object.values(row.value?.items||{})){const p=product(e);if(p)times.set(p,(times.get(p)||0)+1)}
  // Recherche par mots coupée : ce qu'elle avait en attente ou en pause ne compte plus. Les articles attendent le téléphone.
  const words=temuPace.words,s=words?state:{...state,queue:[],paused_until:null,reason:null,waiting:null,ai_until:null},photo=!words||phone?.active
  const results=new Map()
  for(const row of logs)for(const [id,e] of Object.entries(row.value?.items||{})){
    if(e?.state==='found'||e?.state==='maybe')results.set(id,{state:e.state,sure:e.sure===true,title:e.title||'',price:e.price??null,image:e.image||'',...(e.shop&&{shop:e.shop}),...(e.from&&{from:true}),...(noLink(e)&&{nolink:true}),...(product(e)&&{goods:String(e.goods),times:times.get(product(e))}),
      url:e.url?e.url:e.path?'https://www.temu.com'+e.path:'https://www.temu.com/fr/search_result.html?search_key='+encodeURIComponent(e.text||e.title||'')})
    else if(e?.state==='none')results.set(id,{state:'none',...(e.why&&{why:e.why})})
  }
  // Pas trouvé en photo, mais la recherche par mots doit encore passer : l'article attend toujours.
  for(const id of [...s.queue.map(q=>q.id),...(photo&&phone?phone.ids:[])])if(!results.has(id)||results.get(id).state==='none')results.set(id,{state:'waiting'})
  const paused=Date.parse(s.paused_until||'')>now,today=s.today.day===parisDay(now)?s.today:{},photos=phone?.today.day===parisDay(now)?phone.today:{}
  return {results,status:{on:s.on,paused_until:paused?s.paused_until:null,reason:paused?s.reason:null,waiting:s.waiting&&ago(now,s.waiting.at)<temuPace.waiting?s.waiting.kind:null,
    queue:s.queue.length+(photo&&phone?phone.queue:0),pages:today.pages||0,found:(today.found||0)+(photos.found||0),none:(today.none||0)+Math.max(0,(photos.none||0)-(today.saved||0)),
    ai_late:Date.parse(s.ai_until||'')>now||!!phone?.ai_late,...(photo&&{phone:{paused:phone?.paused||[],...(!phone?.active&&{off:true})}}),...(photo&&phone?.queues&&{queues:phone.queues}),...(photo&&phone?.paid?.n>0&&{paid:phone.paid})}}
}

export async function setTemu(db,{on,resume}){
  const s=await readState(db)
  await save(db,stateKey,{...s,...(typeof on==='boolean'&&{on}),...(resume===true&&{paused_until:null,reason:null,ai_until:null,checks:0,bad:0})})
  if(resume===true)await resumePhone(db)
}
export const temuOn=async db=>(await readState(db)).on

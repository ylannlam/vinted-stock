// Recherche automatique des comptes drop. Le robot cherche sur Vinted les articles qui marchent chez les comptes suivis, ouvre
// quelques annonces trouvées pour savoir qui les vend, puis lit le dressing et les évaluations de chaque vendeur inconnu. Le
// site note ce vendeur (drop-score.js) et suit de lui-même les comptes drop qui vendent ou qui plaisent. Une page à la fois,
// sans limite que la vitesse du robot (le compteur d'une heure n'est qu'un garde-fou), et jamais à la place de la lecture des comptes déjà suivis.
//   rival-scout          réglage, files d'attente, compteurs du jour, derniers vendeurs examinés
//   rival-scout-ideas    les recherches à faire, et les mots des articles des comptes suivis
//   rival-scout-seen     annonces et vendeurs déjà vus
// Le robot des vêtements a sa propre recherche, dans les mêmes fiches suivies de « -clothes ». Un vendeur drop trouvé par l'un
// mais qui vend surtout ce que cherche l'autre lui est passé : il le relit et le juge à son tour.
import {isClothing,mostlyClothes} from './rival-phone.js'
import {dropScore,readyMade,titleKey,plain,stopWords} from './drop-score.js'
import {parisDay} from './allocation-performance.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const read=async(db,id)=>check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value||null
const save=async(db,id,value)=>{check(await db.from('scalency_settings').upsert({id,value},{onConflict:'id'}))}
const scoutKey=worn=>'rival-scout'+(worn?'-clothes':''),ideasKey=worn=>'rival-scout-ideas'+(worn?'-clothes':''),seenKey=worn=>'rival-scout-seen'+(worn?'-clothes':'')
const hour=3600000,day=24*hour,iso=time=>new Date(time).toISOString(),list=v=>Array.isArray(v)?v:[]
const isId=id=>typeof id==='string'&&/^\d{1,15}$/.test(id)
// hour : pages par heure. gap : écart entre deux pages quand des comptes suivis attendent leur lecture. ads, sellers : annonces
// ouvertes et vendeurs lus par recherche. added : comptes ajoutés par jour (garde-fou, jamais atteint). again : délai avant
// de refaire une recherche.
export const scoutPace={hour:1500,gap:10000,ads:10,sellers:5,added:100000,ideas:400,known:600,again:10*day,recent:40,seenAds:4000,seenSellers:6000,price:25,liked:15,objects:.4,min:4,read:120,handed:10}
// Pour démarrer sans aucun compte suivi : des objets qu'on trouve sur Temu.
const seeds=['lampe champignon','demi sphères disco miroir','organiseur bureau effet cuir','étagère murale acrylique','abat-jour bauhaus','tête de cerf murale résine','miroir soleil doré','tapis de couloir',
  'distributeur savon doré','dérouleur papier toilette original','miroir autocollant mural','suspension rotin','lampe de table rechargeable','horloge murale design','porte manteau mural doré','guirlande lumineuse décorative',
  'table d’appoint pliante','étagère d’angle murale','cadre photo mural lot','tableau décoratif lot','statue décorative résine','bougeoir design','vase céramique design','boîte à bijoux','arbre à chat design',
  'organiseur voiture','support téléphone voiture','housse de volant','rangement coffre voiture','tapis de bain original','plateau décoratif','boîte musicale vintage','table de chevet d’appoint','coussin décoratif']
const clothesSeeds=['robe longue satin dos nu','robe de soirée fendue','robe corset dentelle','robe bohème longue fleurie','robe pull col roulé','robe de bal tulle','robe portefeuille satin','ensemble tailleur femme blazer pantalon','ensemble satin deux pièces',
  'combinaison pantalon élégante','corset bustier baleiné','jupe longue tulle','jupe patineuse taille haute','manteau long fausse fourrure','veste aviateur fausse fourrure','manteau cape femme','cardigan long grosse maille','pull torsadé oversize',
  'chemisier dentelle vintage','top asymétrique drapé','pantalon large palazzo','jean large brodé','blouson bomber brodé','sweat à capuche ailes','gilet sans manches costume','robe médiévale','robe gothique dentelle','kimono long fleuri','body dentelle manches longues','veste brodée ethnique']

async function readScout(db,worn){
  const v=await read(db,scoutKey(worn))
  return {on:v?.on!==false,ads:list(v?.ads),sellers:list(v?.sellers),job:v?.job||null,hour:v?.hour||{},today:v?.today||{},recent:list(v?.recent),query:v?.query||null,last_at:v?.last_at||null}
}
const keyOf=q=>titleKey(q).sort().join(' ')
async function readIdeas(db,worn){
  const v=await read(db,ideasKey(worn)),doc={ideas:list(v?.ideas),known:list(v?.known)}
  for(const q of worn?clothesSeeds:seeds)if(!doc.ideas.some(i=>i.key===keyOf(q)))doc.ideas.push({q,key:keyOf(q),seed:true})
  return doc
}
async function readSeen(db,worn){const v=await read(db,seenKey(worn));return {ads:list(v?.ads),sellers:list(v?.sellers),...(v?.handed&&{handed:list(v.handed)})}}
// Les vendeurs drop que l'autre recherche a écartés parce qu'ils vendent surtout ce que cherche celle-ci. Chacun n'est repris qu'une fois.
async function handedOver(db,worn){
  const theirs=(await readSeen(db,!worn)).sellers.filter(s=>s[1]===(worn?'clothes':'objects')).map(s=>s[0])
  if(!theirs.length)return []
  const mine=await readSeen(db,worn),known=new Set([...mine.sellers.map(s=>s[0]),...list(mine.handed)]),ids=[...new Set(theirs)].filter(id=>!known.has(id)).slice(-scoutPace.handed)
  if(ids.length)await save(db,seenKey(worn),{...mine,handed:[...list(mine.handed),...ids].slice(-scoutPace.seenSellers)})
  return ids
}
function tick(scout,now,field,n=1){
  const today=parisDay(now)
  if(scout.today.day!==today)scout.today={day:today}
  scout.today[field]=(scout.today[field]||0)+n
}
// Les quatre premiers mots utiles du titre : assez précis pour retrouver le même article chez d'autres vendeurs.
export const queryOf=title=>{const w=String(title||'').toLowerCase().split(/[^\p{L}]+/u).filter(w=>w.length>=3&&!stopWords.has(plain(w))).slice(0,4);return w.length>=2?w.join(' '):''}
// Les articles vendus d'abord (les plus récents), puis les recherches de départ, puis celles faites il y a longtemps.
function nextIdea(doc,now){
  const fresh=doc.ideas.filter(i=>!i.used)
  return fresh.filter(i=>!i.seed).pop()||fresh[0]||doc.ideas.filter(i=>now-Date.parse(i.used)>scoutPace.again).sort((a,b)=>a.used<b.used?-1:1)[0]||null
}

// Après chaque lecture d'un compte suivi : ses articles vendus et ses objets les plus aimés deviennent des recherches.
// Un vêtement nourrit la recherche de vêtements, un objet l'autre.
export async function scoutIdeas(db,ads,sold){for(const worn of [false,true])await laneIdeas(db,ads,sold,worn)}
async function laneIdeas(db,ads,sold,worn){
  const object=i=>(worn?isClothing(i):!i.size&&!isClothing(i))&&i.price>=scoutPace.price&&i.title,liked=ads.filter(object).sort((a,b)=>b.likes-a.likes)
  const winners=[...sold.filter(object),...liked.filter(i=>i.likes>=scoutPace.liked).slice(0,2)]
  if(!winners.length&&!liked.length)return
  const doc=await readIdeas(db,worn);let changed=false
  for(const i of winners){
    const q=queryOf(i.title),key=q&&keyOf(q)
    if(key&&!doc.ideas.some(x=>x.key===key)){doc.ideas.push({q,key});changed=true}
  }
  for(const i of [...winners,...liked.slice(0,8)]){
    const words=titleKey(i.title).join(' ')
    if(words.split(' ').length>=3&&!doc.known.includes(words)){doc.known.push(words);changed=true}
  }
  if(!changed)return
  // Trop de recherches en réserve : les plus anciennes déjà faites partent d'abord.
  while(doc.ideas.length>scoutPace.ideas){const k=doc.ideas.findIndex(i=>i.used&&!i.seed);doc.ideas.splice(k<0?0:k,1)}
  await save(db,ideasKey(worn),{ideas:doc.ideas,known:doc.known.slice(-scoutPace.known)})
}

// Le robot demande quoi chercher. busy : des comptes suivis attendent leur lecture, la recherche ne prend alors qu'une page de
// temps en temps. Rend null quand il n'y a rien à faire ou que le quota de l'heure est atteint.
export async function scoutJob(db,{busy,now,closetUrl,itemUrl,clothes=false}){
  const scout=await readScout(db,clothes)
  if(!scout.on)return null
  const slot=Math.floor(now/hour),pages=scout.hour.slot===slot?scout.hour.pages:0
  if(pages>=scoutPace.hour||busy&&now-(Date.parse(scout.last_at||'')||0)<scoutPace.gap)return null
  let job
  if(!scout.sellers.length&&!scout.ads.length)scout.sellers.push(...(await handedOver(db,clothes)).map(id=>({id,q:''})))
  if(scout.sellers.length){const s=scout.sellers.shift();job={kind:'seller',id:s.id,url:closetUrl(s.id),limit:scoutPace.read,q:s.q,ready:s.ready===true}}
  else if(scout.ads.length){const a=scout.ads.shift();job={kind:'ad',id:a.id,url:itemUrl(a.id),q:a.q}}
  else{
    const doc=await readIdeas(db,clothes),idea=nextIdea(doc,now)
    if(!idea)return null
    idea.used=iso(now)
    await save(db,ideasKey(clothes),doc)
    job={kind:'search',text:idea.q};scout.query={q:idea.q,sellers:0}
  }
  tick(scout,now,'pages')
  await save(db,scoutKey(clothes),{...scout,job,hour:{slot,pages:pages+1},last_at:iso(now)})
  const {q,ready,...sent}=job
  return sent
}

// Ce que le robot a lu. config : comptes suivis et comptes refusés. items : les annonces lues, déjà nettoyées. Rend le compte à
// suivre quand le vendeur est un compte drop qui vaut le coup.
// taken(id) : ce vendeur est déjà suivi, ou refusé pour de bon. room : il reste une place dans le suivi, ou un compte sans
// vente peut laisser la sienne (swap). look : le regard sur les photos (rival-review.js), avant de suivre le vendeur.
export async function scoutReport(db,{taken,room=true,swap=false,look=async()=>({answer:'follow'}),body,items,login,now,clothes=false}){
  const scout=await readScout(db,clothes),job=scout.job
  if(!job||body?.kind!==job.kind)return {saved:false}
  scout.job=null
  let follow=null,seen=null
  if(body.problem){
    // Vinted bloque : le vendeur ou l'annonce repart en fin de file, pour après la pause (en tête, une page
    // refusée à chaque fois bloquerait tout le reste). Page illisible : on passe à la suite.
    if(body.problem==='human_check'||body.problem==='refused'){
      if(job.kind==='seller')scout.sellers.push({id:job.id,q:job.q,ready:job.ready})
      if(job.kind==='ad')scout.ads.push({id:job.id,q:job.q})
    }
  }
  else if(job.kind==='search'){
    seen=await readSeen(db,clothes)
    tick(scout,now,'searches')
    // Les objets d'abord (annonces sans taille), puis les plus aimés. Le robot des vêtements n'ouvre que des vêtements.
    const fresh=items.filter(i=>i.price>=scoutPace.price&&!i.sold&&!seen.ads.includes(i.id)&&(!clothes||isClothing(i))).sort((a,b)=>!clothes&&!b.size-!a.size||b.likes-a.likes).slice(0,scoutPace.ads)
    scout.ads.push(...fresh.map(i=>({id:i.id,q:job.text})))
    seen.ads.push(...fresh.map(i=>i.id))
  }else if(job.kind==='ad'){
    seen=await readSeen(db,clothes)
    const id=isId(body.seller)?body.seller:''
    if(id&&!seen.sellers.some(s=>s[0]===id)&&!scout.sellers.some(s=>s.id===id)&&!await taken(id)){
      scout.sellers.push({id,q:job.q,ready:readyMade(body.text)})
      // Assez de vendeurs pour cette recherche : ses autres annonces ne sont pas ouvertes.
      if(scout.query?.q===job.q&&++scout.query.sellers>=scoutPace.sellers)scout.ads=scout.ads.filter(a=>a.q!==job.q)
    }
    seen=null
  }else{
    seen=await readSeen(db,clothes)
    const doc=await readIdeas(db,clothes),r=dropScore({items,reviews:body.reviews,ready:job.ready},doc.known.map(k=>k.split(' ')))
    let verdict=items.length<scoutPace.min?'small':r.verdict!=='drop'?r.verdict:clothes?mostlyClothes(items)?'drop':'objects':r.objects<scoutPace.objects?'clothes':'drop'
    const full=(scout.today.day===parisDay(now)?scout.today.added||0:0)>=scoutPace.added||!room,mine=await taken(job.id)
    tick(scout,now,'sellers')
    const view=verdict==='drop'&&!mine&&!full?await look(items,r.note):null
    if(view?.answer==='out')verdict='photos'
    if(view?.answer==='follow'){
      follow={id:job.id,login,added_at:iso(now),found:{at:iso(now),note:r.note,sales:r.sales,likes:r.likes,objects:r.objects,why:r.why.slice(0,5),q:job.q||'',...(view.waiting&&{waiting:true})}}
      tick(scout,now,'added')
      if(swap)tick(scout,now,'retired')
    }
    // Compte drop trouvé un jour où la limite est atteinte : il n'est pas noté comme vu, une autre recherche le retrouvera.
    if(verdict!=='drop'||follow)seen.sellers.push([job.id,follow?'followed':verdict])
    else seen=null
    // Compte déjà suivi ou refusé entre-temps : il n'a rien à faire dans la liste des vendeurs examinés.
    if(!mine)scout.recent=[{id:job.id,login,verdict:follow?'followed':verdict==='drop'?'later':verdict,note:r.note,sales:r.sales,likes:r.likes,at:iso(now)},...scout.recent.filter(x=>x.id!==job.id)].slice(0,scoutPace.recent)
  }
  if(seen)await save(db,seenKey(clothes),{...seen,ads:seen.ads.slice(-scoutPace.seenAds),sellers:seen.sellers.slice(-scoutPace.seenSellers)})
  await save(db,scoutKey(clothes),scout)
  return {saved:true,follow}
}

export async function scoutView(db,now){
  const s=await readScout(db),t=s.today.day===parisDay(now)?s.today:{}
  return {on:s.on,searches:t.searches||0,sellers:t.sellers||0,added:t.added||0,retired:t.retired||0,waiting:s.ads.length+s.sellers.length,recent:s.recent}
}
export async function setScout(db,on){for(const worn of [false,true])await save(db,scoutKey(worn),{...await readScout(db,worn),on})}

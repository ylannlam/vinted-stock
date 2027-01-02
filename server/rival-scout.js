// Recherche automatique des comptes drop. Le robot cherche sur Vinted les articles qui marchent chez les comptes suivis, ouvre
// quelques annonces trouvées pour savoir qui les vend, puis lit le dressing et les évaluations de chaque vendeur inconnu. Le
// site note ce vendeur (drop-score.js) et suit de lui-même les comptes drop qui vendent ou qui plaisent. Une page à la fois,
// sans limite que la vitesse du robot (le compteur d'une heure n'est qu'un garde-fou), et jamais à la place de la lecture des comptes déjà suivis.
//   rival-scout          réglage, files d'attente, compteurs du jour, derniers vendeurs examinés
//   rival-scout-ideas    les recherches à faire, et les mots des articles des comptes suivis
//   rival-scout-seen     annonces et vendeurs déjà vus
// Le robot des vêtements a sa propre recherche, dans les mêmes fiches suivies de « -clothes ». Un vendeur drop trouvé par l'un
// mais qui vend surtout ce que cherche l'autre lui est passé : il le relit et le juge à son tour. Les vendeurs d'habits sont
// jugés par une note que l'utilisateur entraîne (clothes-train.js), et la recherche part aussi de ses propres robes vendues.
import {isClothing} from './rival-phone.js'
import {isJewel,searchable,wanted} from './rival-wanted.js'
import {brandOf,dropScore,readyMade,titleKey,plain,stopWords} from './drop-score.js'
import {parisDay} from './allocation-performance.js'
import {askAbout,judgeClothes,learn,modelAd,readTrain,recheck,trainPace} from './clothes-train.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const read=async(db,id)=>check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value||null
const save=async(db,id,value)=>{check(await db.from('scalency_settings').upsert({id,value},{onConflict:'id'}))}
const scoutKey=worn=>'rival-scout'+(worn?'-clothes':''),ideasKey=worn=>'rival-scout-ideas'+(worn?'-clothes':''),seenKey=worn=>'rival-scout-seen'+(worn?'-clothes':'')
const hour=3600000,day=24*hour,iso=time=>new Date(time).toISOString(),list=v=>Array.isArray(v)?v:[]
const isId=id=>typeof id==='string'&&/^\d{1,15}$/.test(id)
// hour : pages par heure. gap : écart entre deux pages quand des comptes suivis attendent leur lecture. ads, sellers : annonces
// ouvertes et vendeurs lus par recherche. added : comptes ajoutés par jour (garde-fou, jamais atteint). again : délai avant
// de refaire une recherche. jewel : une recherche d'objets sur ce nombre est gardée pour les bijoux (essai du drop de bijoux).
export const scoutPace={hour:1500,gap:10000,ads:10,sellers:5,added:100000,ideas:400,known:600,again:10*day,recent:40,seenAds:4000,seenSellers:6000,price:25,liked:15,objects:.4,min:4,read:120,handed:10,mine:25,example:6,jewel:8,warm:20,looks:60}
// Pour démarrer sans aucun compte suivi : des objets qu'on trouve sur Temu.
const seeds=['lampe champignon','demi sphères disco miroir','organiseur bureau effet cuir','étagère murale acrylique','abat-jour bauhaus','tête de cerf murale résine','miroir soleil doré','tapis de couloir',
  'distributeur savon doré','dérouleur papier toilette original','miroir autocollant mural','suspension rotin','lampe de table rechargeable','horloge murale design','porte manteau mural doré','guirlande lumineuse décorative',
  'table d’appoint pliante','étagère d’angle murale','cadre photo mural lot','tableau décoratif lot','statue décorative résine','bougeoir design','vase céramique design','boîte à bijoux','arbre à chat design',
  'organiseur voiture','support téléphone voiture','housse de volant','rangement coffre voiture','tapis de bain original','plateau décoratif','boîte musicale vintage','table de chevet d’appoint','coussin décoratif',
  // Bijoux sans marque, comme on en trouve sur Temu (consigne du 01/01/2027 : essayer le drop de bijoux).
  'collier acier inoxydable doré','bracelet jonc acier inoxydable','boucles d’oreilles pendantes dorées','créoles épaisses dorées','bague ajustable acier inoxydable','parure collier boucles d’oreilles',
  'collier ras de cou perles','bracelet perles heishi','chaîne de cheville dorée','collier pendentif cœur','bague serpent ajustable','lot de bagues dorées']
const clothesSeeds=['robe longue satin dos nu','robe de soirée fendue','robe corset dentelle','robe bohème longue fleurie','robe pull col roulé','robe de bal tulle','robe portefeuille satin','ensemble tailleur femme blazer pantalon','ensemble satin deux pièces',
  'combinaison pantalon élégante','corset bustier baleiné','jupe longue tulle','jupe patineuse taille haute','manteau long fausse fourrure','veste aviateur fausse fourrure','manteau cape femme','cardigan long grosse maille','pull torsadé oversize',
  'chemisier dentelle vintage','top asymétrique drapé','pantalon large palazzo','jean large brodé','blouson bomber brodé','sweat à capuche ailes','gilet sans manches costume','robe médiévale','robe gothique dentelle','kimono long fleuri','body dentelle manches longues','veste brodée ethnique']

async function readScout(db,worn){
  const v=await read(db,scoutKey(worn))
  return {on:v?.on!==false,ads:list(v?.ads),sellers:list(v?.sellers),job:v?.job||null,hour:v?.hour||{},today:v?.today||{},recent:list(v?.recent),query:v?.query||null,last_at:v?.last_at||null}
}
const keyOf=q=>titleKey(q).sort().join(' ')
async function readIdeas(db,worn){
  const v=await read(db,ideasKey(worn)),doc={ideas:list(v?.ideas),known:list(v?.known),...(v?.mine_at&&{mine_at:v.mine_at})}
  for(const q of worn?clothesSeeds:seeds)if(!doc.ideas.some(i=>i.key===keyOf(q)))doc.ideas.push({q,key:keyOf(q),seed:true})
  return doc
}
// Les vendeurs d'habits jugés avec une ancienne note ont droit à la nouvelle : ils ne comptent plus comme vus.
// v4 (02/01/2027) : ceux que la note seule avait écartés (« no », « doubt ») sont rejugés sur leurs ventes ; les annonces vues restent vues.
// v5 (02/01/2027) : pareil une fois de plus, pour les rejuger avec les signes du modèle de son concurrent.
async function readSeen(db,worn){
  // v6 (02/01/2027 au soir) : les vendeurs écartés « pas assez de ventes » avant la règle des comptes jeunes sont oubliés une fois,
  // leurs photos n'avaient jamais été montrées à l'IA.
  const v=await read(db,seenKey(worn)),old=worn&&v&&![3,4,5,6].includes(v.v),noted=worn&&(v?.v===3||v?.v===4),before=worn&&[3,4,5].includes(v?.v)
  return {...(worn&&{v:6}),ads:old?[]:list(v?.ads),sellers:list(v?.sellers).filter(s=>old?['followed','photos','objects'].includes(s[1]):!(noted&&['no','doubt'].includes(s[1]))&&!(before&&s[1]==='dead')),...(v?.handed&&{handed:list(v.handed)})}
}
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
// Vêtements (worn) : parmi les articles vendus, celui vendu le plus de fois d'abord, puis le plus aimé ; à égalité, le plus récent.
// Une pièce que l'utilisateur a vendue lui-même compte comme un vêtement qui plaît.
// Depuis le 02/01/2027 au soir (« je veux que le robot trouve plus de comptes selfie », « ce que je vends en priorité c'est les
// robes, et c'est aussi là qu'on trouve le plus de comptes selfie ») : une robe passe devant, un habit vendu par un compte
// « selfie » aussi, et la robe d'un compte selfie devant tout.
export const isDress=text=>/\brobes?\b/.test(plain(text))
const heat=i=>[(i.selfie?1:0)+(isDress(i.q)?1:0),i.n||1,i.mine?scoutPace.warm:i.likes||0]
const hotter=(a,b)=>{const x=heat(a),y=heat(b),k=x.findIndex((v,n)=>v!==y[n]);return k<0||x[k]>y[k]}
function nextIdea(doc,now,worn=false){
  const fresh=doc.ideas.filter(i=>!i.used),sold=fresh.filter(i=>!i.seed)
  const best=worn?sold.reduce((top,i)=>!top||hotter(i,top)?i:top,null):sold.pop()
  return best||fresh[0]||doc.ideas.filter(i=>now-Date.parse(i.used)>scoutPace.again).sort((a,b)=>a.used<b.used?-1:1)[0]||null
}

// Après chaque lecture d'un compte suivi : ses articles vendus et ses objets les plus aimés deviennent des recherches.
// Un vêtement nourrit la recherche de vêtements, un objet l'autre. Ce que le robot ne relève plus (chaussures, sacs de marque ou
// peu aimés, bijoux de marque) ne donne aucune recherche.
// selfie : le compte lu est un compte de vêtements « selfie » ; ses recherches de vêtements passent devant.
export async function scoutIdeas(db,ads,sold,{selfie=false}={}){for(const worn of [false,true])await laneIdeas(db,ads,sold,worn,worn&&selfie===true)}
async function laneIdeas(db,ads,sold,worn,selfie=false){
  const object=i=>(worn?isClothing(i):!i.size&&!isClothing(i))&&i.price>=scoutPace.price&&i.title&&wanted(i),liked=ads.filter(object).sort((a,b)=>b.likes-a.likes)
  const winners=[...sold.filter(object),...liked.filter(i=>i.likes>=scoutPace.liked).slice(0,2)]
  if(!winners.length&&!liked.length)return
  const doc=await readIdeas(db,worn);let changed=false
  for(const i of winners){
    const q=queryOf(i.title),key=q&&keyOf(q),old=key&&doc.ideas.find(x=>x.key===key)
    if(key&&!old){doc.ideas.push({q,key,...(worn&&i.likes>0&&{likes:i.likes}),...(selfie&&{selfie:true})});changed=true}
    else if(worn&&old&&!old.seed){
      // Compte selfie : sa recherche passe devant. Faite avant que le robot sache reconnaître ces comptes, elle est refaite une fois.
      if(selfie&&!old.selfie){old.selfie=true;delete old.used;changed=true}
      // La même pièce vendue une fois de plus, ou plus aimée ailleurs, fait monter sa recherche tant qu'elle n'est pas faite.
      if(!old.used&&sold.includes(i)){old.n=(old.n||1)+1;changed=true}
      if(!old.used&&(i.likes||0)>(old.likes||0)){old.likes=i.likes;changed=true}
    }
  }
  for(const i of [...winners,...liked.slice(0,8)]){
    const words=titleKey(i.title).join(' ')
    if(words.split(' ').length>=3&&!doc.known.includes(words)){doc.known.push(words);changed=true}
  }
  if(!changed)return
  // Trop de recherches en réserve : les plus anciennes déjà faites partent d'abord.
  while(doc.ideas.length>scoutPace.ideas){const k=doc.ideas.findIndex(i=>i.used&&!i.seed);doc.ideas.splice(k<0?0:k,1)}
  await save(db,ideasKey(worn),{...doc,known:doc.known.slice(-scoutPace.known)})
}

// Mes propres habits vendus, les plus vendus d'abord : qui vend la même pièce la prend souvent au même endroit. Relus une fois par
// jour ; sans réponse de la base, la recherche continue avec le reste.
async function myIdeas(db,doc,now){
  if(now-(Date.parse(doc.mine_at||'')||0)<day)return
  doc.mine_at=iso(now)
  const rows=await Promise.resolve(db.from('scalency_records').select('title:payload->>title,sku:payload->>sku').eq('kind','items').eq('payload->>sold','true').order('seen_at',{ascending:false}).limit(600)).then(check).catch(()=>[])
  const sold=new Map()
  for(const r of list(rows))if(r?.title&&isClothing(r)){const k=r.sku||keyOf(r.title),s=sold.get(k)||{n:0,title:r.title};s.n++;sold.set(k,s)}
  for(const {title} of [...sold.values()].sort((a,b)=>b.n-a.n).slice(0,scoutPace.mine).reverse()){
    const q=queryOf(title),key=q&&keyOf(q)
    if(key&&!doc.ideas.some(i=>i.key===key))doc.ideas.push({q,key,mine:true})
  }
}
// Un bon compte montré par l'utilisateur : ses habits les plus aimés deviennent des recherches.
export async function exampleIdeas(db,ads){
  const doc=await readIdeas(db,true)
  for(const i of ads.filter(i=>i?.title&&isClothing(i)).sort((a,b)=>(b.likes||0)-(a.likes||0)).slice(0,scoutPace.example)){
    const q=queryOf(i.title),key=q&&keyOf(q),words=titleKey(i.title).join(' ')
    if(key&&!doc.ideas.some(x=>x.key===key))doc.ideas.push({q,key})
    if(words.split(' ').length>=4&&!doc.known.includes(words))doc.known.push(words)
  }
  await save(db,ideasKey(true),{...doc,known:doc.known.slice(-scoutPace.known)})
}
const knownWords=async(db,worn)=>(await readIdeas(db,worn)).known.map(k=>k.split(' '))

// Le robot demande quoi chercher. busy : des comptes suivis attendent leur lecture, la recherche ne prend alors qu'une page de
// temps en temps. Rend null quand il n'y a rien à faire ou que le quota de l'heure est atteint.
export async function scoutJob(db,{busy,now,closetUrl,itemUrl,clothes=false}){
  const scout=await readScout(db,clothes)
  if(!scout.on)return null
  const slot=Math.floor(now/hour),pages=scout.hour.slot===slot?scout.hour.pages:0
  if(pages>=scoutPace.hour||busy&&now-(Date.parse(scout.last_at||'')||0)<scoutPace.gap)return null
  // La recherche ne s'arrête plus quand des comptes attendent son avis (demandé le 02/01/2027, « je veux que tout soit
  // automatisé ») : un compte qui vend beaucoup est suivi sur sa preuve de vente, les autres attendent sans rien bloquer.
  if(clothes)scout.sellers.push(...list(await recheck(db)).map(w=>({id:w.id,q:w.q||'',ready:w.signs?.ready===true})))
  let job
  if(!scout.sellers.length&&!scout.ads.length)scout.sellers.push(...(await handedOver(db,clothes)).map(id=>({id,q:''})))
  if(scout.sellers.length){const s=scout.sellers.shift();job={kind:'seller',id:s.id,url:closetUrl(s.id),limit:scoutPace.read,q:s.q,ready:s.ready===true}}
  else if(scout.ads.length){const a=scout.ads.shift();job={kind:'ad',id:a.id,url:itemUrl(a.id),q:a.q}}
  else{
    const doc=await readIdeas(db,clothes)
    if(clothes)await myIdeas(db,doc,now)
    // Objets : les recherches de chaussures déjà en réserve sont jetées, et une recherche sur « jewel » va aux bijoux.
    if(!clothes)doc.ideas=doc.ideas.filter(i=>searchable(i.q))
    const jewels=!clothes&&(scout.today.day===parisDay(now)?scout.today.searches||0:0)%scoutPace.jewel===scoutPace.jewel-1
    const idea=jewels&&nextIdea({ideas:doc.ideas.filter(i=>isJewel(i.q))},now)||nextIdea(doc,now,clothes)
    if(!idea){if(clothes)await save(db,ideasKey(true),doc);return null}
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
    // Les objets d'abord (annonces sans taille), puis les plus aimés. Le robot des vêtements n'ouvre que des vêtements, jamais
    // une vraie marque, et d'abord les annonces qui ressemblent au modèle de son concurrent (marque inventée ou SHEIN, taille
    // dans le titre, neuf ou très bon état), les robes avant le reste. Aucune chaussure n'est ouverte, ni
    // un sac de marque ou à moins de 30 favoris, ni un bijou de marque.
    const fresh=items.filter(i=>i.price>=scoutPace.price&&!i.sold&&!seen.ads.includes(i.id)&&wanted(i)&&(!clothes||isClothing(i)&&(!brandOf(i.brand)||/shein/i.test(i.brand)))).sort((a,b)=>(clothes?isDress(b.title)-isDress(a.title)||modelAd(b)-modelAd(a):!b.size-!a.size)||b.likes-a.likes).slice(0,scoutPace.ads)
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
  }else if(clothes){
    seen=await readSeen(db,true)
    const model=learn((await readTrain(db)).answers),r=judgeClothes({items,reviews:body.reviews,ready:job.ready},model,await knownWords(db,true)),mine=await taken(job.id)
    let verdict=r.verdict
    tick(scout,now,'sellers')
    // Sa demande du 02/01/2027 : trouver les comptes « femme selfie ». Un vendeur que la note ne refuse pas (assez d'annonces,
    // seulement des habits, pas que des petits prix, des ventes), sans vraies marques ni habits portés, et qui n'est pas déjà
    // suivi d'office : l'IA regarde ses photos. L'habit porté par une femme chez elle sur la moitié ou plus : suivi.
    // looks : pas plus de soixante vendeurs montrés par jour, le quota gratuit de Gemini sert aussi aux titres des annonces.
    // young (02/01/2027 au soir) : beaucoup de comptes selfie sont récents. Un vendeur écarté seulement parce qu'il a peu de ventes
    // (trainPace.young évaluations au moins) a aussi ses photos montrées à l'IA, et seul le style selfie le fait suivre.
    const young=verdict==='dead'&&r.sales>=trainPace.young,fit=!mine&&!r.hot&&room&&r.signs.brands!==true&&r.signs.used!==true
    const ask=fit&&(verdict==='drop'||verdict==='doubt'||young)&&(scout.today.looks||0)<scoutPace.looks
    if(ask)tick(scout,now,'looks')
    const shown=ask?await look(items,r.note):null,selfie=shown?.selfie===true
    // L'IA n'a pas vu ses photos (saturée, ou soixante regards déjà faits aujourd'hui) : un compte jeune n'est pas noté comme vu,
    // une autre recherche le retrouvera.
    const blind=young&&fit&&!(shown&&shown.waiting!==true&&shown.answer!=='later')
    if(!mine&&(r.hot||verdict==='drop'||verdict==='doubt'||young&&selfie)){
      // Il vend beaucoup (évaluations) : suivi tout de suite, entraînement fini ou non, note haute ou non, sans attendre l'IA. L'utilisateur garde
      // le dernier mot : sans la marque « auto », le compte lui est encore montré dans l'entraînement.
      const fast=(r.hot||selfie)&&room
      // Sinon, suivi tout seul quand l'entraînement est fini, la note nette, et que l'IA a vraiment vu les photos. Ou l'utilisateur dit.
      const view=!fast&&model.ready&&r.sure&&room?shown||await look(items,r.note):null
      if(view?.answer==='out')verdict='photos'
      else if(fast||view?.answer==='follow'&&!view.waiting){
        verdict='followed'
        follow={id:job.id,login,added_at:iso(now),found:{at:iso(now),note:r.note,sales:r.sales,likes:r.likes,objects:r.objects,why:r.why.slice(0,5),q:job.q||'',...(selfie?{selfie:true,...(r.hot&&{pace:r.pace,busy:true})}:fast?{pace:r.pace,busy:true}:{auto:true})}}
        tick(scout,now,'added')
        if(swap)tick(scout,now,'retired')
      }
      else verdict=await askAbout(db,{id:job.id,login,items,judged:r,q:job.q},now)?'ask':'later'
    }
    // Pas de place pour demander son avis : le compte n'est pas noté comme vu, une autre recherche le retrouvera.
    if(verdict==='later'||blind)seen=null
    // Un compte relu (il attendait un avis) garde un seul verdict : le dernier.
    else seen.sellers=[...seen.sellers.filter(s=>s[0]!==job.id),[job.id,verdict]]
    if(!mine)scout.recent=[{id:job.id,login,verdict,note:r.note,sales:r.sales,likes:r.likes,at:iso(now)},...scout.recent.filter(x=>x.id!==job.id)].slice(0,scoutPace.recent)
  }else{
    seen=await readSeen(db,false)
    const doc=await readIdeas(db,false),r=dropScore({items,reviews:body.reviews,ready:job.ready},doc.known.map(k=>k.split(' ')))
    let verdict=items.length<scoutPace.min?'small':r.verdict!=='drop'?r.verdict:r.objects<scoutPace.objects?'clothes':'drop'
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

export async function scoutView(db,now,worn=false){
  const s=await readScout(db,worn),t=s.today.day===parisDay(now)?s.today:{}
  return {on:s.on,searches:t.searches||0,sellers:t.sellers||0,added:t.added||0,retired:t.retired||0,waiting:s.ads.length+s.sellers.length,recent:s.recent}
}
// Remise à zéro des vêtements : le robot oublie les annonces et les vendeurs vus, ses recherches et sa file. L'interrupteur et
// ses compteurs restent.
export async function forgetClothes(db){
  await save(db,scoutKey(true),{...await readScout(db,true),ads:[],sellers:[],job:null,recent:[],query:null})
  await save(db,seenKey(true),{v:5,ads:[],sellers:[]});await save(db,ideasKey(true),{ideas:[],known:[]})
}
export async function setScout(db,on){for(const worn of [false,true])await save(db,scoutKey(worn),{...await readScout(db,worn),on})}

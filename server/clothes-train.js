// Entraînement du robot des vêtements. La note des objets (drop-score.js) ne marche pas pour les habits : ici, l'utilisateur
// dit « Bon compte » ou « Pas bon » et chaque signe d'un dressing prend le poids que ses réponses lui donnent. Peu de réponses :
// les poids de départ comptent surtout. Tant qu'il n'y en a pas assez, ou que la note se trompe trop, un compte attend son
// avis ; ensuite, seuls les comptes hésitants attendent. Une exception, à sa demande : le compte drop qui vend beaucoup (« hot »)
// est suivi tout de suite, et reste à juger dans l'entraînement.
//   rival-train-clothes   réponses (signes du dressing et avis), comptes à juger avec leurs photos, exemples pas encore lus
import {isClothing,mostlyClothes,onlyClothes} from './rival-phone.js'
import {brandOf,plain,readReviews,titleKey} from './drop-score.js'
import {sampleAds} from './rival-review.js'
import {iso,list,queue,read,save,text} from './rival-log.js'

const trainKey='rival-train-clothes',turn=queue()
// goal, good : réponses et bons comptes avant de suivre tout seul. agree : part des réponses que la note retrouve. ask : comptes
// en attente à la fois. sales : ventes en 30 jours, son premier critère (« il vend beaucoup avec des bonnes marges »). busy : beaucoup
// de ventes. dear : part des habits à 25 € ou plus, en dessous la marge est trop petite. margin : prix du milieu d'une bonne marge. note : seuil de départ. near : juste en dessous, l'avis est demandé quand
// même. sure : marge au-dessus du seuil pour suivre sans demander. trust : réponses de chaque sorte pour que ses avis pèsent
// autant que les poids de départ.
// young : un compte jeune, avec au moins ce nombre d'évaluations, a quand même ses photos montrées à l'IA (comptes « selfie »).
export const trainPace={goal:10,good:3,agree:.8,ask:30,sales:10,young:3,busy:15,dear:.5,margin:35,note:6,near:3,sure:2,trust:5,answers:400}

// Les signes d'un dressing d'habits. start : poids de départ. why : la raison, dite en clair.
export const signs={
  busy:{start:3,why:'beaucoup de ventes ce mois-ci'},
  margin:{start:2,why:'des prix qui laissent une bonne marge'},
  repeat:{start:2,why:'les mêmes habits en plusieurs exemplaires ou tailles'},
  sizes:{start:1,why:'beaucoup de tailles différentes'},
  fresh:{start:2,why:'presque tout est neuf'},
  nobrand:{start:2,why:'pas de vraies marques'},
  titles:{start:2,why:'titres longs et détaillés'},
  dear:{start:2,why:'prix à 25 € ou plus'},
  endings:{start:1,why:'prix en ,99'},
  known:{start:3,why:'mêmes habits que des comptes déjà suivis'},
  ready:{start:1,why:'description toute faite'},
  liked:{start:1,why:'ses annonces plaisent'},
  // Le modèle de son concurrent, lu sur 13 de ses comptes le 02/01/2027 (« je veux que tu te calques sur le modèle de mon
  // concurrent ») : une seule taille par compte, trois marques inventées qui reviennent, la taille dans chaque titre, et tout
  // en « Très bon état ». Le sien est presque pareil (« le modèle de mon concurrent mais aussi mon modèle », lu sur 3 de ses
  // comptes) : une taille qui domine, la taille dans le titre, tout en « Très bon état », mais le plus souvent sans marque.
  labels:{start:3,why:'quelques marques inventées qui reviennent'},
  onesize:{start:3,why:'une seule taille pour tout le compte'},
  sized:{start:2,why:'la taille écrite dans les titres'},
  mint:{start:2,why:'tout en « Très bon état », sans vraie marque'},
  brands:{start:-4,why:'des vraies marques'},
  used:{start:-3,why:'des habits déjà portés'}
}
// Deux robes se ressemblent souvent par trois mots (« robe longue noire ») : il en faut quatre pour dire « le même habit ».
const same=(a,b)=>{const n=a.filter(w=>b.includes(w)).length;return n>=4&&n/Math.min(a.length,b.length)>=.75}
const sizeOf=i=>plain(i.size).split('/')[0].trim()
// Une marque qui n'est ni vraie ni SHEIN : « Zindie », « Maeia ». Vide : pas de marque, ou une vraie.
const label=i=>{const b=plain(i?.brand).trim();return b&&!brandOf(i.brand)&&!/shein|romwe/.test(b)?b:''}
// « T.L », « T XXL », « taille XS », « T 38 » dans un titre. Pas « t-shirt ».
const sizeInTitle=/(?:^|[^\p{L}\d])(?:t|taille)[\s.]*(?:xxs|xs|s|m|l|xl|xxl|xxxl|[3-5]\d)(?![\p{L}\d])/iu
// Une annonce de recherche qui ressemble au modèle : c'est elle que le robot ouvre d'abord pour trouver son vendeur.
export const modelAd=i=>(label(i)||/shein/i.test(i?.brand||'')?2:plain(i?.brand).trim()?0:1)+(sizeInTitle.test(i?.title||'')?1:0)+(/^(neuf|très bon)/i.test(i?.state||'')?1:0)
// known : les articles des comptes suivis. Pour un compte déjà suivi il reste vide : il se reconnaîtrait lui-même.
// items : annonces lues ; « state » (neuf, très bon état…) n'est connu que pour un vendeur lu par la recherche. Un signe qu'on
// ne peut pas voir reste absent : il ne compte ni pour ni contre.
export function signsOf(items,{ready,known,sales}={}){
  const worn=list(items).filter(i=>i?.title&&isClothing(i)),n=worn.length||1,part=test=>worn.filter(test).length/n
  const priced=worn.filter(i=>i.price>0),middle=priced.map(i=>i.price).sort((a,b)=>a-b)[priced.length>>1]||0,states=worn.filter(i=>i.state),keys=worn.map(i=>titleKey(i.title)),times=new Map()
  // « Robe noire » deux fois ne veut rien dire : seul un titre d'au moins trois mots utiles désigne une pièce précise.
  for(const k of keys)if(new Set(k).size>=3){const id=[...k].sort().join(' ');times.set(id,(times.get(id)||0)+1)}
  const brands=part(i=>brandOf(i.brand)&&!/shein|romwe/.test(plain(i.brand))),fresh=states.filter(i=>/^neuf/i.test(i.state)).length/(states.length||1)
  // Peu de noms, et chacun revient : trois marques pour quarante annonces, pas une marque différente par habit.
  const made=worn.map(label).filter(Boolean),labels=worn.length>=6&&made.length/n>=.6&&new Set(made).size<=6&&new Set(made).size*2<=made.length
  const sized=worn.map(sizeOf).filter(Boolean),most=Math.max(0,...sized.reduce((m,s)=>m.set(s,(m.get(s)||0)+1),new Map()).values())
  // Tout en « Très bon état », sans vraie marque, avec des marques inventées ou la taille dans les titres : c'est le modèle,
  // pas une garde-robe portée.
  const titled=part(i=>sizeInTitle.test(i.title))>=.6
  const mint=(labels||titled)&&brands<.1&&states.length>=4&&states.filter(i=>/^très bon/i.test(i.state)).length/states.length>=.9
  return {
    ...(Number.isInteger(sales)&&{busy:sales>=trainPace.busy}),
    margin:middle>=trainPace.margin,
    repeat:[...times.values()].reduce((s,v)=>s+v-1,0)>=Math.max(2,.08*n),
    sizes:new Set(worn.map(sizeOf).filter(Boolean)).size>=4,
    ...(states.length>=4&&{fresh:fresh>=.8,used:fresh<.5&&!mint,mint}),
    nobrand:brands<.1,brands:brands>=.2,
    // Une garde-robe aussi n'a qu'une taille : le signe ne vaut que sans vraies marques.
    labels,onesize:sized.length>=6&&most/sized.length>=.8&&brands<.2,sized:titled,
    titles:worn.reduce((s,i)=>s+i.title.length,0)/n>=34,
    dear:priced.length>0&&priced.filter(i=>i.price>=25).length/priced.length>=.6,
    endings:priced.length>0&&priced.filter(i=>[.99,.49,.9,.5].includes(Math.round(i.price%1*100)/100)).length/priced.length>=.5,
    ...(known&&{known:keys.filter(k=>known.some(w=>same(k,w))).length>=2}),
    ...(typeof ready==='boolean'&&{ready}),
    liked:worn.reduce((s,i)=>s+(i.likes||0),0)/n>=8
  }
}
const noteOf=(seen,weights)=>Object.keys(signs).reduce((s,k)=>s+(seen[k]===true?weights[k]:0),0),round=v=>Math.round(v*10)/10
// Ce que les réponses apprennent. Un signe vu chez les bons comptes et pas chez les autres pèse plus lourd, et l'inverse.
export function learn(answers){
  const all=list(answers).filter(a=>a?.signs&&typeof a.good==='boolean'),good=all.filter(a=>a.good),bad=all.filter(a=>!a.good)
  const few=Math.min(good.length,bad.length),trust=few/(few+trainPace.trust)
  const odds=(group,k)=>{const known=group.filter(a=>typeof a.signs[k]==='boolean'),p=(known.filter(a=>a.signs[k]).length+1)/(known.length+2);return Math.log(p/(1-p))}
  const weights=Object.fromEntries(Object.entries(signs).map(([k,s])=>[k,(1-trust)*s.start+trust*Math.max(-4,Math.min(4,odds(good,k)-odds(bad,k)))]))
  const mean=group=>group.reduce((s,a)=>s+noteOf(a.signs,weights),0)/group.length
  const limit=few?(1-trust)*trainPace.note+trust*(mean(good)+mean(bad))/2:trainPace.note
  const agree=all.length?all.filter(a=>(noteOf(a.signs,weights)>=limit)===a.good).length/all.length:0
  return {weights,limit,good:good.length,bad:bad.length,agree,ready:all.length>=trainPace.goal&&good.length>=trainPace.good&&agree>=trainPace.agree}
}
// L'avis sur un vendeur. Ce qui ne s'apprend pas : assez d'annonces, seulement des habits, pas que des petits prix, et des ventes.
export function judgeClothes({items,reviews,ready},model,known=[]){
  const worn=list(items).filter(isClothing),dear=worn.filter(i=>i.price>=25).length/(worn.length||1),n=list(items).length||1
  const {sales,pace}=readReviews(reviews),seen=signsOf(items,{ready:ready===true,known,sales}),note=noteOf(seen,model.weights)
  // mix : il vend des habits et autre chose (objets, sacs, chaussures). Jamais suivi, jamais demandé, même s'il vend beaucoup.
  const verdict=list(items).length<4?'small':!mostlyClothes(items)?'objects':!onlyClothes(list(items))?'mix':dear<trainPace.dear?'cheap':sales<trainPace.sales?'dead'
    :note>=model.limit?'drop':note>=model.limit-trainPace.near?'doubt':'no'
  // hot : sa consigne du 31/12/2026, « suivre en priorité les comptes drop qui font beaucoup de ventes, fie-toi aux
  // commentaires ». Depuis le 02/01/2027 (« je ne veux pas des vêtements qui se vendent par chance »), la preuve de vente suffit,
  // sans la note entraînée ni son avis : assez d'annonces, surtout des habits, pas que des petits prix, beaucoup de ventes d'après
  // les évaluations, ni vraies marques ni habits portés, et au moins un signe de série (sans marque, neuf, mêmes titres,
  // « prêt à expédier », article déjà connu). La note haute compte comme un signe.
  const proof=['drop','doubt','no'].includes(verdict)&&seen.busy===true&&seen.brands!==true&&seen.used!==true
  const series=verdict==='drop'||[seen.nobrand,seen.fresh,seen.repeat,seen.ready,seen.known,seen.labels].includes(true)
  // Le modèle de son concurrent ou le sien (une seule taille, et des marques inventées ou tout en « Très bon état » sans
  // vraie marque) : suivi d'office dès qu'il vend assez, sans attendre « beaucoup de ventes ».
  const copy=['drop','doubt','no'].includes(verdict)&&seen.onesize===true&&(seen.labels===true||seen.mint===true)
  return {verdict,note:round(note),sure:note>=model.limit+trainPace.sure,hot:proof&&series||copy,signs:seen,sales,pace,likes:round(list(items).reduce((s,i)=>s+(i.likes||0),0)/n),objects:Math.round((1-worn.length/n)*100)/100,
    why:Object.keys(signs).filter(k=>seen[k]===true&&model.weights[k]>0).sort((a,b)=>model.weights[b]-model.weights[a]).map(k=>signs[k].why)}
}

export async function readTrain(db){const v=await read(db,trainKey);return {answers:list(v?.answers),waiting:list(v?.waiting),examples:list(v?.examples)}}
const change=(db,work)=>turn(async()=>{const doc=await readTrain(db),result=await work(doc);if(result!==false)await save(db,trainKey,doc);return result})
const photosOf=items=>sampleAds(items).map(i=>({title:text(i.title,90),price:i.price??null,image:i.image}))
// Un compte à montrer à l'utilisateur. false : trop de comptes attendent déjà.
export const askAbout=(db,{id,login,items,judged,q},now)=>change(db,doc=>{
  if(doc.waiting.length>=trainPace.ask||doc.waiting.some(w=>w.id===id))return false
  doc.waiting.push({v:6,id,login,q:q||'',at:iso(now),note:judged.note,sales:judged.sales,pace:judged.pace,likes:judged.likes,count:items.length,why:judged.why.slice(0,5),signs:judged.signs,photos:photosOf(items.filter(isClothing))})
  return true
})
// Les comptes mis en attente quand les ventes étaient mal comptées (« 1 mois »), et ceux qui vendent beaucoup, mis en attente
// avant que ces comptes-là soient suivis d'office : retirés de la liste, le robot les relit une fois.
// Depuis le 02/01/2027 : ceux qui vendent beaucoup, mis en attente avant que la preuve de vente suffise (v3), aussi.
// Depuis le modèle du concurrent (v5) : ceux que « déjà portés » écartait (tout en « Très bon état »), aussi.
// Depuis « seulement des habits » (v6) : tous ceux d'avant, relus une fois ; un compte qui mélange ne revient pas.
const stale=w=>w.v!==6&&(w.v===5||(w.v===4?w.signs?.used===true:w.v!==3&&w.v!==2||w.signs?.busy===true))
// Remise à zéro des vêtements : plus aucun compte en attente d'avis ni d'exemple à lire. Ses réponses restent.
export const forgetWaiting=db=>change(db,doc=>{doc.waiting=[];doc.examples=[]})
export const recheck=db=>change(db,doc=>{
  const old=doc.waiting.filter(stale)
  if(!old.length)return false
  doc.waiting=doc.waiting.filter(w=>!stale(w))
  return old
})
// Sa réponse. signs : null pour un exemple collé dont le dressing n'a pas encore été lu, elle comptera à la première lecture.
export const answer=(db,{id,good,signs:seen},now)=>change(db,doc=>{
  doc.waiting=doc.waiting.filter(w=>w.id!==id);doc.examples=doc.examples.filter(e=>e!==id)
  if(!seen){doc.examples.push(id);return true}
  doc.answers=[...doc.answers.filter(a=>a.id!==id),{id,good,signs:seen,at:iso(now)}].slice(-trainPace.answers)
  return true
})
// Première lecture d'un exemple : ses signes entrent dans l'entraînement. Rend vrai si c'en était un.
export async function readExample(db,id,items,now){
  if(!(await readTrain(db)).examples.includes(id))return false
  if(items.length<4||!mostlyClothes(items)){await change(db,doc=>{doc.examples=doc.examples.filter(e=>e!==id)});return false}
  await answer(db,{id,good:true,signs:signsOf(items)},now)
  return true
}
export const trainView=doc=>{const {good,bad,agree,ready}=learn(doc.answers);return {goal:trainPace.goal,good,bad,agree:Math.round(agree*100),ready,waiting:doc.waiting.length,examples:doc.examples.length}}

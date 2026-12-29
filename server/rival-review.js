// Regard sur les photos des comptes trouvés par le robot. La note (drop-score.js) ne lit que des textes et des prix : un vrai
// vide-dressing aux prix élevés et aux titres soignés passe. Ici, une IA (Gemini, quota gratuit) regarde quelques photos du
// dressing et dit, une par une, si c'est une vraie photo de particulier et si l'article est du neuf de type Temu ou SHEIN.
// Un compte à la fois, les moins bien notés d'abord. Quota atteint : la suite attend une heure.
//   rival-review    pour chaque compte regardé : date, avis, nombre de photos de chaque sorte, annonces montrées à l'IA
import {judgeCloset} from './listing-gemini-free.js'
import {iso,list,read,save,small,text} from './rival-log.js'

const reviewKey='rival-review',minute=60000
export const reviewPace={gap:20000,photos:8,least:4,stop:60*minute,out:.6,doubt:.4}
// Des annonces prises d'un bout à l'autre du dressing : huit photos du même article ne diraient rien du reste.
export function sampleAds(ads,most=reviewPace.photos){
  const good=[...new Map(list(ads).filter(a=>a?.image&&a.title).map(a=>[a.title,a])).values()]
  return good.length<=most?good:Array.from({length:most},(_,k)=>good[Math.floor(k*good.length/most)])
}
// answers : pour chaque photo, home (vraie photo de particulier) et other (marque, ancien, collection, fait main, occasion).
export function reviewVerdict(answers){
  const n=answers.length
  if(n<reviewPace.least)return {verdict:'unknown',n,home:0,other:0}
  const home=answers.filter(a=>a.home).length,other=answers.filter(a=>a.other).length,worst=Math.max(home,other)/n
  return {verdict:worst>=reviewPace.out?'out':worst>=reviewPace.doubt?'doubt':'drop',n,home,other}
}
// null : pas de clé, ou trop peu de photos lisibles. Une erreur (quota) remonte à l'appelant.
export async function reviewAds(ads,{judge=judgeCloset,request=fetch}={}){
  const picked=sampleAds(ads),images=await Promise.all(picked.map(a=>small(a.image,request)))
  const photos=picked.map((a,k)=>({n:k+1,title:a.title,brand:a.brand||'',image:images[k]})).filter(p=>p.image)
  const shown=picked.map(a=>({title:text(a.title,90),brand:text(a.brand,40),price:a.price??null,image:a.image}))
  if(photos.length<reviewPace.least)return {verdict:'unknown',n:photos.length,home:0,other:0,shown}
  const answers=await judge({photos})
  return answers&&{...reviewVerdict(answers),shown}
}

export async function readReviews(db){const v=await read(db,reviewKey);return {until:v?.until||null,accounts:v?.accounts&&typeof v.accounts==='object'?v.accounts:{}}}
// Le compte suivant à regarder : jamais vu, les moins bien notés d'abord, puis ceux ajoutés à la main (ils servent de repère).
const rank=a=>a.found?a.found.note??0:8.5
let busy=false,last=0
export async function reviewNext(db,{accounts,adsOf,now=Date.now(),key=process.env.gemini_vinted,tools}){
  if(!key&&!tools||busy||now-last<reviewPace.gap)return null
  busy=true;last=now
  try{
    const doc=await readReviews(db)
    if(Date.parse(doc.until||'')>now)return null
    const known=new Set(accounts.map(a=>a.id))
    for(const id of Object.keys(doc.accounts))if(!known.has(id))delete doc.accounts[id]
    for(const a of accounts.filter(a=>!doc.accounts[a.id]).sort((x,y)=>rank(x)-rank(y))){
      const ads=await adsOf(a.id)
      // Dressing pas encore lu : son tour viendra.
      if(!ads?.length)continue
      let r
      try{r=await reviewAds(ads,tools)}
      catch(error){
        // Quota ou panne de Google : tout attend. Une réponse illisible ne concerne que ce compte : il ne bloque pas les autres.
        console.warn('rival_review_wait',error.message)
        if(error.status!==422){await save(db,reviewKey,{...doc,until:iso(now+reviewPace.stop)});return null}
        r={verdict:'unknown',n:0,home:0,other:0}
      }
      if(!r)return null
      doc.accounts[a.id]={at:iso(now),...r}
      await save(db,reviewKey,{...doc,until:null})
      return {id:a.id,...r}
    }
    return null
  }finally{busy=false}
}
// Pour les tests : comme si le site venait de démarrer.
export const forgetPace=()=>{busy=false;last=0}

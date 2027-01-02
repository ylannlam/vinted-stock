// Regard sur les photos des comptes trouvés par le robot. La note (drop-score.js) ne lit que des textes et des prix : un vrai
// vide-dressing aux prix élevés et aux titres soignés passe. Ici, une IA (Gemini, quota gratuit) regarde quelques photos du
// dressing et dit, une par une, si l'article est du neuf de type Temu ou SHEIN, ou autre chose (marque, ancien, occasion).
// Un nouveau vendeur passe devant l'IA avant d'être suivi (lookAt) ; les comptes déjà suivis y passent peu à peu (reviewNext).
// Un compte à la fois, les moins bien notés d'abord. Quota atteint : la suite attend une heure.
//   rival-review    pour chaque compte regardé : date, avis, nombre de photos de chaque sorte, annonces montrées à l'IA
import {judgeCloset} from './listing-gemini-free.js'
import {iso,list,read,save,small,text} from './rival-log.js'

const reviewKey='rival-review',minute=60000
// selfie : part des photos où l'habit est porté par une personne chez elle, à partir de laquelle le compte est « selfie ».
// stop : quota gratuit de Gemini atteint, tout attend une heure. retry : Google saturé ou en panne (503), on réessaie dix minutes
// plus tard (avant le 02/01/2027 au soir, une heure aussi : les comptes « selfie » restaient sans regard tout l'après-midi).
export const reviewPace={gap:20000,photos:8,least:4,stop:60*minute,retry:10*minute,out:.5,doubt:.25,sure:9,wait:14000,selfie:.5}
// Des annonces prises d'un bout à l'autre du dressing : huit photos du même article ne diraient rien du reste.
export function sampleAds(ads,most=reviewPace.photos){
  const good=[...new Map(list(ads).filter(a=>a?.image&&a.title).map(a=>[a.title,a])).values()]
  return good.length<=most?good:Array.from({length:most},(_,k)=>good[Math.floor(k*good.length/most)])
}
// Moitié ou plus d'articles qui ne sont pas du drop : le compte n'a rien à faire dans le suivi. Un quart : mélangé, à voir.
export function reviewVerdict({n,other}){
  if(n<reviewPace.least)return 'unknown'
  return other/n>=reviewPace.out?'out':other/n>=reviewPace.doubt?'doubt':'drop'
}
// Compte « femme selfie » : sur la moitié des photos regardées ou plus, l'habit est porté par une personne chez elle.
export const selfieCloset=r=>!!r&&r.n>=reviewPace.least&&(r.worn||0)/r.n>=reviewPace.selfie
// null : pas de clé, ou trop peu de photos lisibles. Une erreur (quota) remonte à l'appelant.
export async function reviewAds(ads,{judge=judgeCloset,request=fetch}={}){
  const picked=sampleAds(ads),images=await Promise.all(picked.map(a=>small(a.image,request)))
  const photos=picked.map((a,k)=>({n:k+1,title:a.title,brand:a.brand||'',image:images[k]})).filter(p=>p.image)
  const shown=picked.map(a=>({title:text(a.title,90),brand:text(a.brand,40),price:a.price??null,image:a.image}))
  if(photos.length<reviewPace.least)return {n:photos.length,other:0,worn:0,shown}
  const answers=await judge({photos})
  return answers&&{n:answers.length,other:answers.filter(a=>a.other).length,worn:answers.filter(a=>a.worn).length,shown}
}
// Un vendeur que la note dit « drop » : à suivre (follow), à écarter (out), ou à revoir une autre fois (later). Sans réponse de
// l'IA à temps (quota, panne), seul un vendeur très bien noté est suivi ; il sera regardé plus tard (waiting).
export async function lookAt(ads,note,{key=process.env.gemini_vinted,tools,limit=reviewPace.wait}={}){
  let timer
  const late=new Promise(resolve=>{timer=setTimeout(resolve,limit,null)})
  const r=key||tools?await Promise.race([reviewAds(ads,tools).catch(e=>{console.warn('rival_look_failed',e.message);return null}),late]):null
  clearTimeout(timer)
  const verdict=r?reviewVerdict(r):'unknown'
  if(verdict==='unknown')return note>=reviewPace.sure?{answer:'follow',waiting:true}:{answer:'later'}
  // selfie : ses photos montrent l'habit porté, et l'IA n'y voit ni vraies marques ni occasion.
  return {answer:verdict==='drop'||verdict==='doubt'&&note>=reviewPace.sure?'follow':'out',...(verdict!=='out'&&selfieCloset(r)&&{selfie:true})}
}

export async function readReviews(db){const v=await read(db,reviewKey);return {until:v?.until||null,accounts:v?.accounts&&typeof v.accounts==='object'?v.accounts:{}}}
// Le compte suivant à regarder : jamais vu, les moins bien notés d'abord, puis ceux ajoutés à la main (ils servent de repère).
const rank=a=>a.found?a.found.note??0:8.5
let busy=false,last=0
export async function reviewNext(db,{accounts,adsOf,now=Date.now(),key=process.env.gemini_vinted,tools,again=()=>false}){
  if(!key&&!tools||busy||now-last<reviewPace.gap)return null
  busy=true;last=now
  try{
    const doc=await readReviews(db)
    if(Date.parse(doc.until||'')>now)return null
    const known=new Set(accounts.map(a=>a.id))
    for(const id of Object.keys(doc.accounts))if(!known.has(id))delete doc.accounts[id]
    // again : les comptes de vêtements regardés avant la question « habit porté ? » repassent une fois, après les jamais vus.
    const redo=accounts.filter(a=>doc.accounts[a.id]&&doc.accounts[a.id].worn===undefined&&again(a))
    for(const a of [...accounts.filter(a=>!doc.accounts[a.id]).sort((x,y)=>rank(x)-rank(y)),...redo]){
      const ads=await adsOf(a.id)
      // Dressing pas encore lu : son tour viendra.
      if(!ads?.length)continue
      let r
      try{r=await reviewAds(ads,tools)}
      catch(error){
        // Quota ou panne de Google : tout attend. Une réponse illisible ne concerne que ce compte : il ne bloque pas les autres.
        console.warn('rival_review_wait',error.message)
        if(error.status!==422){await save(db,reviewKey,{...doc,until:iso(now+(error.status===429?reviewPace.stop:reviewPace.retry))});return null}
        r={n:0,other:0,worn:0}
      }
      if(!r)return null
      doc.accounts[a.id]={at:iso(now),...r}
      await save(db,reviewKey,{...doc,until:null})
      return {id:a.id,...r,verdict:reviewVerdict(r)}
    }
    return null
  }finally{busy=false}
}
// Pour les tests : comme si le site venait de démarrer.
export const forgetPace=()=>{busy=false;last=0}

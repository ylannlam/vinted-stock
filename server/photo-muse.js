// Demandé le 31/12/2026 (« Ok branche l'ia de meta ») : quand l'IA gratuite est au quota ou en panne, Muse Ember (Meta, par
// Vercel) compare les photos à sa place, sur les mêmes vignettes du téléphone. C'est payé sur le solde Vercel (environ
// 0,02 centime la comparaison) : un plafond par mois arrête la dépense, et la recherche attend alors l'IA gratuite, comme avant.
//   rival-photo-muse   {month, usd, n, rest_until} : le mois compté, sa dépense, ses comparaisons, la pause après une panne
import {museMatch} from './photo-trial.js'
import {iso,queue,read,save} from './rival-log.js'

const minute=60*1000
// cap : dollars par mois. rule : la consigne pour « sûr » (essai du 31/12 : autant de bons produits, bien plus souvent « sûr »).
// rest : pause après une panne ; closed : après un refus de Vercel (solde vide, clé refusée).
export const museKey='rival-photo-muse',musePace={cap:6,rule:'soft',rest:10*minute,closed:60*minute}
const turn=queue(),round=v=>Math.round(v*1e6)/1e6
const readDoc=async(db,now)=>{
  const v=await read(db,museKey),month=iso(now).slice(0,7),same=v?.month===month
  return {month,usd:same?Number(v.usd)||0:0,n:same?Number(v.n)||0:0,rest_until:v?.rest_until||null}
}
// null : Muse ne répond pas ici (pas de clé, plafond atteint, pause, réponse illisible). Une panne est levée, après avoir été notée.
export async function museSecond(db,question,now,{ask=museMatch,key=process.env.AI_GATEWAY_API_KEY}={}){
  if(!key)return null
  const doc=await readDoc(db,now)
  if(doc.usd>=musePace.cap||Date.parse(doc.rest_until||'')>now)return null
  let answer=null,failure=null
  try{answer=await ask({...question,rule:musePace.rule,key})}catch(error){failure=error}
  const good=Number.isInteger(answer?.match),refused=[401,402,403].includes(failure?.status)
  await turn(async()=>{
    const d=await readDoc(db,now)
    await save(db,museKey,{...d,usd:round(d.usd+(Number(answer?.usd)||0)),n:d.n+(good?1:0),rest_until:failure?iso(now+(refused?musePace.closed:musePace.rest)):null})
  })
  if(failure){console.warn('photo_muse_failed',{status:failure?.status||0});throw failure}
  return good?{match:answer.match,sure:answer.sure===true,...(Array.isArray(answer.same)&&{same:answer.same})}:null
}
// Pour l'onglet « Concurrents » : ce que Muse a comparé et coûté ce mois-ci.
export const museView=async(db,now)=>{const d=await readDoc(db,now);return {usd:d.usd,n:d.n,cap:musePace.cap,...(d.usd>=musePace.cap&&{full:true})}}

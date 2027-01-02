// Demandé le 31/12/2026 (« Ok branche l'ia de meta ») : quand l'IA gratuite est au quota ou en panne, Muse Ember (Meta, par
// Vercel) compare les photos à sa place, sur les mêmes vignettes du téléphone. C'est payé sur le solde Vercel (environ
// 0,02 centime la comparaison) : un plafond par mois arrête la dépense, et la recherche attend alors l'IA gratuite, comme avant.
// Demandé le 02/01/2027 (« dès que l'IA de Gemini est atteinte, celle de Muse prend le relais, avec un contrôle sur le crédit ») :
// même relais pour le regard sur les photos d'un compte concurrent (vraies marques ? habit porté, « selfie » ?). Sa dépense
// est comptée à part et a son propre plafond, pris dans celui du mois.
//   rival-photo-muse   {month, usd, n, rest_until, looks, looks_usd} : le mois compté, sa dépense en tout, ses comparaisons,
//                      la pause après une panne, les comptes regardés et ce qu'ils ont coûté
import {closetMessages,closetSchema,judgeCloset,readCloset} from './listing-gemini-free.js'
import {museMatch,museModel,musePrice} from './photo-trial.js'
import {iso,list,queue,read,save} from './rival-log.js'

const minute=60*1000
// cap : dollars par mois. rule : la consigne pour « sûr » (essai du 31/12 : autant de bons produits, bien plus souvent « sûr »).
// rest : pause après une panne ; closed : après un refus de Vercel (solde vide, clé refusée).
// looks : dollars par mois pour le regard sur les photos des comptes, dans le plafond « cap ». skip : après un « quota atteint »
// de Gemini, Muse est interrogée directement pendant ce temps. wait : délai d'une réponse de Muse.
export const museKey='rival-photo-muse',musePace={cap:6,looks:2,rule:'soft',rest:10*minute,closed:60*minute,skip:15*minute,wait:10000}
const turn=queue(),round=v=>Math.round(v*1e6)/1e6
const readDoc=async(db,now)=>{
  const v=await read(db,museKey),month=iso(now).slice(0,7),same=v?.month===month
  const looks=same?Number(v.looks)||0:0,spent=same?Number(v.looks_usd)||0:0
  return {month,usd:same?Number(v.usd)||0:0,n:same?Number(v.n)||0:0,rest_until:v?.rest_until||null,...((looks||spent)&&{looks,looks_usd:spent})}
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
// La question de judgeCloset, posée à Muse Ember par Vercel AI Gateway. null : pas de clé, pas de photo. {usd} : payé, réponse illisible.
export async function museCloset({photos,key=process.env.AI_GATEWAY_API_KEY,fetcher=fetch}){
  if(!key||!list(photos).length)return null
  const messages=closetMessages(photos).map(m=>({...m,content:m.content.map(b=>b.type==='image_url'?{type:'image_url',image_url:{url:b.image_url.url}}:b)}))
  const response=await fetcher('https://ai-gateway.vercel.sh/v1/chat/completions',{method:'POST',signal:AbortSignal.timeout(musePace.wait),
    body:JSON.stringify({model:museModel,max_tokens:1500,reasoning_effort:'minimal',messages,response_format:{type:'json_schema',json_schema:{name:'closet_photos',strict:true,schema:closetSchema}}}),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'}})
  if(!response.ok)throw Object.assign(Error('muse_'+((await response.json().catch(()=>null))?.error?.type||'refus')),{status:response.status})
  const reply=await response.json(),usd=musePrice(reply.usage),choice=list(reply.choices)[0]
  if(choice?.finish_reason!=='stop')return {usd}
  let out=null
  try{out=JSON.parse(choice.message?.content||'null')}catch{}
  const answers=readCloset(out?.photos,photos)
  return answers.length?{answers,usd}:{usd}
}
// Le regard de Muse sur les photos d'un compte, dans ses deux plafonds. null : Muse ne répond pas ici (pas de clé, plafond
// atteint, pause, réponse illisible). Une panne est levée, après avoir été notée.
export async function museLook(db,question,now,{ask=museCloset,key=process.env.AI_GATEWAY_API_KEY}={}){
  if(!key)return null
  const doc=await readDoc(db,now)
  if(doc.usd>=musePace.cap||(doc.looks_usd||0)>=musePace.looks||Date.parse(doc.rest_until||'')>now)return null
  let answer=null,failure=null
  try{answer=await ask({...question,key})}catch(error){failure=error}
  const good=Array.isArray(answer?.answers)&&answer.answers.length>0,refused=[401,402,403].includes(failure?.status),usd=Number(answer?.usd)||0
  await turn(async()=>{
    const d=await readDoc(db,now)
    await save(db,museKey,{...d,usd:round(d.usd+usd),looks:(d.looks||0)+(good?1:0),looks_usd:round((d.looks_usd||0)+usd),rest_until:failure?iso(now+(refused?musePace.closed:musePace.rest)):null})
  })
  if(failure){console.warn('photo_muse_failed',{status:failure?.status||0,look:true});throw failure}
  return good?answer.answers:null
}
// Le juge des photos d'un compte : Gemini gratuit d'abord ; quota atteint ou Google en panne, Muse répond à sa place. Sans
// réponse de Muse non plus (plafond, pause, panne), l'erreur de Gemini remonte : l'appelant attend, comme avant.
let freeOut=0
export const forgetFree=()=>{freeOut=0}
export const closetJudge=(db,now,{free=judgeCloset,paid=museLook}={})=>async question=>{
  let failure=Object.assign(Error('Quota gratuit Gemini atteint.'),{status:429})
  if(now>=freeOut){
    try{return await free(question)}catch(error){failure=error}
    if(failure?.status!==429&&!(failure?.status>=500))throw failure
    if(failure.status===429)freeOut=now+musePace.skip
  }
  const answers=await paid(db,question,now).catch(()=>null)
  if(answers)return answers
  throw failure
}
// Pour l'onglet « Concurrents » : ce que Muse a comparé, regardé et coûté ce mois-ci.
export const museView=async(db,now)=>{const d=await readDoc(db,now);return {usd:d.usd,n:d.n,cap:musePace.cap,...(d.usd>=musePace.cap&&{full:true}),
  ...(d.looks&&{looks:d.looks,looks_usd:d.looks_usd,looks_cap:musePace.looks,...(d.looks_usd>=musePace.looks&&{looks_full:true})})}}

// Essai demandé le 31/12/2026 (« go compare », puis « essaye aussi de comparer avec l'IA de Facebook au même prix ») : Claude
// Haiku et Muse Ember (Meta) répondent en double de l'IA gratuite, sur les mêmes vignettes du téléphone, pour savoir s'ils
// reconnaissent aussi bien le produit vendu. Rien ne change dans les résultats : leurs réponses sont seulement notées. Deux
// consignes sont essayées pour « sûr » : celle de l'IA gratuite (strict) et une plus souple (soft). L'essai s'arrête seul après
// trialPace.goal comparaisons. Haiku : crédits de l'abonnement (ANTHROPIC_API_KEY). Muse : solde Vercel (AI_GATEWAY_API_KEY).
//   rival-photo-trial          le compte, les coûts et les réponses, sans image
//   rival-photo-trial:<n>      les vignettes d'un désaccord, pour juger à l'œil qui avait raison
import {matchPrompt,matchSchema} from './listing-gemini-free.js'
import {noteClaude} from './claude-cost.js'
import {iso,list,queue,read,save,text} from './rival-log.js'

export const trialKey='rival-photo-trial',haikuModel='claude-haiku-5-5',museModel='meta/muse-ember-1.1'
// goal : comparaisons avant l'arrêt. keep : réponses gardées. shots : désaccords gardés avec leurs vignettes. wait : délai d'une réponse.
export const trialPace={goal:150,keep:200,shots:40,wait:15000}
// Prix de Claude Haiku 5.5, en dollars par million de mots-machine : lus, puis écrits.
export const haikuPrice=usage=>((Number(usage?.input_tokens)||0)*.1+(Number(usage?.output_tokens)||0)*.5)/1e6
// Prix de Muse Ember 1.1 ; Vercel donne le coût exact de chaque réponse, pris quand il est là.
export const musePrice=usage=>Number(usage?.cost)>0?Number(usage.cost):((Number(usage?.prompt_tokens)||0)*.07+(Number(usage?.completion_tokens)||0)*.35)/1e6
// Les quatre réponses notées : qui répond, avec quelle consigne.
const sides=[['strict','claude','strict'],['soft','claude','soft'],['muse','muse','strict'],['muse_soft','muse','soft']],turn=queue()
const parts=url=>/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(url||''))
const picture=url=>{const m=parts(url);return m&&{type:'image',source:{type:'base64',media_type:m[1],data:m[2]}}}

// La même question que pickTemuMatch, posée à Claude Haiku. null : pas de clé, ou une image illisible.
export async function claudeMatch({sold,title,candidates,shop='Temu',rule='strict',key=process.env.ANTHROPIC_API_KEY,fetcher=fetch}){
  const first=picture(sold),cards=list(candidates).map(c=>({...c,block:picture(c.image)}))
  if(!key||!first||!cards.length||cards.some(c=>!c.block))return null
  const content=[{type:'text',text:matchPrompt(title,shop,rule)},{type:'text',text:'Article vendu sur Vinted :'},first,
    ...cards.flatMap(c=>[{type:'text',text:'Résultat '+c.n+' — « '+String(c.title||'').slice(0,120)+' » :'},c.block])]
  const response=await fetcher('https://api.anthropic.com/v1/messages',{method:'POST',signal:AbortSignal.timeout(trialPace.wait),
    body:JSON.stringify({model:haikuModel,max_tokens:1500,messages:[{role:'user',content}],output_config:{effort:'low',format:{type:'json_schema',schema:matchSchema}}}),
    headers:{'x-api-key':key,'anthropic-version':'2026-10-21','Content-Type':'application/json'}})
  if(!response.ok)throw Object.assign(Error('claude_'+((await response.json().catch(()=>null))?.error?.type||'refus')),{status:response.status})
  const reply=await response.json(),usd=haikuPrice(reply.usage)
  // Payé même si la réponse ne sert pas.
  if(reply.stop_reason!=='end_turn')return {usd}
  let out=null
  try{out=JSON.parse(list(reply.content).filter(b=>b?.type==='text').at(-1)?.text||'null')}catch{}
  if(!Number.isInteger(out?.match))return {usd}
  return {match:cards.some(c=>c.n===out.match)?out.match:0,sure:out.sure===true,usd}
}

// La même question, posée à Muse Ember par Vercel AI Gateway (format OpenAI, comme l'IA gratuite). null : pas de clé, ou une image illisible.
export async function museMatch({sold,title,candidates,shop='Temu',rule='strict',key=process.env.AI_GATEWAY_API_KEY,fetcher=fetch}){
  const cards=list(candidates)
  if(!key||!parts(sold)||!cards.length||cards.some(c=>!parts(c.image)))return null
  const content=[{type:'text',text:matchPrompt(title,shop,rule)},{type:'text',text:'Article vendu sur Vinted :'},{type:'image_url',image_url:{url:sold}},
    ...cards.flatMap(c=>[{type:'text',text:'Résultat '+c.n+' — « '+String(c.title||'').slice(0,120)+' » :'},{type:'image_url',image_url:{url:c.image}}])]
  const response=await fetcher('https://ai-gateway.vercel.sh/v1/chat/completions',{method:'POST',signal:AbortSignal.timeout(trialPace.wait),
    body:JSON.stringify({model:museModel,max_tokens:1500,reasoning_effort:'minimal',messages:[{role:'user',content}],response_format:{type:'json_schema',json_schema:{name:'temu_match',strict:true,schema:matchSchema}}}),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'}})
  if(!response.ok)throw Object.assign(Error('muse_'+((await response.json().catch(()=>null))?.error?.type||'refus')),{status:response.status})
  const reply=await response.json(),usd=musePrice(reply.usage),choice=list(reply.choices)[0]
  if(choice?.finish_reason!=='stop')return {usd}
  let out=null
  try{out=JSON.parse(choice.message?.content||'null')}catch{}
  if(!Number.isInteger(out?.match))return {usd}
  return {match:cards.some(c=>c.n===out.match)?out.match:0,sure:out.sure===true,usd}
}

const readTrial=async db=>{const v=await read(db,trialKey);return {n:Number(v?.n)||0,usd:Number(v?.usd)||0,muse_usd:Number(v?.muse_usd)||0,shots:Number(v?.shots)||0,rows:list(v?.rows),...(v?.off===true&&{off:true})}}
const short=v=>v&&Number.isInteger(v.match)?{match:v.match,sure:v.sure===true}:null
// Une comparaison de plus. free : la réponse de l'IA gratuite, celle qui compte. Ne lève jamais d'erreur : un essai en panne
// ne doit pas gêner la recherche. Le coût de Haiku va dans le total Claude du mois ; celui de Muse est compté à part.
export const shadow=(db,{id,shop,deep,sold,title,candidates,free},now,{ask=claudeMatch,askMuse=museMatch,note=noteClaude,key=process.env.ANTHROPIC_API_KEY,museKey=process.env.AI_GATEWAY_API_KEY}={})=>turn(async()=>{
  if(!key&&!museKey||!short(free))return false
  const doc=await readTrial(db)
  if(doc.off||doc.n>=trialPace.goal)return false
  const name=shop==='shein'?'SHEIN':'Temu',round=v=>Math.round(v*1e6)/1e6
  const answers=await Promise.all(sides.map(async([side,who,rule])=>{
    const secret=who==='claude'?key:museKey
    if(!secret)return null
    try{return await (who==='claude'?ask:askMuse)({sold,title,candidates,shop:name,rule,key:secret})}
    catch(error){console.warn('photo_trial_failed',{status:error?.status||0,side});return null}
  }))
  const cost=who=>answers.reduce((s,a,k)=>s+(sides[k][1]===who?Number(a?.usd)||0:0),0),usd=cost('claude'),muse=cost('muse')
  const said=Object.fromEntries(sides.map(([side],k)=>[side,short(answers[k])])),money={usd:round(doc.usd+usd),muse_usd:round(doc.muse_usd+muse)}
  if(usd>0)await note(db,usd,0,now)
  if(!Object.values(said).some(Boolean)){if(usd+muse>0)await save(db,trialKey,{...doc,...money});return false}
  const row={at:iso(now),id:String(id),shop,...(deep&&{deep:true}),cards:candidates.length,free:short(free),...said}
  // Désaccord sur le produit, ou sur « sûr » : les vignettes choisies sont gardées à part, pour vérifier à l'œil.
  const differ=Object.values(said).some(a=>a&&(a.match!==row.free.match||a.sure!==row.free.sure))
  if(differ&&doc.shots<trialPace.shots){
    const chosen=[...new Set([row.free,...Object.values(said)].map(a=>a?.match).filter(Boolean))].sort((a,b)=>a-b)
    row.shot=doc.shots+1
    await save(db,trialKey+':'+row.shot,{id:row.id,title:text(title,160),sold,cards:chosen.map(n=>{const c=candidates.find(x=>x.n===n);return {n,title:text(c?.title,120),image:c?.image||''}})})
  }
  await save(db,trialKey,{...doc,n:doc.n+1,...money,shots:row.shot||doc.shots,rows:[...doc.rows,row].slice(-trialPace.keep)})
  return true
}).catch(error=>{console.warn('photo_trial_failed',{code:error?.code||error?.name||''});return false})

// Le bilan. agree : même produit que l'IA gratuite (ou « aucun » des deux côtés). shot : les vignettes d'un désaccord.
export async function listTrial(db,{shot}={}){
  if(shot!=null){const n=Number(shot);return {shot:Number.isInteger(n)&&n>0&&n<=trialPace.shots?await read(db,trialKey+':'+n):null}}
  const doc=await readTrial(db),count=test=>doc.rows.filter(test).length
  const side=rule=>{
    const rows=doc.rows.filter(r=>r[rule])
    const of=test=>rows.filter(test).length
    return {answered:rows.length,agree:of(r=>r[rule].match===r.free.match),found:of(r=>r[rule].match>0),sure:of(r=>r[rule].match>0&&r[rule].sure),
      sure_same:of(r=>r[rule].match>0&&r[rule].sure&&r.free.sure&&r[rule].match===r.free.match),sure_other:of(r=>r[rule].match>0&&r[rule].sure&&r.free.match>0&&r[rule].match!==r.free.match),
      sure_alone:of(r=>r[rule].match>0&&r[rule].sure&&r.free.match===0),missed_sure:of(r=>r.free.match>0&&r.free.sure&&!(r[rule].sure&&r[rule].match===r.free.match))}
  }
  return {on:!doc.off&&doc.n<trialPace.goal&&!!(process.env.ANTHROPIC_API_KEY||process.env.AI_GATEWAY_API_KEY),n:doc.n,goal:trialPace.goal,usd:doc.usd,muse_usd:doc.muse_usd,
    free:{found:count(r=>r.free.match>0),sure:count(r=>r.free.match>0&&r.free.sure)},...Object.fromEntries(sides.map(([name])=>[name,side(name)])),
    shots:doc.rows.filter(r=>r.shot).map(r=>({shot:r.shot,id:r.id,shop:r.shop,free:r.free,...Object.fromEntries(sides.map(([name])=>[name,r[name]||null]))}))}
}

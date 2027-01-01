import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createClient} from '@supabase/supabase-js'
import {claudeMatch,haikuModel,haikuPrice,listTrial,museMatch,museModel,musePrice,shadow,trialKey,trialPace} from './photo-trial.js'
import {matchPrompt,matchSchema,pickTemuMatch,readMatch} from './listing-gemini-free.js'

function base(){
  const rows=new Map()
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    const id=u.searchParams.get('id').slice(3),found=rows.has(id)?{id,value:structuredClone(rows.get(id))}:null
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found?answer(found):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found?[found]:[])
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows}
}
const png='data:image/png;base64,iVBORw0KGgo=',jpeg='data:image/jpeg;base64,/9j/4AAQ',t0=Date.parse('2026-12-31T08:00:00Z')
const cards=[{n:1,title:'Tapis tigres',image:png},{n:2,title:'Tapis lions',image:png},{n:3,title:'Tapis ours',image:png}]
const question={id:'7',shop:'temu',sold:jpeg,title:'Tapis de couloir tigres verts',candidates:cards}
const said=(value,stop='end_turn')=>new Response(JSON.stringify({stop_reason:stop,content:[{type:'thinking',thinking:''},{type:'text',text:JSON.stringify(value)}],usage:{input_tokens:2000,output_tokens:100}}))
const one=(2000*.1+100*.5)/1e6

test('Haiku reçoit la même question que l’IA gratuite : photo vendue, vignettes numérotées, clé seulement dans l’en-tête',async()=>{
  const calls=[],got=await claudeMatch({...question,shop:'Temu',key:'secret',fetcher:async(...a)=>{calls.push(a);return said({match:2,sure:true,words:'tapis'})}})
  assert.deepEqual(got,{match:2,sure:true,usd:one});assert.equal(haikuPrice({input_tokens:1e6,output_tokens:1e6}),.6)
  const [url,{headers,body}]=calls[0],asked=JSON.parse(body),content=asked.messages[0].content
  assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(headers['x-api-key'],'secret');assert.ok(!body.includes('secret'))
  assert.deepEqual([asked.model,asked.output_config.effort,asked.output_config.format.schema.required,asked.thinking,asked.temperature],[haikuModel,'low',matchSchema.required,undefined,undefined])
  assert.equal(haikuModel,'claude-haiku-5-5')
  assert.equal(content[0].text,matchPrompt(question.title,'Temu','strict'))
  assert.deepEqual(content[2],{type:'image',source:{type:'base64',media_type:'image/jpeg',data:'/9j/4AAQ'}})
  assert.deepEqual(content.slice(3).map(b=>b.text||b.source.media_type),['Résultat 1 — « Tapis tigres » :','image/png','Résultat 2 — « Tapis lions » :','image/png','Résultat 3 — « Tapis ours » :','image/png'])
  // La consigne souple ne change que « sûr ».
  await claudeMatch({...question,rule:'soft',shop:'SHEIN',key:'k',fetcher:async(...a)=>{calls.push(a);return said({match:0,sure:false,words:''})}})
  const soft=JSON.parse(calls[1][1].body).messages[0].content[0].text
  assert.match(soft,/un vrai doute/);assert.doesNotMatch(soft,/sans hésiter/);assert.match(soft,/SHEIN/)
  assert.match(matchPrompt('x','Temu'),/sans hésiter/);assert.doesNotMatch(matchPrompt('x','Temu'),/un vrai doute/)
})

test('Haiku : sans clé ou avec une image illisible, rien n’est demandé ; numéro inconnu = aucun ; réponse coupée = payée, pas comptée',async()=>{
  const never=async()=>assert.fail('aucune demande')
  assert.equal(await claudeMatch({...question,key:'',fetcher:never}),null)
  assert.equal(await claudeMatch({...question,sold:'https://images1.vinted.net/a.jpeg',key:'k',fetcher:never}),null)
  assert.equal(await claudeMatch({...question,candidates:[{n:1,title:'A',image:'data:text/html;base64,AAAA'}],key:'k',fetcher:never}),null)
  assert.equal(await claudeMatch({...question,candidates:[],key:'k',fetcher:never}),null)
  assert.deepEqual(await claudeMatch({...question,key:'k',fetcher:async()=>said({match:9,sure:true,words:''})}),{match:0,sure:true,usd:one})
  for(const stop of ['max_tokens','refusal','schema_enforcement_failed'])assert.deepEqual(await claudeMatch({...question,key:'k',fetcher:async()=>said({match:1,sure:true,words:''},stop)}),{usd:one})
  assert.deepEqual(await claudeMatch({...question,key:'k',fetcher:async()=>said({match:'2',sure:true})}),{usd:one})
  await assert.rejects(claudeMatch({...question,key:'k',fetcher:async()=>new Response(JSON.stringify({error:{type:'rate_limit_error'}}),{status:429})}),e=>e.status===429&&/rate_limit/.test(e.message))
})

const museSaid=(value,stop='stop',usage={prompt_tokens:1600,completion_tokens:200})=>new Response(JSON.stringify({choices:[{finish_reason:stop,message:{content:JSON.stringify(value)}}],usage}))
const museOne=(1600*.07+200*.35)/1e6
test('Muse (Meta) reçoit la même question par Vercel : même consigne, mêmes images, clé seulement dans l’en-tête, coût donné par Vercel',async()=>{
  const calls=[],got=await museMatch({...question,shop:'Temu',key:'secret',fetcher:async(...a)=>{calls.push(a);return museSaid({match:3,sure:false,words:''})}})
  assert.deepEqual(got,{match:3,sure:false,usd:museOne})
  const [url,{headers,body}]=calls[0],asked=JSON.parse(body),content=asked.messages[0].content
  assert.equal(url,'https://ai-gateway.vercel.sh/v1/chat/completions');assert.equal(headers.Authorization,'Bearer secret');assert.ok(!body.includes('secret'))
  assert.deepEqual([asked.model,museModel,asked.reasoning_effort,asked.response_format.type,asked.response_format.json_schema.schema.required],['meta/muse-ember-1.1','meta/muse-ember-1.1','minimal','json_schema',matchSchema.required])
  assert.equal(content[0].text,matchPrompt(question.title,'Temu','strict'))
  assert.deepEqual(content[2],{type:'image_url',image_url:{url:jpeg}})
  assert.deepEqual(content.slice(3).map(b=>b.text||b.image_url.url),['Résultat 1 — « Tapis tigres » :',png,'Résultat 2 — « Tapis lions » :',png,'Résultat 3 — « Tapis ours » :',png])
  await museMatch({...question,rule:'soft',key:'k',fetcher:async(...a)=>{calls.push(a);return museSaid({match:0,sure:false,words:''})}})
  assert.match(JSON.parse(calls[1][1].body).messages[0].content[0].text,/un vrai doute/)
  // Le coût exact de Vercel passe avant le calcul.
  assert.equal((await museMatch({...question,key:'k',fetcher:async()=>museSaid({match:1,sure:true,words:''},'stop',{prompt_tokens:1600,completion_tokens:200,cost:.00015})})).usd,.00015)
  assert.equal(musePrice({prompt_tokens:1e6,completion_tokens:1e6}),.42)
  const never=async()=>assert.fail('aucune demande')
  assert.equal(await museMatch({...question,key:'',fetcher:never}),null)
  assert.equal(await museMatch({...question,sold:'https://images1.vinted.net/a.jpeg',key:'k',fetcher:never}),null)
  assert.equal(await museMatch({...question,candidates:[{n:1,title:'A',image:'x'}],key:'k',fetcher:never}),null)
  assert.deepEqual(await museMatch({...question,key:'k',fetcher:async()=>museSaid({match:9,sure:true,words:''})}),{match:0,sure:true,usd:museOne})
  assert.deepEqual(await museMatch({...question,key:'k',fetcher:async()=>museSaid({match:1,sure:true,words:''},'length')}),{usd:museOne})
  await assert.rejects(museMatch({...question,key:'k',fetcher:async()=>new Response(JSON.stringify({error:{type:'insufficient_funds'}}),{status:402})}),e=>e.status===402&&/insufficient_funds/.test(e.message))
})

test('l’IA gratuite garde sa consigne : la question envoyée à Gemini n’a pas changé',async()=>{
  let sent;await pickTemuMatch({sold:jpeg,title:'Tapis',candidates:cards,key:'k',wait:async()=>{},fetcher:async(_u,init)=>{sent=JSON.parse(init.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{"match":1,"sure":true,"words":""}'}}]}))}})
  assert.equal(sent.messages[0].content[0].text,matchPrompt('Tapis','Temu','strict'))
})

const answers=(strict,soft)=>async q=>({strict,soft})[q.rule]
test('comparaison : les deux réponses de Haiku sont notées à côté de celle de l’IA gratuite, avec le coût',async()=>{
  const {db,rows}=base(),spent=[],note=async(_db,usd,n)=>{spent.push([usd,n])},asked=[]
  const ask=async q=>{asked.push(q);return q.rule==='strict'?{match:2,sure:true,usd:one}:{match:2,sure:true,usd:2*one}}
  assert.equal(await shadow(db,{...question,free:{match:2,sure:true,words:''}},t0,{ask,note,key:'k',museKey:''}),true)
  assert.deepEqual(rows.get(trialKey),{n:1,usd:Math.round(3*one*1e6)/1e6,muse_usd:0,shots:0,rows:[{at:new Date(t0).toISOString(),id:'7',shop:'temu',cards:3,free:{match:2,sure:true},strict:{match:2,sure:true},soft:{match:2,sure:true},muse:null,muse_soft:null}]})
  assert.deepEqual(spent,[[3*one,0]],'compté dans le total Claude du mois, sans annonce')
  assert.deepEqual(asked.map(q=>[q.rule,q.shop,q.sold,q.title,q.candidates.length,q.key]),[['strict','Temu',jpeg,question.title,3,'k'],['soft','Temu',jpeg,question.title,3,'k']])
  assert.equal([...rows.keys()].length,1,'d’accord : aucune vignette gardée')
  // Seconde passe, SHEIN : noté tel quel.
  await shadow(db,{...question,id:'8',shop:'shein',deep:true,free:{match:0,sure:false}},t0+1000,{ask:answers({match:0,sure:false,usd:one},{match:0,sure:false,usd:one}),note,key:'k',museKey:''})
  assert.deepEqual((({at,...r})=>r)(rows.get(trialKey).rows[1]),{id:'8',shop:'shein',deep:true,cards:3,free:{match:0,sure:false},strict:{match:0,sure:false},soft:{match:0,sure:false},muse:null,muse_soft:null})
})

test('comparaison avec Muse : quatre réponses notées ; le coût de Muse est compté à part, pas dans le total Claude',async()=>{
  const {db,rows}=base(),spent=[],note=async(_db,usd)=>{spent.push(usd)},asked=[]
  const ask=async q=>{asked.push(['claude',q.rule,q.key]);return {match:2,sure:q.rule==='soft',usd:one}}
  const askMuse=async q=>{asked.push(['muse',q.rule,q.key,q.shop]);return {match:2,sure:true,usd:museOne}}
  assert.equal(await shadow(db,{...question,free:{match:2,sure:true}},t0,{ask,askMuse,note,key:'k',museKey:'m'}),true)
  const doc=rows.get(trialKey)
  assert.deepEqual([doc.n,doc.usd,doc.muse_usd,spent],[1,Math.round(2*one*1e6)/1e6,Math.round(2*museOne*1e6)/1e6,[2*one]])
  assert.deepEqual((({at,shot,...r})=>r)(doc.rows[0]),{id:'7',shop:'temu',cards:3,free:{match:2,sure:true},strict:{match:2,sure:false},soft:{match:2,sure:true},muse:{match:2,sure:true},muse_soft:{match:2,sure:true}})
  assert.deepEqual(asked.sort(),[['claude','soft','k'],['claude','strict','k'],['muse','soft','m','Temu'],['muse','strict','m','Temu']])
  // Sans clé Claude : Muse seul répond, rien n'est noté dans le total Claude. Muse en panne : Haiku est gardé.
  spent.length=0
  const before=asked.length;assert.equal(await shadow(db,{...question,id:'8',free:{match:2,sure:true}},t0,{ask,askMuse,note,key:'',museKey:'m'}),true)
  assert.deepEqual(asked.slice(before).map(a=>a[0]),['muse','muse'],'sans clé Claude, Haiku n’est pas demandé')
  assert.deepEqual([spent,rows.get(trialKey).rows[1].strict,rows.get(trialKey).rows[1].muse,rows.get(trialKey).rows[1].shot],[[],null,{match:2,sure:true},undefined])
  assert.equal(await shadow(db,{...question,id:'9',free:{match:2,sure:true}},t0,{ask,askMuse:async()=>{throw Object.assign(Error('muse_insufficient_funds'),{status:402})},note,key:'k',museKey:'m'}),true)
  assert.deepEqual([rows.get(trialKey).rows[2].muse,rows.get(trialKey).rows[2].soft,rows.get(trialKey).n],[null,{match:2,sure:true},3])
  // Muse seul en désaccord : ses vignettes sont gardées aussi.
  await shadow(db,{...question,id:'10',free:{match:2,sure:true}},t0,{ask:async()=>({match:2,sure:true,usd:one}),askMuse:async q=>({match:q.rule==='soft'?1:2,sure:true,usd:museOne}),note,key:'k',museKey:'m'})
  const last=rows.get(trialKey).rows[3];assert.deepEqual(rows.get(trialKey+':'+last.shot).cards.map(c=>c.n),[1,2])
})

test('désaccord sur le produit ou sur « sûr » : la photo vendue et les vignettes choisies sont gardées à part, 40 fois au plus',async()=>{
  const {db,rows}=base(),note=async()=>{}
  await shadow(db,{...question,free:{match:2,sure:true}},t0,{ask:answers({match:2,sure:false,usd:one},{match:3,sure:true,usd:one}),note,key:'k',museKey:''})
  assert.equal(rows.get(trialKey).rows[0].shot,1)
  assert.deepEqual(rows.get(trialKey+':1'),{id:'7',title:question.title,sold:jpeg,cards:[{n:2,title:'Tapis lions',image:png},{n:3,title:'Tapis ours',image:png}]})
  // Même produit, « sûr » seulement d'un côté : gardé aussi.
  await shadow(db,{...question,id:'8',free:{match:1,sure:false}},t0,{ask:answers({match:1,sure:false,usd:one},{match:1,sure:true,usd:one}),note,key:'k',museKey:''})
  assert.deepEqual([rows.get(trialKey).shots,rows.get(trialKey+':2').cards.map(c=>c.n)],[2,[1]])
  rows.set(trialKey,{...rows.get(trialKey),shots:trialPace.shots})
  await shadow(db,{...question,id:'9',free:{match:1,sure:true}},t0,{ask:answers({match:0,sure:false,usd:one},{match:0,sure:false,usd:one}),note,key:'k',museKey:''})
  assert.deepEqual([rows.get(trialKey).rows[2].shot,rows.has(trialKey+':'+(trialPace.shots+1)),rows.get(trialKey).n],[undefined,false,3],'compté, sans vignette de plus')
})

test('l’essai s’arrête seul, et ne gêne jamais : sans clé, sans réponse gratuite, en panne ou arrivé au bout, rien n’est demandé ni levé',async()=>{
  // Une erreur levée dans « ask » serait avalée par l'essai : les demandes sont comptées.
  const {db,rows}=base(),note=async()=>{};let asked=0
  const count=async()=>{asked++;return {match:1,sure:true,usd:one}},free={match:1,sure:true}
  assert.equal(await shadow(db,{...question,free},t0,{ask:count,askMuse:count,note,key:'',museKey:''}),false)
  assert.equal(await shadow(db,{...question,free:null},t0,{ask:count,askMuse:count,note,key:'k',museKey:'m'}),false)
  assert.equal(await shadow(db,{...question,free:{match:'1',sure:true}},t0,{ask:count,askMuse:count,note,key:'k',museKey:'m'}),false)
  assert.deepEqual([rows.size,asked],[0,0])
  rows.set(trialKey,{n:trialPace.goal,usd:.05,shots:0,rows:[]})
  assert.equal(await shadow(db,{...question,free},t0,{ask:count,askMuse:count,note,key:'k',museKey:'m'}),false)
  assert.deepEqual([asked,rows.get(trialKey).n],[0,trialPace.goal],'arrivé au bout : plus aucune demande')
  rows.set(trialKey,{n:3,usd:0,shots:0,rows:[],off:true})
  assert.equal(await shadow(db,{...question,free},t0,{ask:count,askMuse:count,note,key:'k',museKey:'m'}),false)
  assert.deepEqual([asked,rows.get(trialKey).n,rows.get(trialKey).off],[0,3,true],'essai coupé : plus aucune demande')
  rows.set(trialKey,{n:trialPace.goal-1,usd:.05,shots:0,rows:[]})
  assert.equal(await shadow(db,{...question,free},t0,{ask:count,askMuse:count,note,key:'k',museKey:''}),true)
  assert.deepEqual([asked,rows.get(trialKey).n],[2,trialPace.goal],'sans clé Muse : Haiku seul est demandé')
  // Haiku en panne des deux côtés : rien n'est compté. D'un seul côté : l'autre réponse est gardée.
  rows.set(trialKey,{n:3,usd:0,shots:0,rows:[]})
  assert.equal(await shadow(db,{...question,free},t0,{ask:async()=>{throw Object.assign(Error('claude_overloaded_error'),{status:529})},note,key:'k',museKey:''}),false)
  assert.equal(rows.get(trialKey).n,3)
  assert.equal(await shadow(db,{...question,free},t0,{ask:async q=>{if(q.rule==='strict')throw Error('panne');return {match:1,sure:true,usd:one}},note,key:'k',museKey:''}),true)
  assert.deepEqual([rows.get(trialKey).n,rows.get(trialKey).rows[0].strict,rows.get(trialKey).rows[0].soft],[4,null,{match:1,sure:true}])
  // Réponse coupée : payée, donc comptée dans le coût, mais pas dans les comparaisons.
  const paid=[];assert.equal(await shadow(db,{...question,free},t0,{ask:async()=>({usd:one}),note:async(_d,usd)=>{paid.push(usd)},key:'k',museKey:''}),false)
  assert.deepEqual([rows.get(trialKey).n,rows.get(trialKey).usd,rows.get(trialKey).muse_usd,paid],[4,Math.round(3*one*1e6)/1e6,0,[2*one]])
  // La base en panne : faux, sans erreur.
  const broken={from:()=>{throw Error('base')}}
  assert.equal(await shadow(broken,{...question,free},t0,{ask:count,note,key:'k',museKey:''}),false)
})

test('bilan : d’accord avec l’IA gratuite, « sûr » des deux côtés, « sûr » d’un autre produit, « sûr » manqué',async()=>{
  const {db,rows}=base(),row=(free,strict,soft,more)=>({at:'x',id:'1',shop:'temu',cards:8,free,strict,soft,...more}),a=(match,sure=false)=>({match,sure})
  rows.set(trialKey,{n:5,usd:.003,muse_usd:.002,shots:1,rows:[
    row(a(2,true),a(2,false),a(2,true),{muse:a(2,true),muse_soft:a(2,true)}),          // même produit ; souple sûr comme le gratuit, strict non
    row(a(2,true),a(0),a(3,true),{shot:1}),       // souple sûr d'un autre produit
    row(a(0),a(0),a(4,true)),                     // souple sûr là où le gratuit ne trouve rien
    row(a(1),a(1),a(1)),                          // trouvé, pas sûr, partout
    row(a(0),null,a(0))]})                        // strict en panne
  const old=process.env.ANTHROPIC_API_KEY,oldMuse=process.env.AI_GATEWAY_API_KEY;process.env.ANTHROPIC_API_KEY='k';delete process.env.AI_GATEWAY_API_KEY
  try{
    const view=await listTrial(db)
    assert.deepEqual([view.on,view.n,view.goal,view.usd,view.muse_usd,view.free],[true,5,trialPace.goal,.003,.002,{found:3,sure:2}])
    assert.deepEqual(view.muse,{answered:1,agree:1,found:1,sure:1,sure_same:1,sure_other:0,sure_alone:0,missed_sure:0});assert.equal(view.muse_soft.answered,1)
    assert.deepEqual(view.strict,{answered:4,agree:3,found:2,sure:0,sure_same:0,sure_other:0,sure_alone:0,missed_sure:2})
    assert.deepEqual(view.soft,{answered:5,agree:3,found:4,sure:3,sure_same:1,sure_other:1,sure_alone:1,missed_sure:1})
    assert.deepEqual(view.shots,[{shot:1,id:'1',shop:'temu',free:a(2,true),strict:a(0),soft:a(3,true),muse:null,muse_soft:null}])
    delete process.env.ANTHROPIC_API_KEY;assert.equal((await listTrial(db)).on,false,'aucune clé');process.env.AI_GATEWAY_API_KEY='m';assert.equal((await listTrial(db)).on,true)
    rows.set(trialKey,{...rows.get(trialKey),n:trialPace.goal});assert.equal((await listTrial(db)).on,false)
  }finally{for(const [k,v] of [['ANTHROPIC_API_KEY',old],['AI_GATEWAY_API_KEY',oldMuse]])if(v===undefined)delete process.env[k];else process.env[k]=v}
  rows.set(trialKey+':1',{id:'1',title:'T',sold:jpeg,cards:[]})
  assert.deepEqual(await listTrial(db,{shot:'1'}),{shot:{id:'1',title:'T',sold:jpeg,cards:[]}})
  rows.set(trialKey+':'+(trialPace.shots+1),{id:'hors'});rows.set(trialKey+':0',{id:'hors'})
  for(const shot of ['0',String(trialPace.shots+1),'x','1.5'])assert.deepEqual(await listTrial(db,{shot}),{shot:null})
  assert.deepEqual((await listTrial(base().db)).n,0)
})

test('accès : le bilan de l’essai est réservé à l’administrateur',async()=>{
  const catalog=await readFile(new URL('../api/catalog.js',import.meta.url),'utf8'),route=catalog.slice(catalog.indexOf("'rival-train','rival-photo-trial'].includes(req.query?.view)"))
  assert.ok(route.indexOf("if(role!=='admin')throw")>0&&route.indexOf("if(role!=='admin')throw")<route.indexOf("view==='rival-photo-trial')return"))
})

// ——— La réponse de l'IA : l'écart d'abord, puis tous les mêmes produits. ———
test('un écart de forme, de motif, de pièces ou de taille n’est jamais « sûr » ; seule la couleur peut changer',()=>{
  const read=more=>readMatch({match:2,sure:true,words:'',same:[2],...more},cards)
  for(const diff of ['rien','couleur'])assert.equal(read({diff}).sure,true,diff)
  for(const diff of ['forme','motif','pieces','taille','objet','?',null])assert.equal(read({diff}).sure,false,String(diff))
  assert.equal(read({diff:'rien',sure:false}).sure,false)
})
test('mêmes produits : le choisi toujours compris, les numéros inconnus laissés ; l’ancienne forme de réponse se lit comme avant',()=>{
  assert.deepEqual(readMatch({match:2,diff:'rien',sure:true,same:[3,3,9,'1',null]},cards),{match:2,sure:true,same:[2,3]})
  assert.deepEqual(readMatch({match:0,diff:'objet',sure:false,same:[1,3]},cards),{match:0,sure:false})
  assert.deepEqual(readMatch({match:2,sure:true,words:''},cards),{match:2,sure:true});assert.deepEqual(readMatch({match:2,sure:true,same:'3'},cards),{match:2,sure:true})
})
test('les trois IA rendent la liste des mêmes produits, en une seule demande chacune',async()=>{
  const full={match:2,diff:'couleur',sure:true,same:[2,3],words:'tapis'};let n=0
  const openai=async()=>(n++,museSaid(full)),claude=async()=>(n++,said(full)),{usd:_a,...haiku}=await claudeMatch({...question,key:'k',fetcher:claude}),{usd:_b,...muse}=await museMatch({...question,key:'k',fetcher:openai})
  const {words,...free}=await pickTemuMatch({sold:jpeg,title:'Tapis',candidates:cards,key:'k',wait:async()=>{},fetcher:openai})
  for(const got of [haiku,muse,free])assert.deepEqual(got,{match:2,sure:true,same:[2,3]})
  assert.deepEqual([n,words],[3,'tapis'])
})
test('consigne : plus de « plus petit numéro » ; même produit veut dire même modèle, même lot, même taille ; l’écart est demandé avant « sûr »',()=>{
  for(const rule of ['strict','soft']){const ask=matchPrompt('Tapis','Temu',rule);assert.doesNotMatch(ask,/plus petit numéro/);assert.match(ask,/« same »[^»]+TOUS les résultats[^«]+« match »[^.]+même modèle, même nombre de pièces, même taille/)}
  const order=Object.keys(matchSchema.properties);assert.ok(order.indexOf('diff')<order.indexOf('sure'));assert.deepEqual(order,matchSchema.required)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {closetJudge,forgetFree,museCloset,museKey,museLook,musePace,museSecond,museView} from './photo-muse.js'
import {closetPrompt,closetSchema} from './listing-gemini-free.js'
import {museModel} from './photo-trial.js'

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
const t0=Date.parse('2026-12-31T08:00:00Z'),m=60000,question={sold:'data:image/jpeg;base64,/9j/4AAQ',title:'Tapis tigres',shop:'Temu',candidates:[{n:1,title:'A',image:'data:image/png;base64,iVBORw0KGgo='}]}

test('Muse en secours : la consigne souple, la clé, la réponse ; la dépense et le nombre de comparaisons du mois sont notés',async()=>{
  const {db,rows}=base(),asked=[],ask=async q=>{asked.push(q);return {match:1,sure:true,usd:.0002}}
  assert.deepEqual(await museSecond(db,question,t0,{ask,key:'k'}),{match:1,sure:true})
  assert.deepEqual(asked,[{...question,rule:'soft',key:'k'}]);assert.equal(musePace.rule,'soft')
  assert.deepEqual(rows.get(museKey),{month:'2026-12',usd:.0002,n:1,rest_until:null})
  assert.deepEqual(await museSecond(db,question,t0+m,{ask:async()=>({match:0,sure:false,usd:.0003}),key:'k'}),{match:0,sure:false})
  assert.deepEqual([rows.get(museKey).usd,rows.get(museKey).n],[.0005,2])
  assert.deepEqual(await museView(db,t0+m),{usd:.0005,n:2,cap:musePace.cap})
  // Réponse coupée : payée, donc comptée dans la dépense, mais pas dans les comparaisons, et rien n'est rendu.
  assert.equal(await museSecond(db,question,t0+2*m,{ask:async()=>({usd:.0001}),key:'k'}),null)
  assert.deepEqual([rows.get(museKey).usd,rows.get(museKey).n],[.0006,2])
  // Le mois suivant repart de zéro.
  const january=Date.parse('2027-01-01T00:10:00Z')
  await museSecond(db,question,january,{ask,key:'k'})
  assert.deepEqual(rows.get(museKey),{month:'2027-01',usd:.0002,n:1,rest_until:null})
})

test('Muse en secours : sans clé ou au plafond du mois, rien n’est demandé ; le mois suivant, elle reprend',async()=>{
  const {db,rows}=base();let asked=0
  const ask=async()=>{asked++;return {match:1,sure:true,usd:.0002}}
  assert.equal(await museSecond(db,question,t0,{ask,key:''}),null)
  assert.deepEqual([asked,rows.size],[0,0])
  rows.set(museKey,{month:'2026-12',usd:musePace.cap,n:30000,rest_until:null})
  assert.equal(await museSecond(db,question,t0,{ask,key:'k'}),null);assert.equal(asked,0)
  assert.deepEqual(await museView(db,t0),{usd:musePace.cap,n:30000,cap:musePace.cap,full:true})
  rows.set(museKey,{month:'2026-12',usd:musePace.cap-.01,n:29000,rest_until:null})
  assert.deepEqual(await museSecond(db,question,t0,{ask,key:'k'}),{match:1,sure:true});assert.equal(asked,1)
  rows.set(museKey,{month:'2026-12',usd:musePace.cap,n:30000,rest_until:null})
  assert.deepEqual(await museSecond(db,question,Date.parse('2027-01-02T08:00:00Z'),{ask,key:'k'}),{match:1,sure:true})
  assert.ok(musePace.cap>=2&&musePace.cap<=10,'plafond en dollars par mois, à sa mesure (2,40 $ annoncés)')
})

test('Muse en panne : l’erreur remonte et Muse se repose (dix minutes ; une heure après un refus de Vercel), sans être redemandée',async()=>{
  const {db,rows}=base();let asked=0
  const fail=status=>async()=>{asked++;throw Object.assign(Error('muse_'+status),{status})},good=async()=>{asked++;return {match:1,sure:false,usd:.0002}}
  await assert.rejects(museSecond(db,question,t0,{ask:fail(500),key:'k'}),e=>e.status===500)
  assert.equal(rows.get(museKey).rest_until,new Date(t0+musePace.rest).toISOString());assert.equal(musePace.rest,10*m)
  assert.equal(await museSecond(db,question,t0+musePace.rest-1,{ask:good,key:'k'}),null);assert.equal(asked,1)
  assert.deepEqual(await museSecond(db,question,t0+musePace.rest,{ask:good,key:'k'}),{match:1,sure:false})
  assert.deepEqual([asked,rows.get(museKey).rest_until,rows.get(museKey).n],[2,null,1])
  for(const status of [401,402,403]){
    await assert.rejects(museSecond(db,question,t0+2*60*m,{ask:fail(status),key:'k'}),e=>e.status===status)
    assert.equal(rows.get(museKey).rest_until,new Date(t0+2*60*m+musePace.closed).toISOString());assert.equal(musePace.closed,60*m)
    rows.set(museKey,{...rows.get(museKey),rest_until:null})
  }
  assert.equal(rows.get(museKey).n,1,'une panne ne compte pas comme une comparaison')
})

test('Muse en secours : la liste des mêmes produits est transmise quand elle est là',async()=>{
  const {db}=base()
  assert.deepEqual(await museSecond(db,question,t0,{ask:async()=>({match:1,sure:true,same:[1],usd:.0002}),key:'k'}),{match:1,sure:true,same:[1]})
})

// 02/01/2027, sa demande : « dès que l'IA de Gemini est atteinte, celle de Muse prend le relais, avec un contrôle sur le crédit ».
const photos=[1,2,3,4].map(n=>({n,title:'Robe '+n,brand:'',image:'data:image/jpeg;base64,/9j/4AAQ'})),seen=[{n:1,other:false,worn:true},{n:2,other:false,worn:true},{n:3,other:false,worn:false},{n:4,other:true,worn:false}]
const quota=()=>Object.assign(Error('Quota gratuit Gemini atteint.'),{status:429})

test('photos d’un compte : Muse regarde dans ses deux plafonds, et sa dépense est comptée à part',async()=>{
  const {db,rows}=base(),asked=[],ask=async q=>{asked.push(q);return {answers:seen,usd:.0004}}
  assert.deepEqual(await museLook(db,{photos},t0,{ask,key:'k'}),seen)
  assert.deepEqual(asked,[{photos,key:'k'}])
  assert.deepEqual(rows.get(museKey),{month:'2026-12',usd:.0004,n:0,rest_until:null,looks:1,looks_usd:.0004})
  // Une comparaison de la recherche produit garde le compte des regards, et l'inverse.
  await museSecond(db,question,t0+m,{ask:async()=>({match:1,sure:true,usd:.0002}),key:'k'})
  assert.deepEqual(rows.get(museKey),{month:'2026-12',usd:.0006,n:1,rest_until:null,looks:1,looks_usd:.0004})
  await museLook(db,{photos},t0+2*m,{ask,key:'k'})
  assert.deepEqual(rows.get(museKey),{month:'2026-12',usd:.001,n:1,rest_until:null,looks:2,looks_usd:.0008})
  assert.deepEqual(await museView(db,t0+2*m),{usd:.001,n:1,cap:musePace.cap,looks:2,looks_usd:.0008,looks_cap:musePace.looks})
  // Réponse illisible : payée, comptée dans la dépense, pas dans les comptes regardés, et rien n'est rendu.
  assert.equal(await museLook(db,{photos},t0+3*m,{ask:async()=>({usd:.0001}),key:'k'}),null)
  assert.equal(await museLook(db,{photos},t0+3*m,{ask:async()=>({answers:[],usd:.0001}),key:'k'}),null)
  assert.deepEqual([rows.get(museKey).usd,rows.get(museKey).looks,rows.get(museKey).looks_usd],[.0012,2,.001])
  // Sans clé : rien. Plafond des regards atteint : rien, même s'il reste de la place dans le mois. Plafond du mois : rien non plus.
  const before=asked.length
  assert.equal(await museLook(db,{photos},t0+4*m,{ask,key:''}),null)
  rows.set(museKey,{month:'2026-12',usd:musePace.looks,n:0,rest_until:null,looks:5000,looks_usd:musePace.looks})
  assert.equal(await museLook(db,{photos},t0+4*m,{ask,key:'k'}),null)
  assert.deepEqual(await museView(db,t0+4*m),{usd:musePace.looks,n:0,cap:musePace.cap,looks:5000,looks_usd:musePace.looks,looks_cap:musePace.looks,looks_full:true})
  assert.ok((await museSecond(db,question,t0+4*m,{ask:async()=>({match:1,sure:true,usd:.0002}),key:'k'})),'la recherche produit, elle, continue')
  rows.set(museKey,{month:'2026-12',usd:musePace.cap,n:9,rest_until:null,looks:3,looks_usd:.01})
  assert.equal(await museLook(db,{photos},t0+4*m,{ask,key:'k'}),null);assert.equal(asked.length,before)
  rows.set(museKey,{month:'2026-12',usd:1,n:9,rest_until:null,looks:3,looks_usd:musePace.looks-.01})
  assert.deepEqual(await museLook(db,{photos},t0+4*m,{ask,key:'k'}),seen)
  // Le mois suivant repart de zéro.
  rows.set(museKey,{month:'2026-12',usd:musePace.cap,n:9,rest_until:null,looks:5000,looks_usd:musePace.looks})
  assert.deepEqual(await museLook(db,{photos},Date.parse('2027-01-02T08:00:00Z'),{ask,key:'k'}),seen)
  assert.deepEqual(rows.get(museKey),{month:'2027-01',usd:.0004,n:0,rest_until:null,looks:1,looks_usd:.0004})
  assert.ok(musePace.looks>0&&musePace.looks<musePace.cap,'le plafond des regards tient dans celui du mois')
})

test('photos d’un compte : Muse en panne se repose, et la recherche produit attend avec elle',async()=>{
  const {db,rows}=base();let asked=0
  const fail=status=>async()=>{asked++;throw Object.assign(Error('muse_'+status),{status})},good=async()=>{asked++;return {answers:seen,usd:.0004}}
  await assert.rejects(museLook(db,{photos},t0,{ask:fail(500),key:'k'}),e=>e.status===500)
  assert.equal(rows.get(museKey).rest_until,new Date(t0+musePace.rest).toISOString())
  assert.equal(await museLook(db,{photos},t0+musePace.rest-1,{ask:good,key:'k'}),null);assert.equal(asked,1)
  assert.deepEqual(await museLook(db,{photos},t0+musePace.rest,{ask:good,key:'k'}),seen);assert.equal(rows.get(museKey).rest_until,null)
  await assert.rejects(museLook(db,{photos},t0+60*m,{ask:fail(402),key:'k'}),e=>e.status===402)
  assert.equal(rows.get(museKey).rest_until,new Date(t0+60*m+musePace.closed).toISOString());assert.equal(rows.get(museKey).looks,1)
})

test('juge des photos : Gemini d’abord ; au quota ou en panne, Muse répond ; sans Muse, l’erreur de Gemini remonte',async t=>{
  forgetFree();t.after(forgetFree)
  const {db}=base(),calls=[]
  const free=answer=>async q=>{calls.push('gemini');if(answer instanceof Error)throw answer;return answer}
  const paid=answer=>async(base,q,now)=>{calls.push('muse');assert.equal(base,db);assert.deepEqual(q,{photos});if(answer instanceof Error)throw answer;return answer}
  const other=[{n:1,other:true,worn:false}]
  // Gemini répond : Muse n'est pas appelée. Sans clé Gemini (null) non plus.
  assert.deepEqual(await closetJudge(db,t0,{free:free(seen),paid:paid(other)})({photos}),seen)
  assert.equal(await closetJudge(db,t0,{free:free(null),paid:paid(other)})({photos}),null)
  assert.deepEqual(calls.splice(0),['gemini','gemini'])
  // Google en panne (503) : Muse répond, et Gemini est redemandé au compte suivant.
  assert.deepEqual(await closetJudge(db,t0,{free:free(Object.assign(Error('panne'),{status:503})),paid:paid(other)})({photos}),other)
  assert.deepEqual(await closetJudge(db,t0+m,{free:free(seen),paid:paid(other)})({photos}),seen)
  assert.deepEqual(calls.splice(0),['gemini','muse','gemini'])
  // Réponse illisible (422) ou clé refusée : ce n'est pas un quota, Muse n'est pas appelée.
  for(const status of [422,400,undefined])await assert.rejects(closetJudge(db,t0+m,{free:free(Object.assign(Error('x'),{status})),paid:paid(other)})({photos}),e=>e.message==='x')
  assert.deepEqual(calls.splice(0),['gemini','gemini','gemini'])
  // Quota atteint : Muse répond, puis elle est interrogée directement pendant un quart d'heure, sans redemander Gemini.
  assert.deepEqual(await closetJudge(db,t0+2*m,{free:free(quota()),paid:paid(other)})({photos}),other)
  assert.deepEqual(await closetJudge(db,t0+2*m+musePace.skip-1,{free:free(seen),paid:paid(other)})({photos}),other)
  assert.deepEqual(calls.splice(0),['gemini','muse','muse']);assert.equal(musePace.skip,15*m)
  // Pendant ce quart d'heure, Muse au plafond (null) ou en panne : c'est « quota atteint » qui remonte, l'appelant attend comme avant.
  await assert.rejects(closetJudge(db,t0+3*m,{free:free(seen),paid:paid(null)})({photos}),e=>e.status===429)
  await assert.rejects(closetJudge(db,t0+3*m,{free:free(seen),paid:paid(Object.assign(Error('muse_500'),{status:500}))})({photos}),e=>e.status===429)
  assert.deepEqual(calls.splice(0),['muse','muse'])
  // Le quart d'heure passé, Gemini est redemandé ; toujours au quota et Muse muette : son erreur remonte.
  assert.deepEqual(await closetJudge(db,t0+2*m+musePace.skip,{free:free(seen),paid:paid(other)})({photos}),seen)
  await assert.rejects(closetJudge(db,t0+40*m,{free:free(Object.assign(Error('panne'),{status:503})),paid:paid(null)})({photos}),e=>e.status===503)
  assert.deepEqual(calls.splice(0),['gemini','gemini','muse'])
})

test('Muse : la question sur les photos part chez Vercel avec la clé, et sa réponse est lue comme celle de Gemini',async()=>{
  let sent=null
  const reply=(content,finish='stop')=>new Response(JSON.stringify({choices:[{finish_reason:finish,message:{content}}],usage:{cost:.0004}}),{status:200,headers:{'content-type':'application/json'}})
  const fetcher=answer=>async(url,init)=>{sent={url,headers:init.headers,body:JSON.parse(init.body)};return answer}
  const good=JSON.stringify({photos:[{n:2,other:true,worn:false},{n:1,other:false,worn:true},{n:9,other:true,worn:true}]})
  assert.deepEqual(await museCloset({photos:photos.slice(0,2),key:'k',fetcher:fetcher(reply(good))}),{answers:[{n:1,other:false,worn:true},{n:2,other:true,worn:false}],usd:.0004})
  assert.deepEqual([sent.url,sent.headers.Authorization,sent.body.model,sent.body.response_format.json_schema.schema],['https://ai-gateway.vercel.sh/v1/chat/completions','Bearer k',museModel,closetSchema])
  const content=sent.body.messages[0].content
  assert.equal(content[0].text,closetPrompt);assert.match(content[1].text,/^Photo 1 — « Robe 1 », marque : aucune :$/)
  assert.deepEqual(content[2],{type:'image_url',image_url:{url:photos[0].image}});assert.equal(content.length,5)
  // Réponse coupée ou illisible : payée, rien à lire. Refus de Vercel : une erreur avec son code. Sans clé ou sans photo : rien n'est envoyé.
  assert.deepEqual(await museCloset({photos,key:'k',fetcher:fetcher(reply(good,'length'))}),{usd:.0004})
  assert.deepEqual(await museCloset({photos,key:'k',fetcher:fetcher(reply('pas du json'))}),{usd:.0004})
  await assert.rejects(museCloset({photos,key:'k',fetcher:fetcher(new Response(JSON.stringify({error:{type:'insufficient_funds'}}),{status:402}))}),e=>e.status===402&&e.message==='muse_insufficient_funds')
  sent=null
  assert.equal(await museCloset({photos,key:'',fetcher:fetcher(reply(good))}),null);assert.equal(await museCloset({photos:[],key:'k',fetcher:fetcher(reply(good))}),null);assert.equal(sent,null)
})

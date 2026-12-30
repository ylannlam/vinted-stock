import test from 'node:test'
import assert from 'node:assert/strict'
import {claudeModel,claudeSoldListing,writeSoldListing} from './listing-claude.js'

const sold={title:'Lampe champignon',description:'20 cm',facts:['Hauteur : 20 cm'],avoid:['Lampe ronde']}
const copy={title:'Veilleuse ronde',description:'Douce lumière.'}
const said=(value=copy,stop='end_turn')=>new Response(JSON.stringify({stop_reason:stop,content:[{type:'thinking',thinking:''},{type:'text',text:JSON.stringify(value)}],usage:{input_tokens:9,output_tokens:9}}))
const no=(status,type)=>new Response(JSON.stringify({error:{type,message:'non'}}),{status})

test('Claude écrit l’annonce : titres interdits et mesures transmis, consignes séparées de l’annonce, clé seulement dans l’en-tête',async()=>{
  const calls=[];assert.deepEqual(await claudeSoldListing(sold,{key:'secret',fetcher:async(...a)=>{calls.push(a);return said()}}),copy)
  const [url,{headers,body}]=calls[0],asked=JSON.parse(body),facts=JSON.parse(asked.messages[0].content)
  assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(headers['x-api-key'],'secret');assert.ok(!body.includes('secret'))
  assert.equal(asked.model,claudeModel);assert.deepEqual(asked.output_config.format.schema.required,['title','description'])
  assert.deepEqual(facts.titres_interdits,['Lampe champignon','Lampe ronde']);assert.deepEqual(facts.a_reprendre,['Hauteur : 20 cm'])
  assert.match(asked.system,/N’invente aucun fait/);assert.ok(!asked.system.includes('Lampe champignon'))
  assert.equal(await claudeSoldListing(sold,{key:'',fetcher:async()=>assert.fail('pas de clé, pas de demande')}),null)
})
test('Claude : une panne passagère est réessayée une fois, un crédit épuisé jamais ; une réponse coupée ne sert pas',async()=>{
  let n=0;const wait=async()=>{}
  assert.deepEqual(await claudeSoldListing(sold,{key:'k',wait,fetcher:async()=>n++?said():no(529,'overloaded_error')}),copy);assert.equal(n,2)
  n=0;await assert.rejects(claudeSoldListing(sold,{key:'k',wait,fetcher:async()=>{n++;return no(503,'api_error')}}),e=>e.status===503);assert.equal(n,2)
  for(const [status,type] of [[400,'invalid_request_error'],[401,'authentication_error'],[402,'billing_error'],[429,'rate_limit_error']]){
    n=0;await assert.rejects(claudeSoldListing(sold,{key:'k',wait,fetcher:async()=>{n++;return no(status,type)}}),e=>e.status===status&&e.reason===type);assert.equal(n,1)
  }
  for(const stop of ['max_tokens','refusal','schema_enforcement_failed'])await assert.rejects(claudeSoldListing(sold,{key:'k',fetcher:async()=>said(copy,stop)}),e=>e.reason===stop)
})
test('Claude d’abord ; sans clé, sans crédit ou en panne, Gemini prend le relais',async()=>{
  const gemini=async()=>({title:'Gemini',description:'relais'})
  assert.deepEqual(await writeSoldListing(sold,{claude:async()=>copy,gemini:async()=>assert.fail('Gemini pas demandé')}),copy)
  assert.equal((await writeSoldListing(sold,{claude:async()=>null,gemini})).title,'Gemini')
  assert.equal((await writeSoldListing(sold,{claude:async()=>{throw Object.assign(Error(),{status:400})},gemini})).title,'Gemini')
  await assert.rejects(writeSoldListing(sold,{claude:async()=>{throw Error()},gemini:async()=>{throw Object.assign(Error('quota'),{status:429})}}),e=>e.status===429)
})
test('Claude : chaque réponse payée est comptée, même refusée ; une panne ne coûte rien',async()=>{
  let usd=0;const spent=n=>{usd+=n}
  await claudeSoldListing(sold,{key:'k',spent,fetcher:async()=>said()});assert.equal(usd,(9*4+9*20)/1e6)
  await assert.rejects(claudeSoldListing(sold,{key:'k',spent,fetcher:async()=>said(copy,'max_tokens')}));assert.equal(usd,2*(9*4+9*20)/1e6)
  await assert.rejects(claudeSoldListing(sold,{key:'k',spent,fetcher:async()=>no(400,'invalid_request_error')}));assert.equal(usd,2*(9*4+9*20)/1e6)
  let given;await writeSoldListing(sold,{spent,claude:async(_s,o)=>{given=o.spent;return copy}});assert.equal(given,spent)
})

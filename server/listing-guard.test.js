import test from 'node:test'
import assert from 'node:assert/strict'
import {hiddenCases,unmaskCase} from './listing-guard.js'
import {remote} from './scalency-api.js'

const page={settings:{enabled:true,max_per_day:5,max_per_account_day:1,forge_accounts:{secret:true}},counts:{to_validate:2},data:[
  {id:31,status:'to_validate',account:'lea',reason:'hidden',reason_label:'motif non précisé',item_id:'11310213099',title:'  Robe   noire ',note:'Masquée par Vinted.',created_at:'2026-12-25T11:40:14.411Z',updated_at:'2026-12-25T15:16:09.964Z'},
  {id:'32',status:'to_validate',item_id:'1'},{id:33,status:'done',item_id:'pas un numéro'},{id:34,status:'failed',account:'lea',item_id:11300000001,title:'x'.repeat(500),note:null,created_at:'jamais'}]}

test('lecture : seuls les cas démasquables sont gardés, textes bornés, réglages privés non renvoyés',async()=>{
  const asked=[],result=await hiddenCases(async(...a)=>{asked.push(a);return page},Date.parse('2026-12-25T16:00:00Z'))
  assert.deepEqual(asked,[['listing-guard']])
  assert.deepEqual(result.cases.map(c=>c.id),[31,34],'cas sans numéro entier ou sans annonce écartés')
  assert.deepEqual(result.cases[0],{id:31,status:'to_validate',account:'lea',item:'11310213099',title:'Robe noire',reason:'motif non précisé',note:'Masquée par Vinted.',created:'2026-12-25T11:40:14.411Z',updated:'2026-12-25T15:16:09.964Z'})
  assert.deepEqual([result.cases[1].item,result.cases[1].title.length,result.cases[1].note,result.cases[1].created],['11300000001',200,'',null])
  assert.deepEqual(result.limits,{day:5,account:1});assert.equal(result.watching,true);assert.equal(result.checkedAt,'2026-12-25T16:00:00.000Z')
  assert.doesNotMatch(JSON.stringify(result),/secret|forge/)
  assert.deepEqual((await hiddenCases(async()=>({}))).cases,[],'réponse vide : liste vide, pas d’erreur')
})
test('démasquer : un numéro de cas valide, une seule demande POST, jamais d’autre route',async()=>{
  const sent=[],send=async(...a)=>{sent.push(a);return {status:'queued',case:{id:31,status:'new'},message:'Demande en file.'}}
  assert.deepEqual(await unmaskCase({id:'31'},send),{id:31,status:'new',message:'Demande en file.'})
  assert.deepEqual(sent,[['listing-guard/31/unmask',{method:'POST',body:{}}]])
  for(const id of [undefined,'',0,-3,1.5,'31/ignore','../items/1','31?x=1'])await assert.rejects(unmaskCase({id},send),/inconnue/,String(id))
  assert.equal(sent.length,1,'aucune demande pour un numéro refusé')
})
test('Scalency ne répond pas : la demande n’est jamais rejouée, et le refus de Scalency est transmis tel quel',async()=>{
  process.env.SCALENCY_API_KEY='clé-de-test'
  let calls=0
  const down=async()=>{calls++;throw new TypeError('fetch failed')}
  await assert.rejects(unmaskCase({id:31},(path,options)=>remote(path,{...options,fetcher:down})),/peut-être été prise en compte/)
  assert.equal(calls,1)
  const refused=async()=>new Response(JSON.stringify({error:{code:'limite',message:'Limite du jour atteinte pour ce compte.'}}),{status:409})
  await assert.rejects(unmaskCase({id:31},(path,options)=>remote(path,{...options,fetcher:refused})),e=>e.status===409&&/Limite du jour/.test(e.message))
})

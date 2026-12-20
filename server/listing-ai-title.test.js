import test from 'node:test'
import assert from 'node:assert/strict'
import {quotaRenewal,titleAiStatus,writeAiTitle} from './listing-ai-title.js'
import {generateListingText} from './listing-studio-core.js'
import {listingColors} from '../src/lib/scalencyQuick.js'

const now=Date.parse('2026-12-20T19:00:00Z'),day='[{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}]'
const minute='[{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]},{"retryDelay":"7s"}]}}]'
const answer=(title,color='Vert')=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title,color})}}]})
const good=['Robe de soirée longue','vert sapin','à col en V croisé','et fleurs 3D']
function setup(replies){
  const rows=new Map(),sent=[],waits=[]
  const db={from:()=>({select:()=>({eq:(k,id)=>({maybeSingle:async()=>({data:rows.has(id)?{value:rows.get(id)}:null,error:null})})}),upsert:async r=>{rows.set(r.id,r.value);return {error:null}}})}
  const ask=(at=now,extra={})=>writeAiTitle(db,{facts:{title:'Robe plissée vert olive',color:'Vert sapin',link:'V Neck Dress'},fields:{size_text:'L'},draft:'Robe plissée vert sapin taille L',key:'k',now:()=>at,
    wait:async ms=>{waits.push(ms)},loadCover:async()=>'data:image/webp;base64,QQ==',fetcher:async(url,request)=>{sent.push(JSON.parse(request.body));const r=replies.shift();return typeof r==='function'?r():r},...extra})
  return {db,rows,sent,waits,ask}
}
const refuse=(status,text='')=>()=>new Response(text,{status})

test('l’IA écrit le titre avec la photo, la fiche et le titre du site',async()=>{
  const t=setup([answer(good)]),r=await t.ask()
  assert.equal(r.title,'Robe de soirée longue vert sapin à col en V croisé et fleurs 3D taille L');assert.equal(r.color.title,'Vert')
  const [text,image]=t.sent[0].messages[0].content
  assert.match(text.text,/Robe plissée vert olive/);assert.match(text.text,/départ : "Robe plissée vert sapin"/);assert.equal(image.type,'image_url')
  assert.deepEqual(await titleAiStatus(t.db,{key:'k',now}),{paused:null})
})

test('quota du jour atteint : second modèle, puis le site ; plus aucun appel jusqu’au renouvellement, puis l’IA reprend',async()=>{
  const t=setup([refuse(429,day),answer(good),refuse(429,day),answer(good)])
  assert.ok((await t.ask()).title);assert.equal((await titleAiStatus(t.db,{key:'k',now})).paused,null)
  assert.deepEqual(await t.ask(),{failed:'quota'})
  const {paused}=await titleAiStatus(t.db,{key:'k',now})
  assert.equal(paused.reason,'quota');assert.equal(paused.until,'2026-12-21T08:00:00.000Z','minuit en Californie, 9 h à Paris')
  assert.deepEqual(await t.ask(now+3600000),{failed:'quota'});assert.equal(t.sent.length,3,'pas d’appel inutile')
  assert.equal((await titleAiStatus(t.db,{key:'k',now:now+14*3600000})).paused,null)
  assert.ok((await t.ask(now+14*3600000)).title)
})

test('trop de demandes dans la minute : on attend un instant, sans alerte',async()=>{
  const t=setup([refuse(429,minute),answer(good)])
  assert.ok((await t.ask()).title);assert.deepEqual(t.waits,[7000]);assert.equal(t.rows.size,0)
})

test('panne, réponse illisible ou titre plus pauvre : le titre du site est gardé, jamais d’erreur',async()=>{
  assert.deepEqual(await setup([refuse(503),refuse(503),refuse(503),refuse(503)]).ask(),{failed:'network'})
  assert.deepEqual(await setup([answer(['Robe'])]).ask(),{failed:'answer'})
  assert.deepEqual(await setup([()=>{throw Error('coupé')}]).ask(),{failed:'answer'})
  assert.deepEqual(await setup([]).ask(now,{loadCover:async()=>{throw Error('photo')}}),{failed:'photo'})
  assert.deepEqual(await setup([]).ask(now,{key:''}),{failed:'off'})
  const refused=setup([refuse(403),refuse(403)]);assert.deepEqual(await refused.ask(),{failed:'key'})
  assert.equal((await titleAiStatus(refused.db,{key:'k',now})).paused.reason,'key')
})

test('le titre de l’IA passe dans l’annonce et reste remplaçable par le site',()=>{
  const r=generateListingText({fields:{title:'',size_text:'L'}},[],[],listingColors,{quick:true,title:'Robe longue verte à sequins taille L',shein:{title:'Robe verte',color:'Vert',size:'L',details:[]}})
  assert.equal(r.title,'Robe longue verte à sequins taille L');assert.equal(r.writing.title,r.title);assert.match(r.description,/#sequins/)
})

test('le renouvellement suit l’heure de Californie, été comme hiver',()=>{
  assert.equal(new Date(quotaRenewal(Date.parse('2026-07-01T12:00:00Z'))).toISOString(),'2026-07-02T07:00:00.000Z')
  assert.equal(new Date(quotaRenewal(Date.parse('2026-12-21T07:59:59Z'))).toISOString(),'2026-12-21T08:00:00.000Z')
})

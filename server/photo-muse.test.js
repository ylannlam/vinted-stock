import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {museKey,musePace,museSecond,museView} from './photo-muse.js'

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

import test from 'node:test'
import assert from 'node:assert/strict'
import {forgetPageSizes,readAll,readParts} from './paged-read.js'

function source(total,{ms=0,failAt}={}){
  const state={calls:0,active:0,peak:0,steps:0}
  const rows=Array.from({length:total},(_,i)=>i)
  state.query=()=>({async range(from,to){
    state.calls++
    if(!state.active)state.steps++
    state.peak=Math.max(state.peak,++state.active)
    await new Promise(r=>setTimeout(r,ms+Math.random()*4))
    state.active--
    if(from===failAt)return {data:null,error:{code:'boom'}}
    if(from&&from>=total)return {data:null,error:{code:'PGRST103'}}
    return {data:rows.slice(from,to+1),error:null}
  }})
  state.rows=rows
  return state
}
test('une longue liste revient entière et dans l’ordre, quelle que soit sa taille',async()=>{
  for(const total of [0,1,249,250,251,999,1000,1001,2500,2501,4100]){
    const s=source(total)
    assert.deepEqual(await readAll(s.query),s.rows,String(total))
  }
})
test('les pages suivantes partent ensemble ; une liste courte ne coûte qu’une lecture',async()=>{
  const long=source(2400,{ms:15})
  await readAll(long.query)
  assert.equal(long.steps,3)
  const short=source(40);await readAll(short.query);assert.equal(short.calls,1)
})
test('une page en erreur fait échouer la lecture au lieu de renvoyer une liste incomplète',async()=>{
  await assert.rejects(readAll(source(2000,{failAt:500}).query),e=>e.code==='boom')
})
test('les parties d’une longue sélection reviennent dans l’ordre',async()=>{
  const ids=Array.from({length:160},(_,i)=>i)
  const parts=await readParts(ids,async part=>{await new Promise(r=>setTimeout(r,Math.random()*5));return part})
  assert.deepEqual(parts.map(p=>p.length),[75,75,10]);assert.deepEqual(parts.flat(),ids)
})

// Même liste lue plusieurs fois : la source a un nom, comme une vraie demande à la base, et sa taille peut changer.
function named(name,total,ms=8){
  const s={calls:0,active:0,steps:0,total}
  s.query=()=>({url:{href:name},async range(from,to){
    s.calls++;if(!s.active)s.steps++;s.active++
    await new Promise(r=>setTimeout(r,ms));s.active--
    if(from&&from>=s.total)return {data:null,error:{code:'PGRST103'}}
    return {data:Array.from({length:Math.max(0,Math.min(to+1,s.total)-from)},(_,i)=>from+i),error:null}
  }})
  s.read=async()=>{Object.assign(s,{calls:0,steps:0});return readAll(s.query)}
  s.rows=()=>Array.from({length:s.total},(_,i)=>i)
  return s
}
test('25/12/2026 : à la deuxième lecture d’une liste, ses pages partent d’un seul coup, sans page demandée dans le vide',async()=>{
  forgetPageSizes()
  const s=named('catalogue',1100)
  assert.deepEqual(await s.read(),s.rows());assert.equal(s.steps,3,'première fois : 1 page, puis 3, puis 6');assert.equal(s.calls,10)
  assert.deepEqual(await s.read(),s.rows());assert.equal(s.steps,1,'un seul aller-retour');assert.equal(s.calls,5,'5 pages au lieu de 10')
  s.total=1700;assert.deepEqual(await s.read(),s.rows(),'la liste a grandi : la suite est lue')
  s.total=300;assert.deepEqual(await s.read(),s.rows(),'la liste a fondu : rien en trop')
  assert.deepEqual(await s.read(),s.rows());assert.equal(s.calls,2)
  s.total=500;assert.deepEqual(await s.read(),s.rows(),'pile deux pages pleines')
  assert.deepEqual(await s.read(),s.rows());assert.equal(s.calls,3,'deux pages pleines et une vide qui confirme la fin')
  const other=named('autre',1100);await other.read();assert.equal(other.steps,3,'une autre liste ne profite pas de cette taille')
})

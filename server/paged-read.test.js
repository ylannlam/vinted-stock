import test from 'node:test'
import assert from 'node:assert/strict'
import {readAll,readParts} from './paged-read.js'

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

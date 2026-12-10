import test from 'node:test'
import assert from 'node:assert/strict'
import {resetUnfinished} from './reset-unfinished.js'

test('la remise à zéro ne supprime que des brouillons jamais envoyés, du bon propriétaire et de la bonne version',async()=>{
  const calls=[]
  const db={from(table){
    const q={table,ops:[]};calls.push(q)
    const chain=new Proxy({},{get(_,name){
      if(name==='then')return (ok,ko)=>Promise.resolve({data:[{id:'x'}],error:null}).then(ok,ko)
      return (...args)=>{q.ops.push([name,...args]);return chain}
    }})
    return chain
  }}
  const id='11111111-1111-4111-8111-111111111111'
  const result=await resetUnfinished(db,{id:'owner-1'},{drafts:[{id,version:3}],accounts:[]})
  assert.deepEqual(result,{removedDrafts:1,removedTasks:0})
  const ops=calls[0].ops.map(o=>o.slice(0,3).join(':'))
  for(const expected of ['delete','eq:id:'+id,'eq:owner_id:owner-1','eq:version:3','eq:state:draft','is:vinted_id:','is:dotb_item_id:','is:inflight:','is:publication_task_id:','is:payload->>scalency_job_id:'])
    assert.ok(ops.includes(expected),expected)
  await assert.rejects(resetUnfinished(db,{id:'owner-1'},{drafts:[{id:'pas-un-id',version:1}]}),/invalide/)
})

test('le prix conseillé applique le coefficient au prix d’achat quand la grille n’a pas de palier',async()=>{
  const {gridPrice}=await import('../src/lib/library.js')
  assert.equal(gridPrice(14.93,{tiers:[],above:2.5}),37)
  assert.equal(gridPrice(14.93,{tiers:[{max:20,price:30}],above:2.5}),30)
  assert.equal(gridPrice(14.93,{tiers:[],above:null}),null)
})

test('les fiches bloquées « attention » ne sont retirées que pour leur propriétaire et leur version',async()=>{
  const calls=[]
  const db={from(table){
    const q={table,ops:[]};calls.push(q)
    const chain=new Proxy({},{get(_,name){
      if(name==='then')return (ok,ko)=>Promise.resolve({data:[{id:'x'}],error:null}).then(ok,ko)
      return (...args)=>{q.ops.push([name,...args]);return chain}
    }})
    return chain
  }}
  const id='22222222-2222-4222-8222-222222222222'
  const result=await resetUnfinished(db,{id:'owner-1'},{stuck:[{id,version:5}]})
  assert.deepEqual(result,{removedDrafts:0,removedTasks:0,removedStuck:1})
  const ops=calls[0].ops.map(o=>o.slice(0,3).join(':'))
  for(const want of ['delete','eq:id:'+id,'eq:owner_id:owner-1','eq:version:5','eq:state:attention'])assert.ok(ops.includes(want),want)
  await assert.rejects(resetUnfinished(db,{id:'o'},{stuck:[{id:'pas-un-id',version:1}]}),/Sélection invalide/)
})

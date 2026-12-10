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

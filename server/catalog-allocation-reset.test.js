import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {resetPendingAllocations} from '../scripts/reset-pending-allocations.mjs'

test('la remise à zéro clôture uniquement les anciens lots en attente et supporte un rejeu',async()=>{
  const rows=new Map(Object.entries({
    'shein-allocation:ancien':{status:'pending',quantity:5,result:{assigned:1,missing:4},attempt:'hier'},
    'shein-allocation:fini':{status:'completed',quantity:2},
    'shein-allocation:nouveau':{status:'allocating',mode:'catalog',quantity:3}
  }))
  let outstanding=2
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),id=q.get('id')?.slice(3)
    const body=init.body?JSON.parse(init.body):null
    if(table==='shein_preparation_goals'){
      if(init.method==='PATCH'){assert.equal(q.get('outstanding'),'eq.2');outstanding=body.outstanding;return Response.json([{account:'A'}])}
      return Response.json(outstanding?[{account:'A',outstanding}]:[])
    }
    assert.equal(table,'scalency_settings')
    if(init.method==='POST'){rows.set(body.id,body.value);return new Response(null,{status:201})}
    if(init.method==='PATCH'){
      assert.equal(id,'shein-allocation:ancien');assert.equal(q.get('value->>attempt'),'eq.hier')
      rows.set(id,body.value);return new Response(null,{status:204})
    }
    if(q.get('id')?.startsWith('eq.'))return Response.json(rows.has(id)?{value:rows.get(id)}:null)
    const matches=[...rows].filter(([,v])=>q.has('value->>cancelled_by')?v.cancelled_by:v.status==='pending'&&!v.mode)
    return Response.json(matches.map(([id,value])=>({id,value})))
  }}})
  const expected={lots:1,places:4,legacyPlaces:2}
  assert.deepEqual(await resetPendingAllocations(db),expected)
  assert.deepEqual(await resetPendingAllocations(db),expected)
  assert.equal(rows.get('shein-allocation:fini').status,'completed')
  assert.equal(rows.get('shein-allocation:nouveau').status,'allocating')
  assert.equal(rows.get('shein-allocation:ancien').result.assigned,1)
})

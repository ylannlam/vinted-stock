import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {accountDay,dayInputs,todayInParis} from './preparation-day.js'
import {replacementId} from './preparation-eligibility.js'

test('le quota compte les attributions existantes et ne double pas une tâche devenue brouillon',async()=>{
  const now=new Date().toISOString(),day=todayInParis(),account='test-account'
  const id=n=>'11111111-2222-4333-8444-'+String(n).padStart(12,'0')
  function product(n){
    return {id:id(n),supplier_id:String(n),supplier_sku:'SZ'+n,color:'Bleu',category:'robe',title:'Robe bleue',
      collection_status:'completed',price_scope:'product',last_checked_at:now,
      sizes:[{size:'L',price:21,availability:'available',currency:'EUR',price_observed_at:now}]}
  }
  const products=[1,2,3,4,5].map(product)
  products[1].last_checked_at=products[1].sizes[0].price_observed_at='2020-01-01T00:00:00Z'
  products[3].sizes[0].price_record={first:1000,at:now}
  function task(n){
    return {id:id(100+n),account,product_id:id(n),sku:'SZ'+n,size_label:'L'}
  }
  const tasks=[task(1),task(2),{...task(3),size_label:''},task(4),task(5),task(6)]
  const drafts=[{...task(5),price:45},{id:id(200),account},{id:id(201),product_id:id(4),account,stock_item_id:'physical-item'},
    {...task(4),id:id(202),price:45}]
  const inside=v=>(v||'').slice(4,-1).split(',')
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop()
    if(table==='shein_preparations'){
      assert.ok(q.get('select').split(',').includes('id'))
      return Response.json(q.has('id')?tasks.filter(t=>inside(q.get('id')).includes(t.id)):tasks)
    }
    if(table==='listing_drafts')return Response.json(q.has('id')?drafts.filter(d=>inside(q.get('id')).includes(d.id)):drafts)
    if(table==='shein_preparation_uploads')return Response.json(inside(q.get('task_id')).includes(id(104))?[{task_id:id(104)}]:[])
    if(table==='scalency_settings'){
      const key=q.get('id')||''
      if(key.startsWith('eq.'))return Response.json(null)
      if(key.includes('supplier-catalog-entry:'))return Response.json(products.map(p=>({id:'supplier-catalog-entry:product:'+p.supplier_id})))
      if(key.includes('listing-size:'))return Response.json([{id:'listing-size:'+account,value:{size:'L'}}])
      return Response.json([])
    }
    if(table==='catalog_settings')return Response.json(null)
    if(table==='catalog_products'||table==='scalency_product_library'||table==='catalog_product_summary'){
      return Response.json(products.filter(p=>q.has('id')?inside(q.get('id')).includes(p.id):inside(q.get('supplier_id')).includes(p.supplier_id)))
    }
    if(table==='scalency_daily_capacity')return Response.json({day,remaining:12,day_limit:12})
    assert.ok(['catalog_observations','catalog_sku_links','shein_preparation_goals','catalog_product_meta'].includes(table),table)
    return Response.json([])
  }}})
  const inputs=await dayInputs(db,day,account)
  const plan=await accountDay(db,inputs,account)
  // task(6) has no catalogue sheet: the sheet refuses it, so the counter no longer counts it either.
  assert.equal(plan.pending,4)
  assert.equal(plan.drafts,4)
  assert.equal(plan.needed,4)
  tasks.push({...task(3),id:replacementId(tasks[2].id)})
  const restored=await accountDay(db,await dayInputs(db,day,account),account)
  assert.equal(restored.pending,4)
  assert.equal(restored.needed,4)
})

test('un vêtement réparti depuis les Concurrents, qui attend ses photos, garde sa place du jour',async()=>{
  const day=todayInParis(),account='acc',at=n=>new Date(Date.now()+n*86400000).toISOString(),plan=(n,more={})=>({id:'p'+n,plan:{account,at:at(0),...more}})
  // Pour aujourd'hui, en retard, pour dans trois jours, arrêté, sur un autre compte.
  const planned=[plan(1),plan(2,{at:at(-1)}),plan(3,{at:at(3)}),plan(4,{stopped:'Refusé'}),plan(5,{account:'autre'})]
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async url=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop()
    return Response.json(table==='listing_drafts'&&(q.get('select')||'').includes('plan:')?planned:[])
  }}})
  const capacity={rpc:async()=>({data:{day,remaining:10,day_limit:10},error:null})},inputs=await dayInputs(db,day)
  assert.equal((await accountDay(capacity,inputs,account)).needed,8);assert.equal((await accountDay(capacity,inputs,'autre')).needed,9)
  assert.equal((await accountDay(capacity,await dayInputs(db,day,account),account)).needed,8)
})

test('un brouillon en erreur ne couvre plus une place du jour et le détail est rendu',async()=>{
  const day=todayInParis(),account='acc'
  const input={day,counts:{acc:2},draftCounts:new Map([['acc',1]]),draftDetail:new Map([['acc',{ready:1,todo:0,error:2,owners:{me:1,other:2}}]]),
    orders:[{id:'shein-allocation:lot-1',value:{account,day,sequence:1,status:'completed',size:'M',attempt:'t',result:{quantity:10,assigned:3,missing:7,skipped:{size:7},reasons:{}}}}],sizes:new Map()}
  const db={rpc:async()=>({data:{day,remaining:10,day_limit:10},error:null})}
  const plan=await accountDay(db,input,account,'me')
  assert.equal(plan.needed,7)
  assert.deepEqual([plan.drafts_ready,plan.drafts_error,plan.drafts_others],[1,2,2])
  assert.equal(plan.shortage.length,1)
  assert.deepEqual([plan.shortage[0].lot,plan.shortage[0].missing,plan.shortage[0].quantity],['lot-1',7,10])
})

test('une rédaction interrompue ne couvre plus une place du jour : après 210 s pour une préparation, 10 minutes pour l’atelier',async()=>{
  const day=todayInParis(),account='acc',ago=seconds=>new Date(Date.now()-seconds*1000).toISOString()
  const id=n=>'11111111-2222-4333-8444-'+String(n).padStart(12,'0'),inside=v=>(v||'').slice(4,-1).split(',')
  const drafts=[
    {id:id(1),account,batch_status:'running',batch_started:ago(5)},   // preparation, still being written
    {id:id(2),account,batch_status:'running',batch_started:ago(400)}, // preparation, cut short
    {id:id(3),account,batch_status:'running',batch_started:ago(400)}, // atelier, may still be filling
    {id:id(4),account,batch_status:'running',batch_started:ago(700)}, // atelier, cut short
    {id:id(5),account,batch_status:'running'},                        // no start time: cut short
    {id:id(6),account,batch_status:'review'},{id:id(7),account,batch_status:'error'}]
  const prepared=[id(1),id(2)],asked=[]
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async url=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop()
    if(table==='listing_drafts'&&q.has('fields->drop->>plan'))return Response.json([])
    if(table==='listing_drafts'){assert.match(q.get('select'),/batch_started:payload->batch->>started/);return Response.json(drafts)}
    if(table==='shein_preparations'&&q.has('id')){asked.push(inside(q.get('id')));return Response.json(prepared.filter(p=>inside(q.get('id')).includes(p)).map(p=>({id:p})))}
    return Response.json([])
  }}})
  const inputs=await dayInputs(db,day,account)
  assert.deepEqual(inputs.draftDetail.get(account),{ready:0,todo:3,error:4,owners:{}})
  assert.equal(inputs.draftCounts.get(account),3)
  // One extra read, and only for the drafts "running" past 210 s.
  assert.deepEqual(asked,[[id(2),id(3),id(4),id(5)]])
  const plan=await accountDay({rpc:async()=>({data:{day,remaining:10,day_limit:10},error:null})},inputs,account)
  assert.deepEqual([plan.drafts,plan.drafts_error,plan.needed],[3,4,7])
})

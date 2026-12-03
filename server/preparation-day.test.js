import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {accountDay,dayInputs,todayInParis} from './preparation-day.js'
import {replacementId} from './preparation-eligibility.js'

test('le quota compte seulement les tâches fournisseur éligibles et ne double pas une tâche devenue brouillon',async()=>{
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
  assert.equal(plan.pending,1)
  assert.equal(plan.drafts,3)
  assert.equal(plan.blocked,5)
  assert.equal(plan.held,3)
  assert.equal(plan.checking,1)
  assert.equal(plan.needed,5)
  assert.deepEqual(inputs.blockedTasks.get(account),[id(103),id(106)])
  // The original selection recovers once SHEIN returns its size. Its assigned replacement owns the place.
  products.push(product(7))
  tasks[2].size_label='L'
  tasks.push({...task(7),id:replacementId(tasks[2].id)})
  const restored=await accountDay(db,await dayInputs(db,day,account),account)
  assert.equal(restored.pending,2)
  assert.equal(restored.blocked,4)
  assert.equal(restored.held,3)
  assert.equal(restored.needed,4)
  products[1].last_checked_at=products[1].sizes[0].price_observed_at=now
  products[1].sizes[0].price_record={first:1000,at:now}
  const confirmed=await dayInputs(db,day,account)
  const final=await accountDay(db,confirmed,account)
  assert.equal(final.checking,0)
  assert.equal(final.held,2)
  assert.equal(final.needed,5)
  assert.deepEqual(confirmed.blockedTasks.get(account),[id(102),id(106)])
})

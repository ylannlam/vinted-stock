import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {distribute,allocatePreparations,allocationPool,dailyGoals,distributeToday} from './preparation-allocation.js'
import {preparationList} from './shein-preparations.js'
import {variantForSize,measuresForSize} from '../src/lib/library.js'
import {syncDraftMeasures} from '../src/lib/vintedSeo.js'

import {parisDay} from '../src/lib/publications.js'

const now=new Date().toISOString()
const makeProduct=n=>({id:'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SZ'+n,color:'Noir',sold:true,sizes:[{size:'40/42 (L)',availability:'available',price:18,currency:'EUR',price_observed_at:now}],collection_status:'completed',created_at:now,last_checked_at:now})

test('la ligne SHEIN et le guide se complètent pour la variante choisie, même après édition',()=>{
 const p={sizes:[{size:'40/42 (L)',measures:[{name:'Buste',value:'98cm'}]},{size:'36 (S)',measures:[{name:'Buste',value:'80 cm'}]}],
   details:[{name:'Mesures du vêtement',value:'cm'},{name:'Taille (FR) · Taille · Longueur',value:'40/42 · L · 137 cm'},{name:'Taille (FR) · Taille · Longueur',value:'36 · S · 126'}]}
 assert.equal(variantForSize(p,'L / 40 / 12'),p.sizes[0])
 assert.deepEqual(measuresForSize(p,'L / 40 / 12'),[{name:'Buste',value:'98 cm'},{name:'Longueur',value:'137 cm'}])
 assert.equal(variantForSize(p,'UK 40/42'),null)
 const both={...p,details:[...p.details,{name:'Mesures corps',value:'cm'},{name:'Taille · Hanches',value:'L · 101'}]}
 assert.deepEqual(measuresForSize(both,'L'),measuresForSize(p,'L'))
 const copy={description:'Texte écrit à la main.\n\n#robe #chic #femme #soirée'}
 const update=(fields,size)=>({...fields,...syncDraftMeasures(fields,{size,measures:measuresForSize(p,size)})})
 const first=update(copy,'L'),same=update(first,'L'),small=update(same,'S')
 assert.equal(same.description,first.description)
 assert.match(first.description,/Buste : 98 cm/);assert.match(first.description,/Longueur : 137 cm/)
 assert.match(small.description,/Buste : 80 cm/);assert.doesNotMatch(small.description,/98 cm|137 cm/)
 assert.doesNotMatch(update(small,'XS').description,/Mesures|\d+ cm/)
})
test('un même compte exclut ses anciennes annonces, une taille ambigüe et les relevés périmés',()=>{
 const products=Array.from({length:6},(_,i)=>makeProduct(i+1))
 products[1].last_checked_at='2001-01-01';products[2].sizes=[{size:'S',availability:'available'}];products[3].sizes.push({size:'L (42)',availability:'available'})
 products[4].uses=3
 const {pool,skipped}=allocationPool(products,[{sku:'sz1'}],'L')
 assert.deepEqual(pool.map(p=>p.product.supplier_sku),['SZ6','SZ5'])
 assert.deepEqual(skipped,{already:1,unverified:1,size:2})
})
test('répartir deux articles ajoute deux tâches consultables même avec un brouillon existant, un rejeu ou une pénurie',async t=>{
 const old=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
 t.after(()=>{if(old===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=old})
 const account='bobby-alicia',owner={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'}
 t.mock.method(globalThis,'fetch',async url=>{
   assert.match(String(url),/\/accounts/);return Response.json({data:[{id:account,login:'Bobby Alicia',linked:true,agent:{paused:false}}]})
 })
 const products=[1,2,3,4,5].map(makeProduct),members=new Set(['1','2','3']),settings=new Map(),tasks=new Map()
 let remaining=19
 const jobs=[],checkBatches=[]
 const response=(data,init)=>Response.json(data,init)
 const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
   const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),method=init.method,body=init.body?JSON.parse(init.body):null
   const eq=k=>q.get(k)?.startsWith('eq.')?q.get(k).slice(3):null,inside=k=>(q.get(k)||'').slice(4,-1).split(',')
   if(table==='vinted_accounts')return response([],{headers:{'content-range':'*/0'}})
   if(table==='scalency_settings'){
     const key=eq('id')
     if(method==='POST'){for(const item of Array.isArray(body)?body:[body])if(!settings.has(item.id))settings.set(item.id,item);return new Response(null,{status:201})}
     if(method==='PATCH'){settings.set(key,{id:key,value:body.value});return new Response(null,{status:204})}
     if(key)return response(settings.get(key)||null)
     if(q.get('id')?.startsWith('in.'))return response([...settings.values()].filter(r=>inside('id').includes(r.id)))
     if(q.get('id')?.includes('listing-size:'))return response([{id:'listing-size:'+account,value:{size:'L'}}])
     if(q.get('id')?.includes('supplier-catalog-entry:'))return response([...members].map(v=>({id:'supplier-catalog-entry:product:'+v})))
     if(q.get('id')?.includes('shein-allocation:'))return response([...settings.values()].filter(r=>r.value.status==='pending'||q.has('or')&&r.value.day===parisDay()))
     return response([])
   }
   if(table==='catalog_settings')return response(null)
   if(table==='catalog_collection_jobs'){
     assert.match(q.get('or'),/status\.in\.\(queued,running\).*finished_at\.gte\./)
     return response(jobs)
   }
   if(table==='library_add_references'){
     const keys=body.p_refs.map(r=>r.reference_key)
     checkBatches.push(keys)
     for(const key of keys){
       const existing=jobs.find(j=>j.reference_key===key)
       if(existing)existing.manual_requested_at=now
       else jobs.push({reference_key:key,status:'queued',manual_requested_at:now})
     }
     return response(keys.length)
   }
   if(table==='catalog_observations')return response([])
   if(table==='catalog_products'||table==='scalency_product_library')return response(products.filter(p=>q.has('supplier_id')?inside('supplier_id').includes(p.supplier_id):inside('id').includes(p.id)))
   if(table==='listing_drafts')return response([{account,sku:'sz1',catalog_product_id:products[0].id}])
   if(table==='scalency_daily_capacity'){assert.equal(body.p_account,account);return response({day:body.p_day,day_limit:20,posted:1,reserved:19-remaining,remaining})}
   if(table==='scalency_records')return response(eq('kind')==='accounts'?[{remote_id:account,login:'Bobby Alicia'}]:[])
   if(table==='shein_task_counts')return response({[account]:tasks.size})
   if(table==='shein_preparations'){
     if(method==='POST'){
       const rows=Array.isArray(body)?body:[body]
       if(rows.some(r=>tasks.has(r.id)||[...tasks.values()].some(t=>t.account===r.account&&t.product_id===r.product_id)))return response({code:'23505',message:'duplicate'},{status:409})
       for(const row of rows)tasks.set(row.id,row)
       return new Response(null,{status:201})
     }
     if(init.method==='HEAD')return new Response(null,{headers:{'content-range':'*/0'}})
     let rows=[...tasks.values()]
     if(eq('id'))rows=rows.filter(r=>r.id===eq('id'))
     if(q.get('id')?.startsWith('in.'))rows=rows.filter(r=>inside('id').includes(r.id))
     if(eq('account'))rows=rows.filter(r=>r.account===eq('account'))
     if(q.get('submitted_at')==='not.is.null')rows=rows.filter(r=>r.submitted_at)
     if(q.get('submitted_at')==='is.null')rows=rows.filter(r=>!r.submitted_at)
     if(q.has('submitted_at'))return response(rows,{headers:{'content-range':'0-1/'+rows.length}})
     return response(rows)
   }
   assert.ok(['shein_preparation_uploads','scalency_posted_catalog','scalency_lot_entries','shein_preparation_goals','catalog_sku_links'].includes(table),table)
   return response([])
 }}})
 const order={account,quantity:2,size:'L',request_id:'11111111-1111-4111-8111-111111111111'}
 const result=await distribute(db,owner,order)
 assert.equal(result.assigned,2);assert.equal(result.missing,0)
 const queue=await preparationList(db,account)
 assert.deepEqual(queue.rows.map(r=>r.sku).sort(),['SZ2','SZ3'])
 assert.equal(queue.total,2);assert.ok(queue.rows.every(r=>r.size_label==='L'&&r.owner_id===owner.id))
 assert.deepEqual(await distribute(db,owner,order),result);assert.equal(tasks.size,2)
 await assert.rejects(distribute(db,owner,{...order,quantity:3}),/autre demande/)
 const next={...order,request_id:'22222222-2222-4222-8222-222222222222'}
 const shortage=await distribute(db,owner,next);assert.equal(shortage.assigned,0);assert.equal(shortage.missing,2)
 members.add('4');members.add('5')
 await allocatePreparations(db,null,null)
 assert.equal(tasks.size,4)
 assert.equal((await distribute(db,owner,next)).missing,0)
 const batch=await preparationList(db,account,0,'pending',null,next.request_id)
 assert.deepEqual(batch.rows.map(r=>r.sku).sort(),['SZ4','SZ5'])
 assert.equal(batch.order.pending,2);assert.equal(batch.total,2)
 await assert.rejects(preparationList(db,'autre',0,'pending',null,next.request_id),/introuvable pour ce compte/)
 // The planning has 19 free slots, four assigned garments and one independent draft.
 const plan=await dailyGoals(db),card=plan.accounts[0]
 assert.deepEqual([card.limit,card.remaining,card.pending,card.drafts,card.needed],[20,19,4,1,14])
 products[1].sizes[0].price_record={first:1000,at:now}
 const paused=(await dailyGoals(db)).accounts[0];assert.equal(paused.blocked,1);assert.equal(paused.needed,15)
 delete products[1].sizes[0].price_record
 const request={day:plan.day,accounts:[{account,request_id:card.request_id,quantity:100,size:'XL'}]}
 const [partial]=await distributeToday(db,owner,request)
 assert.equal(partial.quantity,14);assert.equal(partial.assigned,0);assert.equal(partial.missing,14)
 const after=await dailyGoals(db)
 assert.equal(after.accounts[0].needed,0);assert.equal(after.accounts[0].waiting,14)
 assert.equal((await distributeToday(db,owner,request))[0].lot,partial.lot)
 // Capacity falls while the robot is waiting. Only three of the fourteen slots are still needed.
 remaining=8
 for(let n=6;n<=25;n++){products.push(makeProduct(n));members.add(String(n))}
 await allocatePreparations(db,null,null)
 const [final]=await distributeToday(db,owner,request)
 assert.equal(final.assigned,3);assert.equal(final.effective,3);assert.equal(final.missing,0)
 assert.equal(tasks.size,7);assert.ok([...tasks.values()].every(t=>t.size_label==='L'))
 assert.equal((await dailyGoals(db)).accounts[0].needed,0)
 remaining=12
 const more=(await dailyGoals(db)).accounts[0]
 assert.equal(more.needed,4);assert.notEqual(more.request_id,card.request_id)
 const extra={day:plan.day,accounts:[{account,request_id:more.request_id}]}
 const [click1,click2]=await Promise.all([distributeToday(db,owner,extra),distributeToday(db,owner,extra)])
 assert.equal(click1[0].assigned,4);assert.equal(click2[0].assigned,4);assert.equal(tasks.size,11)
 await assert.rejects(distributeToday(db,owner,{...request,day:'2000-01-01'}),/jour a changé/)
 const id='shein-allocation:44444444-4444-4444-8444-444444444444'
 settings.set(id,{id,value:{account,owner:owner.id,size:'L',day:'2000-01-01',quantity:14,sequence:1,status:'pending'}})
 await allocatePreparations(db,null,null)
 assert.equal(settings.get(id).value.status,'completed');assert.equal(settings.get(id).value.result.effective,0);assert.equal(tasks.size,11)
 const oldRow=[...tasks.values()].find(r=>r.sku==='SZ2'),item=products.find(p=>p.id===oldRow.product_id)
 item.sizes[0].price=26;item.sizes[0].price_record={first:1800,at:now}
 const pausedLot=await preparationList(db,account,0,'pending',null,order.request_id)
 assert.equal(pausedLot.total,1);assert.equal(pausedLot.blocked,1);assert.equal(pausedLot.order.assigned,1)
 assert.equal(pausedLot.rows.some(r=>r.id===oldRow.id),false)
 assert.equal((await distribute(db,owner,order)).assigned,1)
 const replacePlan=(await dailyGoals(db)).accounts[0]
 assert.equal(replacePlan.needed,1)
 const [replaced]=await distributeToday(db,owner,{day:plan.day,accounts:[{account,request_id:replacePlan.request_id}]})
 assert.equal(replaced.assigned,1);assert.equal(tasks.size,12)
 const oldLot=await preparationList(db,account,0,'pending',null,order.request_id)
 const newLot=await preparationList(db,account,0,'pending',null,replaced.lot)
 assert.equal(oldLot.total,2);assert.equal(newLot.total,1)
 assert.ok(oldLot.rows.some(r=>r.id===newLot.rows[0].id))
 assert.notEqual(newLot.rows[0].id,oldRow.id);assert.notEqual(newLot.rows[0].sku,oldRow.sku)
 item.sizes[0].price=18
 const restored=await preparationList(db,account)
 assert.equal(restored.total,11);assert.equal(restored.groups[0].count,11);assert.equal(restored.rows.some(r=>r.id===oldRow.id),false)
 assert.equal((await dailyGoals(db)).accounts[0].needed,0)
 const unconfirmed=products.find(p=>p.supplier_sku===newLot.rows[0].sku)
 unconfirmed.last_checked_at=unconfirmed.sizes[0].price_observed_at='2000-01-01'
 const waiting=await preparationList(db,account,0,'pending',null,replaced.lot)
 assert.equal(waiting.total,0);assert.equal(waiting.blocked,1)
 const checkPlan=(await dailyGoals(db)).accounts[0];assert.equal(checkPlan.needed,0);assert.equal(checkPlan.checking,1)
 unconfirmed.last_checked_at=now
 const checked=(await dailyGoals(db)).accounts[0];assert.equal(checked.needed,1);assert.equal(checked.checking,0)
 unconfirmed.collection_status='failed'
 assert.equal((await dailyGoals(db)).accounts[0].needed,1)
 unconfirmed.collection_status='completed'
 unconfirmed.sizes[0].price_observed_at=now
 assert.equal((await preparationList(db,account,0,'pending',null,replaced.lot)).rows[0].id,newLot.rows[0].id)
 // The first page must fill with eligible rows even when the oldest tasks have been blocked.
 for(let n=100;n<140;n++){
   const p=makeProduct(n);products.push(p);members.add(String(n))
   if(n<110){p.sizes[0].price=26;p.sizes[0].price_record={first:1800,at:now}}
   const task={id:p.id,account,product_id:p.id,sku:p.supplier_sku,size_label:'L'}
   tasks.set(task.id,task)
 }
 const first=await preparationList(db,account,0),second=await preparationList(db,account,1)
 assert.equal(first.total,41);assert.equal(first.blocked,10)
 assert.equal(first.rows.length,24);assert.equal(second.rows.length,17)
 assert.equal(new Set([...first.rows,...second.rows].map(r=>r.id)).size,41)
 // Pending demand stays visible with zero free quota. Existing jobs may be keyed by SKU.
 tasks.clear();settings.clear();members.clear();products.length=0;remaining=6
 for(let n=1000;n<1026;n++){
   const product=makeProduct(n);product.last_checked_at='2001-01-01'
   if(n===1022)product.sizes=[]
   products.push(product);members.add(String(n))
 }
 for(let n=1001;n<=1020;n++)jobs.push({reference_key:'sku:sz'+n,status:'running',expected_sku:'SZ'+n})
 jobs.push({reference_key:'product:1021',status:'queued',manual_requested_at:null})
 const pendingCard=(await dailyGoals(db)).accounts[0]
 const retry={day:plan.day,accounts:[{account,request_id:pendingCard.request_id}]}
 const [empty]=await distributeToday(db,owner,retry)
 assert.equal(empty.assigned,0);assert.equal(empty.missing,5);assert.equal(empty.refresh_failed,false)
 assert.deepEqual(checkBatches.at(-1),['product:1021','product:1023','product:1024','product:1025','product:1022'])
 const waitingCard=(await dailyGoals(db)).accounts[0]
 assert.equal(waitingCard.needed,0);assert.equal(waitingCard.shortage[0].lot,empty.lot)
 assert.equal((await preparationList(db,account)).waitingLots[0].missing,5)
 await distributeToday(db,owner,retry)
 assert.equal(checkBatches.length,1)
 const recovered=products.at(-1);recovered.last_checked_at=now
 await allocatePreparations(db,null,null)
 const partialLot=await preparationList(db,account,0,'pending',null,empty.lot)
 assert.deepEqual(partialLot.rows.map(r=>r.sku),[recovered.supplier_sku])
 assert.equal(partialLot.waitingLots[0].missing,4)
 assert.equal((await distributeToday(db,owner,retry))[0].assigned,1)
 assert.equal(tasks.size,1)
})

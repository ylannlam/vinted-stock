import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {distribute,allocatePreparations,allocationPool,dailyGoals,distributeToday} from './preparation-allocation.js'
import {replacementId} from './preparation-eligibility.js'
import {clearPreparations,preparationList} from './shein-preparations.js'
import {variantForSize,measuresForSize} from '../src/lib/library.js'
import {syncDraftMeasures} from '../src/lib/vintedSeo.js'

import {allocationFilters,noPriceFilters,priceReason} from './catalog-allocation-filters.js'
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
test('un même compte exclut ses anciennes annonces, une taille ambigüe et accepte les relevés anciens',()=>{
 const products=Array.from({length:6},(_,i)=>makeProduct(i+1))
 products[1].last_checked_at='2001-01-01';products[2].sizes=[{size:'S',availability:'available'}];products[3].sizes.push({size:'L (42)',availability:'available'})
 products[4].uses=3
 const {pool,skipped}=allocationPool(products,[{sku:'sz1'}],'L')
 assert.deepEqual(pool.map(p=>p.product.supplier_sku),['SZ2','SZ5','SZ6'])
 assert.deepEqual(skipped,{already:1,size:2})
})
test('les filtres facultatifs s’appliquent aux robes au centime et au pourcentage choisis',()=>{
 const p={category:'robe',productQuote:{first:1000,current:1100,at:now}}
 const limit={maxPrice:24,maxRise:null},older='2026-01-01T10:00:00Z',later='2026-01-01T11:00:00Z'
 const dress={category:'robe',productQuote:{current:1999,at:later}}
 const large={currency:'EUR',price:24.01,price_observed_at:older}
 assert.equal(priceReason(dress,large,limit),'max_price')
 assert.equal(priceReason(dress,{...large,price:24},limit),null)
 assert.equal(priceReason({...dress,productQuote:{current:2600,at:later}},{...large,price:22},limit),'max_price')
 assert.equal(priceReason({...dress,productQuote:{current:2600,at:older}},{...large,price:22,price_observed_at:later},limit),null)
 assert.equal(priceReason(p,null,{maxPrice:11,maxRise:10}),null)
 assert.equal(priceReason(p,null,{maxPrice:10.99,maxRise:null}),'max_price')
 assert.equal(priceReason(p,null,{maxPrice:null,maxRise:9.99}),'max_rise')
 assert.equal(priceReason(p,null,{maxPrice:null,maxRise:0}),'max_rise')
 assert.equal(priceReason({...p,category:'body'},null,{maxPrice:1,maxRise:0}),null)
 assert.equal(priceReason({category:'robe'},null,noPriceFilters),null)
 assert.equal(priceReason({category:'robe'},null,{maxPrice:20,maxRise:null}),'missing_price')
 assert.equal(priceReason({category:'robe'}, {currency:'EUR',price:12},{maxPrice:null,maxRise:20}),'missing_history')
 assert.deepEqual(allocationFilters({maxPrice:'',maxRise:'0,01'}),{maxPrice:null,maxRise:0.01})
 assert.throws(()=>allocationFilters({maxPrice:-2,maxRise:null}))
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
     if(q.get('id')?.includes('shein-allocation:'))return response([...settings.values()].filter(r=>q.has('value->>day')?r.value.day===eq('value->>day'):r.value.status==='pending'))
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
     if(method==='DELETE'){
       assert.equal(eq('account'),account);assert.equal(q.get('submitted_at'),'is.null');assert.ok(q.has('id'))
       for(const row of rows)tasks.delete(row.id)
       return response(rows.map(({id})=>({id})))
     }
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
 assert.equal(tasks.size,2)
 assert.equal((await distribute(db,owner,next)).missing,2)
 const plan=await dailyGoals(db),card=plan.accounts[0]
 assert.deepEqual([card.remaining,card.pending,card.drafts,card.needed],[19,2,1,16])
 remaining=8
 const [partial]=await distributeToday(db,owner,{day:plan.day,accounts:[{account,request_id:card.request_id}]})
 assert.equal(partial.quantity,5);assert.equal(partial.assigned,2);assert.equal(partial.missing,3)
 const batch=await preparationList(db,account,0,'pending',null,partial.lot)
 assert.deepEqual(batch.rows.map(r=>r.sku).sort(),['SZ4','SZ5'])
 assert.equal(batch.order.pending,2);assert.deepEqual(batch.waitingLots,[])
 assert.equal((await preparationList(db,'autre',0,'pending',null,partial.lot)).order,null)
 const after=(await dailyGoals(db)).accounts[0]
 assert.equal(after.waiting,0);assert.equal(after.needed,3)
 assert.notEqual(after.request_id,card.request_id)
 products[1].sizes[0].price=29
 products[1].last_checked_at='2001-01-01'
 assert.equal((await preparationList(db,account)).total,4)
 assert.equal((await dailyGoals(db)).accounts[0].needed,3)
 for(let n=6;n<=25;n++){const p=makeProduct(n);p.last_checked_at='2001-01-01';p.color=null;p.sizes=[];products.push(p);members.add(String(n))}
 await allocatePreparations(db,null,null)
 assert.equal(tasks.size,4)
 const extra={day:plan.day,accounts:[{account,request_id:after.request_id}]}
 const [click1,click2]=await Promise.all([distributeToday(db,owner,extra),distributeToday(db,owner,extra)])
 assert.equal(click1[0].assigned,3);assert.equal(click2[0].assigned,3);assert.equal(tasks.size,7)
 assert.ok([...tasks.values()].every(t=>t.size_label==='L'))
 assert.equal((await dailyGoals(db)).accounts[0].needed,0)
 const policy='catalog-allocation-filters-v1'
 settings.set(policy,{id:policy,value:{maxPrice:24,maxRise:null}})
 const expensive=products[1]
 Object.assign(expensive,{price_scope:'product',category:'robe',currency:'EUR',price:19,observed_at:now})
 const existingQueue=await preparationList(db,account)
 assert.equal(existingQueue.rows.some(r=>r.product_id===expensive.id),false)
 assert.equal(existingQueue.blocked,1)
 assert.match(existingQueue.excluded[0].detail,/29,00.*L.*24,00/)
 assert.equal((await dailyGoals(db)).accounts[0].needed,1)
 assert.equal(tasks.size,7)
 settings.delete(policy)
 assert.equal((await preparationList(db,account)).total,7)
 assert.equal(checkBatches.length,0)
 await assert.rejects(distributeToday(db,owner,{...extra,day:'2000-01-01'}),/jour a changé/)
 for(let n=30;n<60;n++){const p=makeProduct(n);tasks.set(p.id,{id:p.id,account,product_id:p.id,sku:p.supplier_sku,size_label:'L'})}
 const first=await preparationList(db,account,0),second=await preparationList(db,account,1)
 assert.equal(first.total,37);assert.equal(first.blocked,0)
 assert.equal(first.rows.length,24);assert.equal(second.rows.length,13)
 assert.equal(new Set([...first.rows,...second.rows].map(r=>r.id)).size,37)
 assert.equal(first.pendingIds.length,37)
 assert.deepEqual(first.pendingIds,second.pendingIds)
 const other=makeProduct(100).id,fresh=makeProduct(101).id
 tasks.set(other,{...first.rows[0],id:other,account:'other'})
 tasks.set(fresh,{...first.rows[0],id:fresh})
 const preserve=batch.rows[0].id
 tasks.get(preserve).submitted_at=now
 const args={account,lot:partial.lot,ids:[...first.pendingIds,other]}
 assert.deepEqual(await clearPreparations(db,args),{removed:1})
 assert.deepEqual(await clearPreparations(db,args),{removed:0})
 const parent=first.rows[0]
 const child=replacementId(parent.id)
 tasks.set(child,{...parent,id:child})
 const current=await preparationList(db,account)
 assert.ok(current.pendingIds.includes(child));assert.ok(!current.pendingIds.includes(parent.id))
 const ids=current.pendingIds.filter(id=>id!==fresh)
 assert.deepEqual(await clearPreparations(db,{account,ids:[...ids,other,preserve]}),{removed:ids.length})
 assert.deepEqual((await preparationList(db,account)).pendingIds,[fresh])
 assert.ok(tasks.has(other));assert.ok(tasks.has(preserve))
 assert.ok(tasks.has(parent.id));assert.ok(!tasks.has(child))
 assert.deepEqual(await clearPreparations(db,{account,ids}),{removed:0})
})

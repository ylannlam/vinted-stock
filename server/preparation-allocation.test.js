import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {pickChoices,pickForAccount,judgePicked,distribute,allocatePreparations,allocationPool,allocationScope,dailyGoals,distributeToday,previewToday,listingSource,priorWork} from './preparation-allocation.js'
import {replacementId} from './preparation-eligibility.js'
import {clearPreparations,preparationList,redoGeneration,removePreparation} from './shein-preparations.js'
import {variantForSize,measuresForSize} from '../src/lib/library.js'
import {syncDraftMeasures} from '../src/lib/vintedSeo.js'

import {allocationFilters,noPriceFilters,priceReason,preparationTerms} from './catalog-allocation-filters.js'
import {parisDay} from '../src/lib/publications.js'

// The Scalency listing read is covered by its own test; the other scenarios use their own fixtures.
listingSource.refresh=async()=>{}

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
     if(method==='DELETE'&&q.get('id')?.startsWith('in.')){for(const id of [...settings.keys()])if(inside('id').includes(id))settings.delete(id);return new Response(null,{status:204})}
     if(q.get('id')?.startsWith('in.'))return response([...settings.values()].filter(r=>inside('id').includes(r.id)))
     if(q.get('id')?.includes('allocation-rejected:'))return response([...settings.values()].filter(r=>r.id.startsWith('allocation-rejected:')))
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
       assert.equal(eq('account'),account);assert.ok(q.has('id'))
       // Sans ce filtre, seules des préparations déjà déposées peuvent partir (remplacées par un choix à la main).
       if(q.get('submitted_at')!=='is.null')assert.ok(rows.every(r=>r.submitted_at))
       for(const row of rows)tasks.delete(row.id)
       return response(rows.map(({id})=>({id})))
     }
     if(q.has('submitted_at'))return response(rows,{headers:{'content-range':'0-1/'+rows.length}})
     return response(rows)
   }
   assert.ok(['shein_preparation_uploads','scalency_catalog_inventory','scalency_lot_entries','shein_preparation_goals','catalog_sku_links'].includes(table),table)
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
 assert.deepEqual([batch.order.requested,batch.order.found,batch.order.missing],[5,2,3])
 assert.equal((await preparationList(db,'autre',0,'pending',null,partial.lot)).order,null)
 const after=(await dailyGoals(db)).accounts[0]
 assert.equal(after.shortage[0].missing,3);assert.equal(after.shortage[0].lot,partial.lot);assert.equal(after.needed,3)
 assert.notEqual(after.request_id,card.request_id)
 products[1].sizes[0].price=29
 products[1].last_checked_at='2001-01-01'
 assert.equal((await preparationList(db,account)).total,4)
 assert.equal((await dailyGoals(db)).accounts[0].needed,3)
 // Sheets without any size read are refused at allocation (publication would refuse them after the photos).
 for(let n=6;n<=25;n++){const p=makeProduct(n);p.last_checked_at='2001-01-01';p.color=null;if(n>8)p.sizes=[];products.push(p);members.add(String(n))}
 await allocatePreparations(db,null,null)
 assert.equal(tasks.size,4)
 const extra={day:plan.day,accounts:[{account,request_id:after.request_id}]}
 const [click1,click2]=await Promise.all([distributeToday(db,owner,extra),distributeToday(db,owner,extra)])
 assert.equal(click1[0].assigned,3);assert.equal(click2[0].assigned,3);assert.equal(tasks.size,7)
 assert.equal(click1[0].skipped.unverified,17)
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
 // Without the Catalogue filter, the publication rule still applies: a dress costing 29 euros exceeds the 25 euro dress ceiling.
 const ceiling=await preparationList(db,account)
 assert.equal(ceiling.total,6);assert.equal(ceiling.excluded[0].reason,'ceiling');assert.match(ceiling.excluded[0].detail,/29,00.*25,00/)
 expensive.category='top'
 assert.equal((await preparationList(db,account)).total,7)
 assert.equal(checkBatches.length,0)
 await assert.rejects(distributeToday(db,owner,{...extra,day:'2000-01-01'}),/jour a changé/)
 for(let n=30;n<60;n++){const p=makeProduct(n);products.push(p);tasks.set(p.id,{id:p.id,account,product_id:p.id,sku:p.supplier_sku,size_label:'L'})}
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
 // Preview writes nothing; removing one article remembers it as refused for this account.
 const before=tasks.size
 const [seen]=await previewToday(db,{day:plan.day,accounts:[{account,request_id:'33333333-3333-4333-8333-333333333333',quantity:2}],scope:{order:'newest'}})
 assert.equal(seen.account,account);assert.ok(Array.isArray(seen.items));assert.equal(tasks.size,before)
 const freshTask=tasks.get(fresh)
 // Série ratée : les photos de cette robe seulement partent, et la robe reste sur le compte sans être refusée.
 for(const id of [fresh,other])settings.set('preparation-photos:'+id,{id:'preparation-photos:'+id,value:{photos:['a.jpg']}})
 settings.set('photo-generated:'+fresh+':'+freshTask.sku,{id:'photo-generated:'+fresh+':'+freshTask.sku,value:{}})
 assert.equal((await preparationList(db,account,0,'fix')).fix,1)
 await assert.rejects(redoGeneration(db,{account,id:other}),/plus à préparer/)
 assert.deepEqual(await redoGeneration(db,{account,id:fresh}),{retried:1,ids:[fresh]})
 assert.ok(!settings.has('preparation-photos:'+fresh)&&!settings.has('photo-generated:'+fresh+':'+freshTask.sku))
 assert.ok(settings.has('preparation-photos:'+other),'les autres robes gardent leurs photos')
 // La demande est notée sur la robe : le PC qui génère oubliera l’ancienne série, et la liste le lui dit.
 const noted=settings.get('photo-redo:'+fresh)?.value?.at
 assert.ok(Number.isFinite(Date.parse(noted))&&Math.abs(Date.parse(noted)-Date.now())<60000)
 assert.ok(!settings.has('photo-redo:'+other),'aucun repère pour une robe refusée')
 assert.equal((await preparationList(db,account)).rows.find(r=>r.id===fresh).redo_at,noted)
 assert.ok(!settings.has('allocation-rejected:'+account+':'+freshTask.product_id))
 assert.deepEqual((await preparationList(db,account)).pendingIds,[fresh])
 // Suppression simple : la robe part avec ses photos, même bloquée, et pourra être proposée à nouveau.
 const plain=makeProduct(102).id
 tasks.set(plain,{...freshTask,id:plain,size_label:'taille introuvable'})
 settings.set('preparation-photos:'+plain,{id:'preparation-photos:'+plain,value:{photos:['a.jpg']}})
 assert.ok(!(await preparationList(db,account)).pendingIds.includes(plain),'la robe est bloquée')
 assert.deepEqual(await removePreparation(db,{account,id:plain,refuse:false}),{removed:1})
 assert.ok(!tasks.has(plain)&&!settings.has('preparation-photos:'+plain))
 assert.ok(!settings.has('allocation-rejected:'+account+':'+freshTask.product_id))
 assert.deepEqual(await removePreparation(db,{account,id:fresh}),{removed:1})
 assert.ok(!tasks.has(fresh));assert.equal(settings.get('allocation-rejected:'+account+':'+freshTask.product_id).value.sku,freshTask.sku)
 await assert.rejects(removePreparation(db,{account,id:fresh}),/plus à préparer/)
 // Choix à la main : dans l'ordre des clics, sans aucune règle de prix, de taille ou de catégorie. Seule limite : 36 h.
 tasks.clear()
 const ago=h=>new Date(Date.now()-h*3600000).toISOString()
 const [a,b,c,d,e,g]=[201,202,203,204,205,206].map(n=>{const p={...makeProduct(n),category:'robe',collection_status:'completed'};products.push(p);members.add(String(n));return p})
 d.sizes=[{...d.sizes[0],price:40}];g.sizes=[{...g.sizes[0],availability:'unavailable'}]
 settings.set('listing-category:'+account,{id:'listing-category:'+account,value:{category:'top'}})
 settings.set('allocation-rejected:'+account+':'+b.id,{id:'allocation-rejected:'+account+':'+b.id,value:{account,product_id:b.id,sku:b.supplier_sku}})
 const put=(p,extra)=>tasks.set(p.id,{id:p.id,account,product_id:p.id,sku:p.supplier_sku,size_label:'L',...extra})
 put(c,{created_at:ago(40),submitted_at:ago(35)});put(e,{created_at:ago(60),submitted_at:ago(37)})
 const seenPicks=await pickChoices(db,{account,size:'L'})
 for(const p of [a,b,d,e,g])assert.equal(seenPicks.refused[p.id],undefined)
 assert.equal(seenPicks.refused[c.id],'Déjà faite il y a 35 h');assert.equal(seenPicks.notes[g.id],'taille L épuisée')
 const pick={account,size:'L',request_id:'44444444-4444-4444-8444-444444444444',product_ids:[b.id,c.id,a.id,d.id,e.id,g.id]}
 const picked=await pickForAccount(db,owner,pick)
 assert.deepEqual(picked.product_ids,[b.id,a.id,d.id,e.id,g.id]);assert.deepEqual(picked.refused,{[c.id]:'Déjà faite il y a 35 h'})
 assert.ok(!settings.has('allocation-rejected:'+account+':'+b.id))
 assert.ok(!tasks.has(e.id),'l’ancienne préparation laisse sa place');assert.ok(tasks.has(c.id))
 assert.deepEqual(await pickForAccount(db,owner,pick),picked,'un deuxième clic rend la même réponse')
 assert.equal(tasks.size,6)
 // La file les garde toutes, même au-dessus du plafond ou épuisées ; la même robe répartie automatiquement resterait écartée.
 const lot=await preparationList(db,account,0,'pending',null,picked.lot)
 assert.deepEqual(lot.rows.map(r=>r.sku).sort(),[a,b,d,e,g].map(p=>p.supplier_sku).sort());assert.equal(lot.blocked,0)
 const dear=[...tasks.values()].find(r=>r.product_id===d.id)
 assert.equal((await preparationTerms(db,dear)).reason,null)
 settings.delete('hand-picked:'+dear.id)
 assert.equal((await preparationTerms(db,dear)).reason,'ceiling')
 assert.equal((await preparationList(db,account,0,'pending',null,picked.lot)).blocked,1)
 settings.set('hand-picked:'+dear.id,{id:'hand-picked:'+dear.id,value:true})
 // Déjà en attente dans la préparation : elle rejoint le nouveau lot, sans doublon ni photos perdues.
 const again=await pickForAccount(db,owner,{account,size:'L',request_id:'55555555-5555-4555-8555-555555555555',product_ids:[d.id]})
 assert.deepEqual(again.product_ids,[d.id]);assert.equal(tasks.size,6)
 assert.deepEqual((await preparationList(db,account,0,'pending',null,again.lot)).rows.map(r=>r.id),[dear.id])
 await assert.rejects(pickForAccount(db,owner,{...pick,product_ids:[a.id,a.id]}),/entre 1 et 50/)
 await assert.rejects(pickForAccount(db,owner,{...pick,account:'inconnu'}))
})
test('au choix à la main, seul un article fait il y a moins de 36 h ou déjà programmé est refusé',()=>{
 const at=Date.parse('2026-12-23T12:00:00Z'),h=3600000,p=makeProduct(1),sku=p.supplier_sku
 const judge=(work,size='L',list=[p])=>judgePicked(list,work,size,at)
 const why=(...work)=>judge(work).refused.get(p.id)
 assert.equal(why(),undefined)
 assert.equal(why({product_id:p.id,at:at-36*h}),undefined)
 assert.equal(why({product_id:p.id,at:at-36*h+1}),'Déjà faite il y a 35 h')
 assert.equal(why({sku:sku.toLowerCase(),at:at-10*60000}),'Déjà faite il y a moins d’1 h')
 assert.equal(why({sku,soon:true}),'Déjà programmée sur ce compte')
 // En ligne depuis longtemps, ou date inconnue : elle repart, avec une simple note.
 assert.equal(why({sku,at:at-90*h,online:true}),undefined);assert.equal(judge([{sku,at:0,online:true}]).notes.get(p.id),'déjà en ligne')
 // Un brouillon jamais envoyé n'interdit rien, mais il est annoncé.
 assert.equal(judge([{sku,at:at-90*h,state:'draft'}]).notes.get(p.id),'un brouillon attend déjà')
 // Déjà en attente : gardée dans sa taille, jamais remplacée par une autre taille.
 assert.deepEqual(judge([{id:'t',sku,size_label:'L',pending:true}]).keep.map(k=>k.id),['t'])
 assert.equal(judge([{id:'t',sku,size_label:'S',pending:true}]).refused.get(p.id),'Déjà dans la préparation en S')
 // Une taille absente de la fiche est acceptée telle que demandée ; deux fiches du même SKU ne partent qu'une fois.
 assert.equal(judge([],'XS').add[0].size,'XS');assert.equal(judge([],'XS').notes.get(p.id),'pas de taille XS')
 const twin={...makeProduct(2),supplier_sku:sku}
 assert.deepEqual([...judge([],'L',[p,twin]).refused],[[twin.id,'Même SKU qu’une autre robe choisie']])
 assert.equal(judge([],'L',[{...p,supplier_sku:''}]).refused.get(p.id),'SKU à confirmer')
})

test('la répartition respecte la catégorie, la sélection, l’ordre, les règles de publication et varie entre comptes',()=>{
 const products=Array.from({length:6},(_,i)=>({...makeProduct(i+1),created_at:'2026-01-0'+(i+1)+'T00:00:00Z',category:i<4?'robe':'top'}))
 products[1].sold=false;products[2].sold=false
 const ids=p=>p.pool.map(x=>x.product.supplier_sku)
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{scope:{category:'top',order:'oldest'}})),['SZ5','SZ6'])
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{scope:{product_ids:[products[3].id,products[0].id],order:'newest'}})),['SZ4','SZ1'])
 assert.deepEqual(ids(allocationPool(products.slice(0,4),[],'L',noPriceFilters,{scope:{order:'sold'}})),['SZ1','SZ4','SZ2','SZ3'])
 // Publication rules: 25 € dress ceiling, manual exclusion, no size read.
 const expensive={...products[0],sizes:[{...products[0].sizes[0],price:26}]},blank={...products[1],sizes:[]}
 const policy={rules:{},exclusions:[{sku:'SZ3',color:'',until:null}]}
 const checked=allocationPool([expensive,blank,products[2],products[3]],[],'L',noPriceFilters,{policy})
 assert.deepEqual(ids(checked),['SZ4']);assert.deepEqual(checked.skipped,{ceiling:1,unverified:1,excluded:1})
 assert.match(checked.reasons.ceiling[0].detail,/26,00.*25,00/)
 // An article refused by hand on this account is never offered again.
 assert.deepEqual(ids(allocationPool(products.slice(0,2),[{product_id:products[0].id,sku:'SZ1'}],'L')),['SZ2'])
 // Within one run, an article already handed to another account goes last.
 const taken=new Map([[products[0].id,1]])
 assert.deepEqual(ids(allocationPool(products.slice(0,3),[],'L',noPriceFilters,{taken})),['SZ2','SZ3','SZ1'])
 assert.equal(allocationScope(null),null);assert.equal(allocationScope({order:'oldest'}),null)
 assert.deepEqual(allocationScope({category:'robe',order:'sold'}),{category:'robe',order:'sold'})
 assert.throws(()=>allocationScope({category:'chaussure'}),/Catégorie/)
 // Several categories at once: the list is deduplicated and sorted, a single one stays a text.
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{scope:{category:['top','jupe'],order:'oldest'}})),['SZ5','SZ6'])
 assert.deepEqual(ids(allocationPool(products.slice(2),[],'L',noPriceFilters,{scope:{category:['robe','top'],order:'oldest'}})),['SZ3','SZ4','SZ5','SZ6'])
 assert.deepEqual(allocationScope({category:['top','robe','top'],order:'sold'}),{category:['robe','top'],order:'sold'})
 assert.deepEqual(allocationScope({category:['robe']}),{category:'robe',order:'oldest'})
 assert.equal(allocationScope({category:[]}),null)
 assert.throws(()=>allocationScope({category:['robe','chaussure']}),/Catégorie/)
 assert.throws(()=>allocationScope({category:[{}]}),/Catégorie/)
 assert.throws(()=>allocationScope({product_ids:['x']}),/Sélection/)
})

test('la validation suit l’aperçu et la règle d’écart entre tailles est appliquée dès la répartition',()=>{
 const products=Array.from({length:4},(_,i)=>makeProduct(i+1))
 const ids=p=>p.pool.map(x=>x.product.supplier_sku)
 // The previewed articles, in the previewed order; nothing else, even if eligible.
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{plan:[products[2].id,products[0].id],scope:{order:'newest'}})),['SZ3','SZ1'])
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{plan:[]})),[])
 // A previewed article refused since then is simply missing.
 assert.deepEqual(ids(allocationPool(products,[{product_id:products[2].id,sku:'SZ3'}],'L',noPriceFilters,{plan:[products[2].id,products[0].id]})),['SZ1'])
 // L at 19 € while S is 12 €: publication refuses a gap above 5 €, so does the allocation.
 const wide={...products[0],category:'top',sizes:[{size:'36 (S)',availability:'available',price:12,currency:'EUR',price_observed_at:now},products[0].sizes[0]]}
 wide.sizes[1]={...wide.sizes[1],price:19}
 const checked=allocationPool([wide,{...products[1],category:'top'}],[],'L',noPriceFilters,{policy:{rules:{},exclusions:[]}})
 assert.deepEqual(ids(checked),['SZ2']);assert.deepEqual(checked.skipped,{spread:1})
 assert.match(checked.reasons.spread[0].detail,/écart supérieur à 5 €/)
})

test('une même demande relue depuis la base n’est pas prise pour une autre, et le plan reste dans la sélection',async()=>{
 const {allocationIntent}=await import('./preparation-allocation.js')
 // JSONB gives keys back in its own order.
 assert.equal(allocationIntent({size:'L',scope:{category:'robe',order:'sold'}}),allocationIntent({scope:{order:'sold',category:'robe'},size:'L'}))
 assert.notEqual(allocationIntent({size:'L',requested:2}),allocationIntent({size:'L',requested:5}))
 // The plan is not part of the intent: an interrupted order resumes with its own plan.
 assert.equal(allocationIntent({size:'L',plan:['a']}),allocationIntent({size:'L',plan:['b']}))
 const products=Array.from({length:3},(_,i)=>makeProduct(i+1))
 const ids=p=>p.pool.map(x=>x.product.supplier_sku)
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{scope:{product_ids:[products[0].id]},plan:[products[1].id,products[0].id]})),['SZ1'])
 // An empty plan still explains why the scope gave nothing.
 const empty=allocationPool([{...products[0],sizes:[{...products[0].sizes[0],availability:'unavailable'}]}],[],'L',noPriceFilters,{plan:[]})
 assert.deepEqual([ids(empty),empty.skipped],[[],{size:1}])
})

test('le plafond d’une robe porte sur le prix de la taille, comme à la publication',()=>{
 const p={...makeProduct(1),category:'robe',price:28,currency:'EUR',price_scope:'product',observed_at:new Date(Date.now()+1000).toISOString(),
   sizes:[{size:'38 (M)',availability:'available',price:12,currency:'EUR',price_observed_at:now}]}
 const checked=allocationPool([p],[],'M',noPriceFilters,{policy:{rules:{},exclusions:[]}})
 assert.deepEqual([checked.pool.length,checked.skipped],[1,{}])
})

test('une catégorie fixée sur un compte est gardée et l’emporte sur celle de la répartition',async()=>{
 const {accountScope,saveAccountCategory}=await import('./preparation-allocation.js')
 assert.equal(accountScope(null,null),null)
 assert.deepEqual(accountScope(null,'robe'),{category:'robe',order:'oldest'})
 assert.deepEqual(accountScope({category:'top',order:'newest',product_ids:['x']},'robe'),{category:'robe',order:'newest',product_ids:['x']})
 const products=Array.from({length:4},(_,i)=>({...makeProduct(i+1),category:i<2?'robe':'top'}))
 const ids=p=>p.pool.map(x=>x.product.supplier_sku)
 assert.deepEqual(ids(allocationPool(products,[],'L',noPriceFilters,{scope:accountScope({category:'top'},'robe')})),['SZ1','SZ2'])
 await assert.rejects(saveAccountCategory({},{account:'a',category:'chaussure'}),/Catégorie inconnue/)
 // Several categories fixed on one account: all of them are served, whatever the run asked.
 const {categoryChoice}=await import('./preparation-allocation.js')
 assert.deepEqual(categoryChoice(['top','robe','top']),['robe','top']);assert.equal(categoryChoice(['robe']),'robe');assert.equal(categoryChoice([]),null);assert.equal(categoryChoice(''),null)
 assert.throws(()=>categoryChoice(['robe',{}]),/Catégorie inconnue/);assert.throws(()=>categoryChoice(7),/Catégorie inconnue/)
 await assert.rejects(saveAccountCategory({},{account:'a',category:['robe','chaussure']}),/Catégorie inconnue/)
 const mixed=[...products,{...makeProduct(5),category:'jupe'}]
 assert.deepEqual(ids(allocationPool(mixed,[],'L',noPriceFilters,{scope:accountScope({category:'jupe'},['robe','top'])})),['SZ1','SZ2','SZ3','SZ4'])
 assert.deepEqual(accountScope({category:['jupe','top'],order:'sold'},['pantalon','robe']),{category:['pantalon','robe'],order:'sold'})
})

test('changer la catégorie fixe ne transforme pas un clic rejoué en autre demande',async()=>{
 const {allocationIntent}=await import('./preparation-allocation.js')
 const before={size:'L',asked:null,scope:{category:'robe',order:'oldest'}},after={size:'L',asked:null,scope:{category:'top',order:'oldest'}}
 assert.equal(allocationIntent(before),allocationIntent(after))
 // Older orders without "asked" are still compared on their scope.
 assert.notEqual(allocationIntent({size:'L',scope:{category:'robe'}}),allocationIntent({size:'L',scope:{category:'top'}}))
 assert.notEqual(allocationIntent({size:'L',scope:{category:['robe','top']}}),allocationIntent({size:'L',scope:{category:'robe'}}))
 const {saveAccountCategory}=await import('./preparation-allocation.js')
 await assert.rejects(saveAccountCategory({},{account:'a'}),/Choisis une catégorie/)
})

test('une annonce encore sur le compte bloque son article, même masquée ; vendue ou supprimée elle le libère',async()=>{
  const queries=[]
  const fake={from(table){
    const q={table,filters:[]}
    queries.push(q)
    const chain={select(){return chain},eq(k,v){q.filters.push(['eq',k,v]);return chain},neq(k,v){q.filters.push(['neq',k,v]);return chain},
      like(){return chain},in(){return chain},order(){return chain},range(){return Promise.resolve({data:[],error:null})},
      then(ok,ko){return Promise.resolve({data:[],error:null}).then(ok,ko)}}
    return chain
  }}
  let refreshed=0
  const saved=listingSource.refresh
  listingSource.refresh=async()=>{refreshed++}
  try{await priorWork(fake,'acc-1')}finally{listingSource.refresh=saved}
  assert.equal(refreshed,1)
  const inventory=queries.find(q=>q.table==='scalency_catalog_inventory')
  assert.ok(inventory,'la répartition lit le dressing du compte')
  assert.deepEqual(inventory.filters,[['eq','account','acc-1'],['neq','payload->>status','deleted'],['eq','payload->>sold','false']])
  assert.ok(!queries.some(q=>q.table==='scalency_posted_catalog'))
})

test('un écart entre tailles n’est retenu que sur deux prix récents : sinon la fiche est à relire, la robe n’est pas écartée pour écart',async()=>{
 const {policyReason}=await import('./catalog-allocation-filters.js')
 const {rereadStale}=await import('./preparation-allocation.js')
 const at=Date.parse('2026-12-10T12:00:00Z'),ago=hours=>new Date(at-hours*3600000).toISOString(),policy={rules:{},exclusions:[]}
 // M at 22 €, S at 12 €: each price with its own reading date.
 const dress=(mAt,sAt)=>({...makeProduct(1),category:'top',sizes:[{size:'36 (S)',availability:'available',price:12,currency:'EUR',price_observed_at:sAt},
   {size:'38 (M)',availability:'available',price:22,currency:'EUR',price_observed_at:mAt}]})
 const verdict=(mAt,sAt,rules=policy)=>{const p=dress(mAt,sAt);return policyReason(p,p.sizes[1],rules,at)}
 // Both read within the 4 h window: the gap is a fact.
 assert.equal(verdict(ago(1),ago(2)).reason,'spread')
 // M read today, S read yesterday: nothing proves the gap any more.
 const doubt=verdict(ago(1),ago(24))
 assert.deepEqual([doubt.reason,doubt.recheck],['unverified',true])
 assert.match(doubt.detail,/prix de 36 \(S\) trop ancien, fiche SHEIN à relire/)
 assert.doesNotMatch(doubt.detail,/supérieur à 5 €/)
 assert.match(verdict(ago(30),ago(1)).detail,/prix de 38 \(M\) trop ancien/)
 assert.match(verdict(ago(30),ago(30)).detail,/prix de 38 \(M\) et 36 \(S\) trop ancien/)
 assert.equal(verdict(ago(1),undefined).reason,'unverified')
 // The configured window decides what is recent.
 assert.equal(verdict(ago(1),ago(3)).reason,'spread')
 assert.equal(verdict(ago(1),ago(3),{rules:{allocationHours:2},exclusions:[]}).reason,'unverified')
 // An old price without a gap asks for nothing; a proven gap with another recent size stays a gap.
 const near=dress(ago(1),ago(24));near.sizes[0].price=18
 assert.equal(policyReason(near,near.sizes[1],policy,at),null)
 const three=dress(ago(1),ago(24));three.sizes.push({size:'34 (XS)',availability:'available',price:14,currency:'EUR',price_observed_at:ago(1)})
 assert.equal(policyReason(three,three.sizes[1],policy,at).reason,'spread')
 // The distribution sets the dress aside as "to be checked" and names it for a new reading.
 const stale=dress(new Date().toISOString(),new Date(Date.now()-86400000).toISOString())
 const checked=allocationPool([stale,{...makeProduct(2),category:'top'}],[],'M',noPriceFilters,{policy})
 assert.deepEqual([checked.pool.map(x=>x.product.supplier_sku),checked.skipped,checked.recheck.map(p=>p.id)],[[],{unverified:1,size:1},[stale.id]])
 // One request for the run; a fiche already asked (in this run or in the last ten minutes) is not asked again.
 const calls=[],recent=[]
 const db={from(table){assert.equal(table,'catalog_collection_jobs');const q={select(){return q},in(k,v){calls.push(['read',v]);return q},gte(){return Promise.resolve({data:recent.map(reference_key=>({reference_key})),error:null})}};return q},
   rpc(name,args){calls.push([name,args.p_refs.map(r=>r.reference_key),args.p_user]);return Promise.resolve({data:args.p_refs.length,error:null})},
   channel(){throw Error('no realtime in tests')}}
 const catalog={},other={...makeProduct(3)}
 assert.equal(await rereadStale(db,catalog,[stale],'owner'),1)
 assert.equal(await rereadStale(db,catalog,[stale],'owner'),0)
 recent.push('product:3')
 assert.equal(await rereadStale(db,catalog,[other,{...makeProduct(4),supplier_id:'sku-only'}],'owner'),0)
 assert.deepEqual(calls,[['read',['product:1']],['library_add_references',['product:1'],'owner'],['read',['product:3']]])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {dailyGoals,distributeToday,previewToday,listingSource,allocationPool,noteSpread} from './preparation-allocation.js'

// The Scalency listing read is covered by its own test.
listingSource.refresh=async()=>{}

const now=new Date().toISOString()
const makeProduct=n=>({id:'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SZ'+n,color:'Noir',sold:true,sizes:[{size:'40/42 (L)',availability:'available',price:18,currency:'EUR',price_observed_at:now}],collection_status:'completed',created_at:now,last_checked_at:now})

test('une même robe ne part pas sur plus de deux comptes de même taille dans la journée, même en plusieurs clics',async t=>{
 const old=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
 t.after(()=>{if(old===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=old})
 const names=[1,2,3,4,5].map(n=>'compte-'+n),owner={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'}
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:names.map(id=>({id,login:id,linked:true,agent:{paused:false}}))}))
 const products=[1,2].map(n=>({...makeProduct(n),created_at:'2026-01-0'+n+'T00:00:00Z'})),settings=new Map(),tasks=new Map()
 const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
   const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),method=init.method,body=init.body?JSON.parse(init.body):null
   const eq=k=>q.get(k)?.startsWith('eq.')?q.get(k).slice(3):null,inside=k=>(q.get(k)||'').slice(4,-1).split(',')
   if(table==='vinted_accounts')return Response.json([],{headers:{'content-range':'*/0'}})
   if(table==='scalency_settings'){
     const key=eq('id'),id=q.get('id')||''
     if(method==='POST'){for(const item of Array.isArray(body)?body:[body])if(!settings.has(item.id))settings.set(item.id,item);return new Response(null,{status:201})}
     if(method==='PATCH'){settings.set(key,{id:key,value:body.value});return new Response(null,{status:204})}
     if(key)return Response.json(settings.get(key)||null)
     if(id.startsWith('in.'))return Response.json([...settings.values()].filter(r=>inside('id').includes(r.id)))
     if(id.includes('listing-size:'))return Response.json(names.map(account=>({id:'listing-size:'+account,value:{size:'L'}})))
     if(id.includes('supplier-catalog-entry:'))return Response.json(products.map(p=>({id:'supplier-catalog-entry:product:'+p.supplier_id})))
     if(id.includes('shein-allocation:'))return Response.json([...settings.values()].filter(r=>r.value.day===eq('value->>day')&&(!eq('value->>account')||r.value.account===eq('value->>account'))))
     return Response.json([])
   }
   if(table==='catalog_settings')return Response.json(null)
   if(table==='catalog_products'||table==='scalency_product_library')return Response.json(products.filter(p=>q.has('supplier_id')?inside('supplier_id').includes(p.supplier_id):inside('id').includes(p.id)))
   if(table==='scalency_daily_capacity')return Response.json({day:body.p_day,day_limit:1,posted:0,reserved:0,remaining:1})
   if(table==='shein_preparations'){
     if(method==='POST'){for(const row of Array.isArray(body)?body:[body])tasks.set(row.id,row);return new Response(null,{status:201})}
     let rows=[...tasks.values()]
     if(eq('id'))rows=rows.filter(r=>r.id===eq('id'))
     if(q.get('id')?.startsWith('in.'))rows=rows.filter(r=>inside('id').includes(r.id))
     if(eq('account'))rows=rows.filter(r=>r.account===eq('account'))
     return Response.json(rows)
   }
   return Response.json([])
 }}})
 const plan=await dailyGoals(db)
 const rows=names.map(account=>({account,request_id:plan.accounts.find(a=>a.account===account).request_id}))
 const skus=report=>report.map(r=>(r.product_ids||[]).map(id=>products.find(p=>p.id===id).supplier_sku).join(','))
 // L'aperçu annonce déjà la limite : SZ1 deux fois, SZ2 deux fois, rien pour le cinquième compte.
 const preview=await previewToday(db,{day:plan.day,accounts:rows})
 assert.deepEqual(preview.map(r=>r.items.map(i=>i.sku).join(',')),['SZ1','SZ2','SZ1','SZ2',''])
 assert.equal(preview[4].skipped.daily,2)
 // Premier clic : trois comptes.
 assert.deepEqual(skus(await distributeToday(db,owner,{day:plan.day,accounts:rows.slice(0,3)})),['SZ1','SZ2','SZ1'])
 // Second clic plus tard, sans compteurs : la journée déjà répartie compte quand même.
 const second=await distributeToday(db,owner,{day:plan.day,accounts:rows.slice(3)})
 assert.deepEqual(skus(second),['SZ2',''])
 assert.equal(second[1].skipped.daily,2)
 const perProduct=new Map()
 for(const row of tasks.values())perProduct.set(row.product_id,new Set([...(perProduct.get(row.product_id)||[]),row.account]))
 assert.deepEqual([...perProduct.values()].map(s=>s.size),[2,2])
})

test('la limite de deux comptes par taille et par jour compte les comptes différents du compte servi et les SKU jumeaux',()=>{
 const now=new Date().toISOString()
 const dress=(id,sku)=>({id,supplier_id:'1',supplier_sku:sku,color:'Noir',sizes:[{size:'M',availability:'available',price:18,currency:'EUR',price_observed_at:now}],collection_status:'ok',last_checked_at:now,created_at:now})
 const a=dress('10000000-0000-4000-8000-000000000001','SZ9'),twin=dress('10000000-0000-4000-8000-000000000002','sz9')
 const spread=new Map()
 noteSpread(spread,{account:'A',product_id:a.id,sku:'SZ9',size_label:'M'})
 const pool=(account)=>allocationPool([a],[],'M',undefined,{spread,account})
 assert.equal(pool('B').pool.length,1,'un seul autre compte : encore possible')
 noteSpread(spread,{account:'B',product_id:a.id,sku:'SZ9',size_label:'M'})
 assert.equal(pool('C').pool.length,0,'deux autres comptes : refusée')
 assert.equal(pool('C').skipped.daily,1)
 assert.equal(pool('A').pool.length,1,'le compte qui l’a déjà n’est pas un compte de plus')
 // Même SKU sur une autre fiche du catalogue : c’est la même robe.
 assert.equal(allocationPool([twin],[],'M',undefined,{spread,account:'C'}).skipped.daily,1)
 // Sans relevé du jour (anciens appels), aucune limite.
 assert.equal(allocationPool([a],[],'M',undefined,{account:'C'}).pool.length,1)
})

test('deux fois la même taille, plus une fois dans une autre taille : trois comptes au plus par jour',()=>{
 const now=new Date().toISOString()
 const sizes=['36 (S)','38 (M)','40/42 (L)','44 (XL)'].map(size=>({size,availability:'available',price:18,currency:'EUR',price_observed_at:now}))
 const dress=(id,sku)=>({id,supplier_id:'1',supplier_sku:sku,color:'Noir',sizes,collection_status:'ok',last_checked_at:now,created_at:now})
 const a=dress('10000000-0000-4000-8000-000000000001','SZ9'),twin=dress('10000000-0000-4000-8000-000000000002','sz9')
 const given=list=>{const spread=new Map();for(const [account,size_label] of list)noteSpread(spread,{account,product_id:a.id,sku:'SZ9',size_label});return spread}
 const pool=(list,size,p=a)=>allocationPool([p],[],size,undefined,{spread:given(list),account:'Z'})
 const twoM=[['A','M'],['B','M']]
 const refused=pool(twoM,'M')
 assert.equal(refused.pool.length,0,'M déjà donnée deux fois : pas une troisième fois en M')
 assert.match(refused.reasons.daily[0].detail,/2 comptes en M/)
 assert.equal(pool(twoM,'L').pool.length,1,'M deux fois : encore une fois en L')
 assert.equal(pool(twoM,'L',twin).pool.length,1,'même règle pour la fiche jumelle')
 assert.equal(pool(twoM,'M',twin).pool.length,0)
 const full=pool([...twoM,['C','L']],'XL')
 assert.equal(full.pool.length,0,'trois comptes servis : plus rien, même dans une autre taille')
 assert.match(full.reasons.daily[0].detail,/3 comptes/)
 assert.equal(pool([['A','M'],['B','L']],'M').pool.length,1,'une M et une L : la deuxième M passe')
 assert.equal(pool([['A','M'],['B','L'],['C','XL']],'S').pool.length,0)
 // La même taille écrite autrement reste la même taille.
 assert.equal(pool([['A','38 (M)'],['B','38']],'M').pool.length,0)
 // Taille inconnue : comptée comme la même, jamais une porte ouverte.
 assert.equal(pool([['A',null],['B','']],'L').pool.length,0)
})

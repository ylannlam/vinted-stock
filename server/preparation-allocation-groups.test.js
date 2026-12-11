import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {dailyGoals,distributeToday,listingSource} from './preparation-allocation.js'

// The Scalency listing read is covered by its own test.
listingSource.refresh=async()=>{}

const now=new Date().toISOString()
const makeProduct=n=>({id:'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SZ'+n,color:'Noir',sold:true,sizes:[{size:'40/42 (L)',availability:'available',price:18,currency:'EUR',price_observed_at:now}],collection_status:'completed',created_at:now,last_checked_at:now})

test('« Répartir pour tous » par groupes de trois : les compteurs transmis évitent de redonner la même robe au quatrième compte',async t=>{
 const old=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
 t.after(()=>{if(old===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=old})
 const names=[1,2,3,4,5,6].map(n=>'compte-'+n),owner={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'}
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:names.map(id=>({id,login:id,linked:true,agent:{paused:false}}))}))
 const products=[1,2,3,4,5,6].map(n=>({...makeProduct(n),created_at:'2026-01-0'+n+'T00:00:00Z'})),settings=new Map(),tasks=new Map()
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
 const skus=report=>report.flatMap(r=>r.product_ids.map(id=>products.find(p=>p.id===id).supplier_sku))
 // The screen sends three accounts per call.
 const first=await distributeToday(db,owner,{day:plan.day,accounts:rows.slice(0,3)})
 assert.deepEqual(skus(first),['SZ1','SZ2','SZ3'])
 const taken={}
 for(const result of first)for(const id of result.product_ids)taken[id]=(taken[id]||0)+1
 const second=await distributeToday(db,owner,{day:plan.day,accounts:rows.slice(3),taken})
 assert.deepEqual(skus(second),['SZ4','SZ5','SZ6'])
 assert.equal(new Set([...tasks.values()].map(t=>t.product_id)).size,6)
 // A replayed click (lost answer) gives back the same articles, so the counters can still be rebuilt.
 assert.deepEqual(skus(await distributeToday(db,owner,{day:plan.day,accounts:rows.slice(0,3)})),['SZ1','SZ2','SZ3'])
 for(const bad of [{x:1},{[products[0].id]:0},{[products[0].id]:'2'},[products[0].id]])
   await assert.rejects(distributeToday(db,owner,{day:plan.day,accounts:rows.slice(3),taken:bad}),/Compteurs de répartition invalides/)
})

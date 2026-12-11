import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {createClient} from '@supabase/supabase-js'
import {queueDuePriceChecks,duePriceReferences,recordNextPriceCheck} from './shein-price-cadence.js'

const now=Date.parse('2026-12-03T10:00:00Z')
const at=hours=>new Date(now-hours*3600000).toISOString()
const p=(id,n,age)=>({id,supplier_id:String(n),supplier_sku:'SZ'+n,supplier_url:'https://fr.shein.com/test-p-'+n+'.html',last_checked_at:at(age)})

test('un passage à douze heures rattrape une coupure, déduplique les alias et respecte les vérifications en cours ou en échec',()=>{
  const products=[p('a',100,12),p('b',200,11.999),p('c',300,42),p('d',400,21),p('e',500,15),p('f',600,54),p('archive',700,72)]
  const refs=new Map([['product:100','a'],['sku:sz100','a'],['sku:sz200','b'],['sku:sz300','c'],['product:400','d'],['sku:alias400','d'],['sku:sz500','e'],['sku:sz600','f'],['sku:unresolved',null]])
  const jobs=[
    {reference_key:'sku:alias400',status:'running',created_at:at(18)},
    {product_id:'e',status:'blocked',finished_at:at(11.99)},
    {product_id:'c',status:'failed',finished_at:at(12)},
    {reference_key:'sku:unresolved',status:'failed',finished_at:at(15)},
  ]
  const r=duePriceReferences({refs,products,jobs},now)
  assert.deepEqual(r.map(x=>x.reference_key),['sku:unresolved','product:600','product:300','product:100'])
  assert.deepEqual(r[3],{reference_key:'product:100',expected_supplier_id:'100',expected_sku:'SZ100',input:products[0].supplier_url})
})

test('le passage API relit le catalogue manuel, ignore les anciennes échéances et laisse les prêts déjà accordés au PC',async()=>{
  const products=[p('a',100,12.2),p('b',200,54),p('c',300,1)]
  const registered=['product:100','sku:sz100','sku:sz200','product:300']
  let queued=[],writes=[]
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop()
    if(table==='scalency_settings')return Response.json(registered.map(key=>({id:'supplier-catalog-entry:'+key})))
    if(table==='catalog_sku_links')return Response.json([])
    if(table==='catalog_products'&&init.method==='PATCH'){
      writes.push({id:q.get('id'),observed:q.get('last_checked_at'),state:q.get('collection_status'),next:JSON.parse(init.body).next_check_at})
      return new Response(null,{status:204})
    }
    if(table==='catalog_products')return Response.json(products)
    if(table==='catalog_collection_jobs'){
      assert.ok(q.get('or').includes('queued,running'))
      return Response.json([{reference_key:'sku:sz200',status:'running'},...queued.map(ref=>({...ref,status:'queued'}))])
    }
    assert.equal(table,'enqueue_catalog_collection');const refs=JSON.parse(init.body).p_refs
    queued.push(...refs);return Response.json(refs.length)
  }}})
  assert.equal(await queueDuePriceChecks(db,now),1)
  assert.equal(await queueDuePriceChecks(db,now),0)
  assert.deepEqual(queued.map(x=>x.expected_sku),['SZ100'])
  await recordNextPriceCheck(db,'a',at(2))
  assert.deepEqual(writes,[{id:'eq.a',observed:'eq.'+at(2),state:'eq.completed',next:at(-10)}])
})

test('la migration ramène les échéances déjà enregistrées à quatre heures depuis le dernier relevé',async()=>{
  const db=new PGlite()
  try{
    await db.exec("create table catalog_products(id uuid primary key,collection_status text,last_checked_at timestamptz,next_check_at timestamptz);insert into catalog_products values ('00000000-0000-0000-0000-000000000001','completed','2026-12-03 02:00:00Z','2026-12-03 11:00:00Z');")
    const sql=await readFile(new URL('../supabase/migrations/20261203104500_shein_four_hour_prices.sql',import.meta.url),'utf8')
    await db.exec(sql);await db.exec(sql)
    const result=await db.query("select next_check_at=last_checked_at+interval '4 hours' as ok from catalog_products")
    assert.equal(result.rows[0].ok,true)
  }finally{await db.close()}
})

test('la migration de 12 h repousse les échéances à douze heures après le dernier relevé',async()=>{
  const db=new PGlite()
  try{
    await db.exec("create table catalog_products(id uuid primary key,collection_status text,last_checked_at timestamptz,next_check_at timestamptz);insert into catalog_products values ('00000000-0000-0000-0000-000000000001','completed','2026-12-03 02:00:00Z','2026-12-03 06:00:00Z');")
    const sql=await readFile(new URL('../supabase/migrations/20261211150000_shein_twelve_hour_prices.sql',import.meta.url),'utf8')
    await db.exec(sql);await db.exec(sql)
    const result=await db.query("select next_check_at=last_checked_at+interval '12 hours' as ok from catalog_products")
    assert.equal(result.rows[0].ok,true)
  }finally{await db.close()}
})

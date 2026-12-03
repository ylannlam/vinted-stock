import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {preserveSizeReadings} from './collector.js'

test('pasted references take the next free slot, preserve the current lease and do not duplicate jobs',async()=>{
  const db=new PGlite()
  try{
    await db.exec("create role anon; create role authenticated; create role service_role;"+
      "create table catalog_library(sku text unique,supplier_id text unique,input text,source text,added_by uuid);"+
      "create table catalog_products(id uuid primary key,collection_status text,collection_message text);"+
      "create table catalog_collectors(id uuid primary key default gen_random_uuid(),enabled boolean default true,revoked_at timestamptz,expires_at timestamptz default now()+interval '1 day',last_seen_at timestamptz);"+
      "create table catalog_collection_jobs(id uuid primary key default gen_random_uuid(),reference_key text unique,input text,expected_sku text,expected_supplier_id text,status text default 'queued',created_at timestamptz default now(),attempts int default 0,collector_id uuid,lease uuid,lease_expires_at timestamptz,started_at timestamptz,message text,product_id uuid);"+
      "create function public.is_sold_catalog_reference(text,text) returns boolean language sql as $$select true$$;"+
      "create function public.enqueue_catalog_collection(jsonb) returns int language sql as $$with inserted as (insert into public.catalog_collection_jobs(reference_key,input,expected_supplier_id) select v->>'reference_key',v->>'input',v->>'expected_supplier_id' from jsonb_array_elements($1) v on conflict do nothing returning id) select count(*)::int from inserted$$;")
    await db.exec(await readFile(new URL('../supabase/migrations/20261201235500_shein_manual_priority.sql',import.meta.url),'utf8'))
    const {id}=(await db.query('insert into catalog_collectors default values returning id')).rows[0]
    await db.exec("insert into catalog_collection_jobs(reference_key,created_at) values ('older refresh',now()-interval '1 hour')")
    const input=[{reference_key:'product:466948305',input:'https://fr.shein.com/Test-p-466948305.html',expected_supplier_id:'466948305'}]
    const submit=()=>db.query("select library_add_references($1,'manual',$2) n",[JSON.stringify(input),id])
    const claim=async()=>(await db.query('select claim_manual_catalog_collection($1) result',[id])).rows[0].result
    assert.equal((await submit()).rows[0].n,1)
    assert.equal((await submit()).rows[0].n,0)
    const first=await claim()
    assert.equal(first.job.reference_key,input[0].reference_key)
    assert.equal((await claim()).job.lease,first.job.lease)
    await db.exec("update catalog_collection_jobs set status='completed' where reference_key='product:466948305'")
    assert.equal(await claim(),null)
    await db.exec('update catalog_collectors set enabled=false')
    assert.deepEqual(await claim(),{paused:true,job:null})
    assert.equal((await db.query("select has_function_privilege('authenticated','public.claim_manual_catalog_collection(uuid)','execute') ok")).rows[0].ok,false)
  }finally{await db.close()}
})

test('an older extension cannot silently erase measurements or renew an old size price',()=>{
  const base={supplier_sku:'sku',color:'Vert',sizes:[{size:'1XL',availability:'available'}]}
  const prior={...base,sizes:[{size:'1XL',price:42,currency:'EUR',price_observed_at:'2026-01-03T08:00:00Z',measures:[{name:'Buste',value:'110 cm'}]}]}
  const [size]=preserveSizeReadings(base,prior).sizes
  assert.equal(size.price_observed_at,prior.sizes[0].price_observed_at)
  assert.deepEqual(size.measures,prior.sizes[0].measures)
  assert.equal(preserveSizeReadings({...base,color:'Noir'},prior).sizes[0].price,undefined)
  assert.equal(preserveSizeReadings({...base,sizes:[{...base.sizes[0],price_checked:true}]},prior).sizes[0].price,undefined)
  const observation={...base.sizes[0],price:49,currency:'EUR',price_observed_at:'2026-01-03T09:00:00Z'}
  assert.equal(preserveSizeReadings({...base,sizes:[observation]},prior).sizes[0].price,49)
  const other={...prior,sizes:[{...prior.sizes[0],quote_color:'Noir'}]}
  assert.equal(preserveSizeReadings(base,other).sizes[0].price,undefined)
})

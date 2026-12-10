import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {collectionReferences} from '../src/lib/collector.js'
import {listingFacts} from '../src/lib/library.js'
import {createClient} from '@supabase/supabase-js'
import {needsFixing,preparationList} from './shein-preparations.js'

test('les deux files de photos sont paginées et comptées pour le compte sélectionné parmi les comptes Scalency actifs',async t=>{
 const oldKey=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
 t.after(()=>{if(oldKey===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=oldKey})
 t.mock.method(globalThis,'fetch',async url=>{
   assert.match(String(url),/\/accounts/)
   return Response.json({data:[{id:'a',login:'Alpha',linked:true,agent:{paused:false}},{id:'b',login:'Beta',linked:true,agent:{paused:false}},
     {id:'old',linked:false,login:'Ancien'},{id:'banned',linked:true,banned:true,login:'Suspendu'}]})
 })

 const requests=[]
 const db=createClient('https://example.test','anon',{global:{fetch:async(url,init)=>{
   const u=new URL(url),q=u.searchParams
   if(u.pathname.endsWith('/vinted_accounts'))return Response.json([],{headers:{'content-range':'*/0'}})
   if(u.pathname.endsWith('/scalency_settings'))return Response.json([])
   if(u.pathname.endsWith('/shein_preparations')&&q.get('submitted_at')==='is.null'&&!q.has('account'))return Response.json([])
   if(u.pathname.endsWith('/listing_drafts')&&q.has('payload->batch->>status'))return Response.json([])
   if(u.pathname.endsWith('/listing_drafts'))return Response.json([{id:'one',owner_id:'owner',state:'draft',batch_status:'review'}])
   assert.ok(u.pathname.endsWith('/shein_preparations'))
   assert.equal(q.get('account'),'eq.a')
   const done=q.get('submitted_at')==='not.is.null'
   requests.push([init.method,q.get('submitted_at'),q.get('offset')])
   const rows=done?[{id:'one',account:'a',submitted_at:'2026-12-01'}]:[]
   return new Response(init.method==='HEAD'?null:JSON.stringify(rows),{status:200,headers:{'content-type':'application/json','content-range':done?'0-0/25':'*/0'}})
 }}})
 const pending=await preparationList(db,'a',0)
 assert.equal(pending.account,'a')
 assert.deepEqual(pending.groups.map(g=>[g.remote_id,g.count]),[['a',0],['b',0]])
 assert.deepEqual([pending.total,pending.submitted],[0,25])
 assert.deepEqual(pending.waitingLots,[])
 const done=await preparationList(db,'a',1,'submitted','owner')
 assert.equal(done.rows[0].account,'a')
 assert.equal(done.rows[0].can_open_draft,true)
 assert.equal(done.rows[0].draft_status,'review')
 assert.deepEqual(requests.sort(),[['HEAD','not.is.null',null],['GET','not.is.null','24']].sort())
 assert.equal((await preparationList(db,'old')).account,'a')
 await assert.rejects(preparationList(db,'a',0,'published'),/Étape/)
 assert.equal((await preparationList(db,'a',1,'submitted','someone-else')).rows[0].can_open_draft,false)
})

test('« À corriger » sort de la file les photos mises de côté et les annonces en échec, sans bloquer les autres robes',async t=>{
 const oldKey=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
 t.after(()=>{if(oldKey===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=oldKey})
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{id:'a',login:'Alpha',linked:true,agent:{paused:false}}]}))
 const ready=[{id:'11111111-1111-4111-8111-111111111111',account:'a',sku:'S1',size_label:'M',created_at:'2026-12-01'},
   {id:'22222222-2222-4222-8222-222222222222',account:'a',sku:'S2',size_label:'M',created_at:'2026-12-02'}]
 const failed='33333333-3333-4333-8333-333333333333'
 const db=createClient('https://example.test','anon',{global:{fetch:async url=>{
   const u=new URL(url),q=u.searchParams
   if(u.pathname.endsWith('/vinted_accounts'))return Response.json([],{headers:{'content-range':'*/0'}})
   if(u.pathname.endsWith('/scalency_settings'))return Response.json(q.get('id')?.startsWith('in.')?[{id:'preparation-photos:'+ready[0].id}]:[])
   if(u.pathname.endsWith('/listing_drafts'))return Response.json(q.has('payload->batch->>status')?[{id:failed,account:'a',missing:['Bio refusée']}]:[])
   if(u.pathname.endsWith('/shein_preparations')&&q.get('submitted_at')==='is.null'&&!q.has('account'))return Response.json(ready)
   if(u.pathname.endsWith('/shein_preparations')&&q.get('select')==='id')return Response.json([{id:failed}])
   if(u.pathname.endsWith('/shein_preparations')&&q.has('id'))return Response.json([...ready,{id:failed,account:'a',sku:'S3',size_label:'M',submitted_at:'2026-12-03'}].filter(r=>q.get('id').includes(r.id)))
   return Response.json([],{headers:{'content-range':'*/0'}})
 }}})
 const flagged=await needsFixing(db,ready)
 assert.deepEqual([...flagged.staged],[ready[0].id])
 assert.deepEqual(flagged.listings.map(d=>[d.id,d.missing]),[[failed,['Bio refusée']]])
 assert.equal(flagged.fix.get('a'),2)
 assert.equal((await needsFixing(db,[])).fix.get('a'),1)
})

test('250 inputs are accepted only in the library and legacy body measurements are omitted',()=>{
  const text=Array.from({length:250},(_,i)=>'SZTEST'+i).join('\n')
  assert.equal(collectionReferences(text,250).length,250)
  assert.throws(()=>collectionReferences(text))
  assert.deepEqual(listingFacts({details:[{name:'Taille · Tour de taille',value:'L · 90'}]},'L').measures,[])
})

test('library refresh, allocation, shortage, replay and shared draft completion',async()=>{
  const db=new PGlite()
  const exec=sql=>db.exec(sql)
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows
  const owner='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
  try{
    await exec(`create role anon;create role authenticated;create role service_role;
      create table profiles(id uuid primary key);
      create table catalog_products(id uuid primary key default gen_random_uuid(),supplier_id text,supplier_sku text,title text,supplier_url text,
        last_checked_at timestamptz,next_check_at timestamptz,collection_status text,sizes jsonb,created_at timestamptz default now(),updated_at timestamptz default now());
      create table catalog_library(sku text,supplier_id text,input text,source text,added_by uuid,id uuid default gen_random_uuid(),created_at timestamptz default now());
      create table catalog_collection_jobs(id uuid,expected_sku text,expected_supplier_id text,status text,product_id uuid,created_at timestamptz);
      create table scalency_records(kind text,remote_id text,account text,payload jsonb);
      create table scalency_settings(id text,value jsonb);
      create table scalency_lot_entries(draft_id uuid,job_id text,status text,lot_id text,sku text);
      create table scalency_publication_lots(id text,account text);
      create table scalency_posted_catalog(account_id text,product_id uuid,sku text);
      create table listing_drafts(id uuid primary key,owner_id uuid,fields jsonb,catalog_product_id uuid,photos jsonb,payload jsonb,state text default 'draft',published_at timestamptz,vinted_id text);
      create table queued_refs(refs jsonb);
      create function enqueue_catalog_collection(refs jsonb) returns integer language plpgsql as $$begin insert into public.queued_refs values(refs);return jsonb_array_length(refs);end$$;
      `)
    await exec(await readFile(new URL('../supabase/migrations/20261201182544_shein_library_work.sql',import.meta.url),'utf8'))
    await rows('insert into profiles values($1)',[owner])
    await exec(`insert into scalency_records values ('accounts','a',null,'{"linked":true}'),('accounts','b',null,'{"linked":true}');
      insert into scalency_settings values('listing-size:a','{"size":"L"}'),('listing-size:b','{"size":"L"}');
      insert into catalog_products(supplier_sku,supplier_id,supplier_url,sizes,collection_status,last_checked_at)
      select 'sku'||i,i::text,'https://fr.shein.com/d-p-'||i||'.html','[{"size":"40/42 (L)","availability":"available"}]','completed',now() from generate_series(1,7) i;
      insert into catalog_library(sku,input,source) select supplier_sku,supplier_sku,'manual' from catalog_products;
      insert into scalency_posted_catalog values('a',null,'SKU1');
      insert into scalency_records values ('jobs','j1','a','{"type":"publish","status":"queued","refs":{"sku":"sku2"}}');
      update catalog_products set sizes='[{"size":"L","availability":"unavailable"}]' where supplier_sku='sku3';`)
    const goals=[{account:'a',target:3},{account:'b',target:2}]
    const allocate=async g=>(await rows('select shein_allocate($1,$2,$3) r',[['a','b'],g===null?null:JSON.stringify(g),owner]))[0].r
    let report=await allocate(goals)
    assert.deepEqual(report.map(r=>r.assigned),[2,2])
    assert.equal((await rows("select count(distinct product_id)::int n from shein_preparations"))[0].n,4)
    assert.equal((await rows("select count(*)::int n from shein_preparations where account='a' and sku in ('sku1','sku2','sku3')"))[0].n,0)
    assert.deepEqual((await allocate(goals)).map(r=>r.assigned),[0,0])
    report=await allocate([{account:'b',target:20}])
    assert.ok(report.find(r=>r.account==='b').missing>0)
    const [task]=await rows("select * from shein_preparations where account='a' limit 1")
    const photos=JSON.stringify([{path:'agreed-path'}])
    await rows('insert into shein_preparation_uploads values($1,$2)',['agreed-path',task.id])
    await rows("update catalog_products set sizes='[]' where id=$1",[task.product_id])
    await assert.rejects(rows('select shein_submit_task($1,$2,$3)',[task.id,photos,'49.90']),/size_unconfirmed/)
    await rows(`update catalog_products set sizes='[{"size":"L","availability":"available"}]' where id=$1`,[task.product_id])
    for(let i=0;i<2;i++)await rows('select shein_submit_task($1,$2,$3)',[task.id,photos,'49.90'])
    assert.equal((await rows('select count(*)::int n from listing_drafts'))[0].n,1)
    assert.equal((await rows("select count(*)::int n from shein_work_in_progress where account='a'"))[0].n,3)
    assert.equal((await rows('select bool_and(next_check_at between last_checked_at+interval \'6 hours\' and last_checked_at+interval \'10 hours\') ok from catalog_products'))[0].ok,true)
    await exec("update catalog_products set last_checked_at=now()-interval '11 hours' where supplier_sku='sku1'")
    assert.equal((await rows('select queue_library_sources() n'))[0].n,1)
    assert.equal((await rows("select refs->0->>'expected_sku' sku from queued_refs order by ctid desc limit 1"))[0].sku,'sku1')
    assert.equal((await rows("select shein_add_batch((select jsonb_agg(jsonb_build_object('expected_sku','new'||i,'input','new'||i)) from generate_series(1,250)i),'manual',$1) n",[owner]))[0].n,250)
    assert.equal((await rows("select has_function_privilege('authenticated','public.shein_allocate(text[],jsonb,uuid)','execute') yes"))[0].yes,false)
  }finally{await db.close()}
})

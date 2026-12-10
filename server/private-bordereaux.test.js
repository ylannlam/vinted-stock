import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

const BASE='https://abc.supabase.co/storage/v1/object/public/bordereaux/'

test('les bordereaux deviennent privés et les liens publics deviennent des chemins exacts',async()=>{
  const db=new PGlite()
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create function public.get_my_role() returns text language sql as $$select 'stock'$$;
      create schema storage;
      create table storage.buckets(id text primary key,public boolean);
      create table storage.objects(bucket_id text,name text);
      alter table storage.objects enable row level security;
      create policy "Public read bordereaux" on storage.objects for select using (bucket_id='bordereaux');
      create policy "Public read photos" on storage.objects for select using (bucket_id='photos');
      insert into storage.buckets values('bordereaux',true),('photos',true);
      insert into storage.objects values('bordereaux','1-a.pdf'),('bordereaux','2-b.pdf');
      create table public.items(id int primary key,bordereau_url text);
      insert into public.items values
        (1,'${BASE}1-a.pdf'),(2,'${BASE}1-a.pdf'),(3,'${BASE}2-b.pdf?t=9'),
        (4,'${BASE}absent.pdf'),(5,'deja-un-chemin.pdf'),(6,null);
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261210140100_private_bordereaux.sql',import.meta.url),'utf8'))
    const rows=(await db.query('select id,bordereau_url from public.items order by id')).rows.map(r=>r.bordereau_url)
    assert.deepEqual(rows,['1-a.pdf','1-a.pdf','2-b.pdf',`${BASE}absent.pdf`,'deja-un-chemin.pdf',null])
    const buckets=(await db.query('select id,public from storage.buckets order by id')).rows
    assert.deepEqual(buckets,[{id:'bordereaux',public:false},{id:'photos',public:true}])
    const policies=(await db.query(`select policyname,roles::text from pg_policies where tablename='objects' order by policyname`)).rows
    assert.deepEqual(policies.map(p=>p.policyname),['Public read photos','bordereaux_delete','bordereaux_read','bordereaux_upload'])
    assert.ok(policies.filter(p=>p.policyname.startsWith('bordereaux_')).every(p=>p.roles==='{authenticated}'))
    // Rejouer la migration ne casse rien.
    await db.exec(await readFile(new URL('../supabase/migrations/20261210140100_private_bordereaux.sql',import.meta.url),'utf8'))
  }finally{await db.close()}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

const A='00000000-0000-0000-0000-00000000000a',B='00000000-0000-0000-0000-00000000000b',C='00000000-0000-0000-0000-00000000000c'
const migration=name=>readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8')
async function database(){
  const db=new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role; set check_function_bodies=off;
    create table public.commandes(id uuid primary key,status text,tracking_number text,deleted_at timestamptz);
    create table public.items(id uuid primary key,commande_id uuid,size text,photo_url text,shein_url text,emplacement text,status text not null,
      deleted_at timestamptz,sold_at timestamptz,sent_at timestamptz,bordereau_url text);
    create table public.shein_orders(ref text primary key,order_date date,shipment_observations jsonb,observed_at timestamptz);
    create table public.shein_order_items(id text primary key,order_ref text,sku text,size text,color text,title text,photo text,product_url text,quantity integer,present boolean default true);
    create table public.scalency_records(kind text,remote_id text,account text,payload jsonb);
    create table public.catalog_products(supplier_id text,supplier_sku text,title text);`)
  await db.exec(await migration('20261130172000_shared_parcel_returns.sql'))
  await db.exec(await migration('20261210150000_cancel_shein_return_request.sql'))
  await db.exec(`
    insert into public.shein_order_items(id,order_ref,sku,size,color,quantity) values('line','REF','SKU1','M','noir',3);
    insert into public.items(id,size,emplacement,status) values('${A}','M','A1','en_stock'),('${B}','M','A2','en_stock'),('${C}','M','A3','en_stock');
    insert into public.shein_receipts(stock_id,supplier_line,unit_no,tracking,delivered_on,eligible) values
      ('${A}','line',1,'T1','2026-12-01',null),('${B}','line',2,'T1','2026-12-01',true),('${C}','line',3,'T1','2026-12-01',null);`)
  return db
}
const change=(db,op,id,revision)=>db.query('select public.shein_logistics_change($1,$2::jsonb) as r',[op,JSON.stringify({id,revision})])
const cancel=(db,id,revision)=>db.query('select public.shein_cancel_return_request($1,$2) as r',[id,revision])
const state=async(db,id)=>(await db.query(`select r.return_stage,r.eligible,r.revision,i.status,i.emplacement from public.shein_receipts r join public.items i on i.id=r.stock_id where r.stock_id=$1`,[id])).rows[0]
const fails=(promise,code)=>assert.rejects(promise,err=>err.message.includes(code))

test('une demande de retour annulée avant dépôt rend la pièce au stock à revendre avec ses conditions',async()=>{
  const db=await database()
  try{
    await change(db,'requested',A,1)
    assert.deepEqual(await state(db,A),{return_stage:'requested',eligible:true,revision:2,status:'retour_shein',emplacement:'A1'})
    await fails(cancel(db,A,1),'piece_modifiee')
    await cancel(db,A,2)
    assert.deepEqual(await state(db,A),{return_stage:null,eligible:null,revision:3,status:'en_stock',emplacement:'A1'})
    await fails(cancel(db,A,3),'piece_modifiee')
    await change(db,'requested',B,1);await cancel(db,B,2)
    assert.equal((await state(db,B)).eligible,true)
    // A request made before the migration has no history: eligibility becomes unknown, not forced to true.
    await change(db,'requested',B,3)
    await db.query(`update public.shein_receipts set return_previous=null where stock_id=$1`,[B])
    await cancel(db,B,4)
    assert.equal((await state(db,B)).eligible,null)
  }finally{await db.close()}
})

test('après dépôt ou remboursement, l’annulation est refusée sans rien modifier',async()=>{
  const db=await database()
  try{
    await change(db,'requested',C,1);await change(db,'deposited',C,2)
    await fails(cancel(db,C,3),'piece_modifiee')
    assert.deepEqual(await state(db,C),{return_stage:'deposited',eligible:true,revision:3,status:'retour_shein',emplacement:null})
    await fails(cancel(db,'00000000-0000-0000-0000-0000000000ff',1),'')
  }finally{await db.close()}
})

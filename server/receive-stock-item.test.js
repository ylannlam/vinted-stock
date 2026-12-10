import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

const ORDER='00000000-0000-0000-0000-00000000000c'
const A='00000000-0000-0000-0000-00000000000a', B='00000000-0000-0000-0000-00000000000b'
const LOOSE='00000000-0000-0000-0000-0000000000f1', OTHER='00000000-0000-0000-0000-0000000000f2'

async function database(){
  const db=new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create function public.get_my_role() returns text language sql as $$select nullif(current_setting('test.role',true),'')$$;
    create table public.commandes(id uuid primary key,status text not null default 'en_attente',deleted_at timestamptz);
    create table public.items(id uuid primary key,commande_id uuid references public.commandes(id),status text not null,emplacement text,deleted_at timestamptz);
    insert into public.commandes(id) values('${ORDER}');
    insert into public.items(id,commande_id,status) values('${A}','${ORDER}','a_recevoir'),('${B}','${ORDER}','a_recevoir'),('${LOOSE}',null,'a_recevoir');
    insert into public.items(id,status,emplacement) values('${OTHER}','en_stock','B7');
    select set_config('test.role','stock',false);
  `)
  await db.exec(await readFile(new URL('../supabase/migrations/20261210140000_receive_stock_item.sql',import.meta.url),'utf8'))
  return db
}
const receive=async(db,item,slot)=>(await db.query('select public.receive_stock_item($1,$2) as r',[item,slot])).rows[0].r
const fails=async(promise,code)=>{await assert.rejects(promise,err=>err.message.includes(code))}
const status=async(db,table,id)=>(await db.query(`select status from public.${table} where id=$1`,[id])).rows[0].status

test('la commande passe en reçue seulement à la dernière pièce, sans dépendre de l’écran',async()=>{
  const db=await database()
  try{
    const first=await receive(db,A,' A1 ')
    assert.equal(first.order_received,false)
    assert.equal(first.item.status,'en_stock');assert.equal(first.item.emplacement,'A1')
    assert.equal(await status(db,'commandes',ORDER),'en_attente')
    const last=await receive(db,B,'')
    assert.equal(last.order_received,true)
    assert.equal(last.item.emplacement,null)
    assert.equal(await status(db,'commandes',ORDER),'recue')
  }finally{await db.close()}
})

test('un emplacement occupé, insensible à la casse, est refusé sans rien modifier',async()=>{
  const db=await database()
  try{
    await fails(receive(db,A,'b7'),'slot_occupied')
    assert.equal(await status(db,'items',A),'a_recevoir')
    await receive(db,A,'C1')
    await fails(receive(db,B,'c1'),'slot_occupied')
    assert.equal(await status(db,'commandes',ORDER),'en_attente')
  }finally{await db.close()}
})

test('une pièce déjà reçue ou une commande close signale un changement',async()=>{
  const db=await database()
  try{
    await receive(db,A,'D1')
    await fails(receive(db,A,'D2'),'order_changed')
    await db.exec(`update public.commandes set status='recue' where id='${ORDER}'`)
    await fails(receive(db,B,'D3'),'order_changed')
    assert.equal(await status(db,'items',B),'a_recevoir')
  }finally{await db.close()}
})

test('la réception de toute la commande garde son comportement avec le nouvel ordre des verrous',async()=>{
  const db=await database()
  const order=slots=>db.query('select * from public.receive_stock_order($1,$2)',[ORDER,slots])
  try{
    await fails(order({[A]:'b7',[B]:'F2'}),'slot_occupied')
    await fails(order({[A]:'F1',[B]:'f1'}),'slot_occupied')
    await fails(order({[A]:'F1'}),'order_changed')
    assert.equal(await status(db,'items',A),'a_recevoir')
    assert.equal((await order({[A]:'F1',[B]:'F2'})).rows.length,2)
    assert.equal(await status(db,'commandes',ORDER),'recue')
    await fails(order({[A]:'F1',[B]:'F2'}),'order_changed')
  }finally{await db.close()}
})

test('pièce sans commande, pièce inconnue, emplacement trop long et rôle non autorisé',async()=>{
  const db=await database()
  try{
    assert.equal((await receive(db,LOOSE,'E1')).order_received,false)
    await fails(receive(db,'00000000-0000-0000-0000-000000000999','E2'),'not_found')
    await fails(receive(db,A,'x'.repeat(41)),'invalid_slots')
    await db.exec(`select set_config('test.role','employe',false)`)
    await fails(receive(db,A,'E3'),'forbidden')
    assert.equal(await status(db,'items',A),'a_recevoir')
  }finally{await db.close()}
})

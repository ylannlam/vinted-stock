-- Receiving a single piece is atomic: slot check, piece status and order status
-- are written together. Lock order: slot lock 721985, then the order row, then
-- the piece — the slot lock comes first, as in the parcel scan, so the two flows
-- cannot wait on each other. Two operators receiving the last two pieces of the
-- same order are serialized and the second one closes the order.
create or replace function public.receive_stock_item(p_item uuid,p_slot text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_order uuid; slot text:=nullif(trim(coalesce(p_slot,'')),''); received public.items; closed boolean:=false;
begin
 if coalesce(public.get_my_role(),'') not in ('admin','stock') then raise exception 'forbidden' using errcode='42501'; end if;
 if slot is not null and length(slot)>40 then raise exception 'invalid_slots'; end if;
 perform pg_advisory_xact_lock(721985);
 select commande_id into v_order from public.items where id=p_item and deleted_at is null;
 if not found then raise exception 'not_found'; end if;
 if v_order is not null then
  perform 1 from public.commandes where id=v_order and deleted_at is null and status='en_attente' for update;
  if not found then raise exception 'order_changed'; end if;
 end if;
 perform 1 from public.items where id=p_item and deleted_at is null and status='a_recevoir' and commande_id is not distinct from v_order for update;
 if not found then raise exception 'order_changed'; end if;
 if slot is not null and exists(select 1 from public.items where id<>p_item and deleted_at is null and status<>'envoye' and lower(trim(emplacement))=lower(slot)) then
  raise exception 'slot_occupied';
 end if;
 update public.items set status='en_stock',emplacement=slot where id=p_item returning * into received;
 if v_order is not null and not exists(select 1 from public.items where commande_id=v_order and status='a_recevoir' and deleted_at is null) then
  update public.commandes set status='recue' where id=v_order;
  closed:=true;
 end if;
 return jsonb_build_object('item',to_jsonb(received),'order_received',closed);
end $$;
revoke all on function public.receive_stock_item(uuid,text) from public,anon;
grant execute on function public.receive_stock_item(uuid,text) to authenticated,service_role;

-- Whole-order reception now takes the slot lock first too (it used to lock the
-- order before it), so it cannot deadlock with a single-piece reception.
create or replace function public.receive_stock_order(p_id uuid,p_slots jsonb)
returns setof public.items language plpgsql security invoker set search_path='' as $$
declare row_item public.items; slot text; expected int;
begin
 if coalesce(public.get_my_role(),'') not in ('admin','stock') then raise exception 'forbidden' using errcode='42501'; end if;
 if jsonb_typeof(p_slots)<>'object' or p_slots='{}'::jsonb then raise exception 'invalid_slots'; end if;
 if exists(select 1 from jsonb_each_text(p_slots) group by lower(trim(value)) having count(*)>1) then raise exception 'slot_occupied'; end if;
 perform pg_advisory_xact_lock(721985);
 perform 1 from public.commandes where id=p_id and deleted_at is null and status='en_attente' for update;
 if not found then raise exception 'order_changed'; end if;
 select count(*) into expected from public.items where commande_id=p_id and status='a_recevoir' and deleted_at is null;
 if expected<>(select count(*) from jsonb_object_keys(p_slots)) then raise exception 'order_changed'; end if;
 for row_item in select * from public.items where commande_id=p_id and status='a_recevoir' and deleted_at is null order by id for update loop
   slot:=trim(p_slots->>row_item.id::text);
   if slot is null or length(slot)<1 or length(slot)>40 then raise exception 'invalid_slots'; end if;
   if exists(select 1 from public.items where id<>row_item.id and deleted_at is null and status<>'envoye' and lower(trim(emplacement))=lower(slot)) then raise exception 'slot_occupied'; end if;
   update public.items set status='en_stock',emplacement=slot where id=row_item.id;
 end loop;
 update public.commandes set status='recue' where id=p_id;
 return query select * from public.items where commande_id=p_id and deleted_at is null;
end $$;
revoke all on function public.receive_stock_order(uuid,jsonb) from public,anon;
grant execute on function public.receive_stock_order(uuid,jsonb) to authenticated,service_role;

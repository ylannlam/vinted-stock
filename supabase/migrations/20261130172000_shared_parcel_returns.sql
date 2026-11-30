-- Shared physical inventory for both workspaces. One receipt per supplier unit.
alter table public.items add column if not exists receipt_title text, add column if not exists receipt_sku text;
alter table public.items drop constraint if exists items_size_check;
alter table public.items add constraint items_size_check check (size in ('XS','S','M','L','XL','XXL') or (receipt_sku is not null and length(trim(size)) between 1 and 80));
alter table public.items drop constraint if exists items_status_check;
alter table public.items add constraint items_status_check check(status in ('en_stock','vendu','envoye','a_recevoir','retour_shein'));

alter table public.shein_order_items add column if not exists return_observation jsonb;
create table if not exists public.shein_receipts (
  stock_id uuid primary key references public.items(id) on delete restrict,
  supplier_line text not null references public.shein_order_items(id),
  unit_no integer not null check(unit_no between 1 and 200),
  tracking text not null, delivered_on date not null,
  eligible boolean, return_by date, return_stage text check(return_stage in ('requested','deposited','refunded')),
  account text, sale text, sale_line text, sale_slot integer,
  revision integer not null default 1, updated_at timestamptz not null default now(),
  unique(supplier_line,unit_no), unique(account,sale,sale_line,sale_slot),
  check(num_nonnulls(account,sale,sale_line,sale_slot) in (0,4))
);
alter table public.shein_receipts enable row level security;
revoke all on public.shein_receipts from public,anon,authenticated;
grant select,insert,update on public.shein_receipts to service_role;

create or replace function public.shein_record_return_terms(p_ref text,p_at timestamptz,p_terms jsonb) returns void
language sql security invoker set search_path='' as $$
  update public.shein_order_items i set return_observation=t.observation
  from jsonb_to_recordset(p_terms) t(id text,observation jsonb), public.shein_orders o
  where i.id=t.id and i.order_ref=p_ref and o.ref=p_ref and o.observed_at=p_at;
$$;
revoke all on function public.shein_record_return_terms(text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.shein_record_return_terms(text,timestamptz,jsonb) to service_role;

create or replace function public.shein_lookup_tracking(p_tracking text) returns jsonb
language sql stable security invoker set search_path='' as $$
select coalesce(jsonb_agg(jsonb_build_object('ref',o.ref,'order_date',o.order_date,'parcel',p,
  'parcel_count',jsonb_array_length(o.shipment_observations),
  'articles',(select coalesce(jsonb_agg(to_jsonb(i) order by i.title,i.id),'[]') from public.shein_order_items i
              where i.order_ref=o.ref and i.present),
  'legacy',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'sku',coalesce(s.receipt_sku,cp.supplier_sku),
                      'size',s.size,'location',s.emplacement,'title',coalesce(s.receipt_title,cp.title),
                      'url',s.shein_url)),'[]')
             from public.commandes c join public.items s on s.commande_id=c.id left join public.catalog_products cp on cp.supplier_id=public.scalency_supplier_id(s.shein_url)
             where upper(trim(c.tracking_number))=upper(trim(p_tracking)) and c.deleted_at is null and s.deleted_at is null
               and s.status in ('a_recevoir','en_stock','vendu')
               and not exists(select from public.shein_receipts r where r.stock_id=s.id))
) order by o.ref),'[]') from public.shein_orders o cross join lateral jsonb_array_elements(o.shipment_observations) p
where upper(trim(p->>'tracking_number'))=upper(trim(p_tracking));
$$;

create or replace function public.shein_logistics_change(p_op text,p_data jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare
  r public.shein_receipts%rowtype; i public.shein_order_items%rowtype; physical public.items%rowtype;
  parcel jsonb; parcel_count integer; unit integer; slot integer; qty integer; ord jsonb; ln jsonb;
  acct text:=nullif(p_data->>'account',''); sale_id text:=nullif(p_data->>'sale',''); line_id text:=nullif(p_data->>'sale_line','');
  loc text:=nullif(trim(p_data->>'location'),''); delivery date:=(p_data->>'delivered_on')::date;
  today date:=(now() at time zone 'Europe/Paris')::date; track text:=upper(trim(p_data->>'tracking'));
  legacy uuid:=(p_data->>'legacy')::uuid; available uuid[];
begin
  -- Same location lock as receive_stock_order; serializes scans, moves and assignment of a sale slot.
  perform pg_advisory_xact_lock(721985);
  if p_op='receive' then
    select * into strict i from public.shein_order_items where id=p_data->>'supplier_line' and present for share;
    unit:=(p_data->>'unit')::integer;
    if unit is null or unit not between 1 and i.quantity then raise exception 'quantite_invalide'; end if;
    select * into r from public.shein_receipts where supplier_line=i.id and unit_no=unit;
    if found then
      if r.tracking<>track then raise exception 'piece_deja_recue'; end if;
      return r.stock_id;
    end if;
    select p,jsonb_array_length(o.shipment_observations) into strict parcel,parcel_count from public.shein_orders o
      cross join lateral jsonb_array_elements(o.shipment_observations) p
      where o.ref=i.order_ref and upper(trim(p->>'tracking_number'))=track;
    if delivery is null or delivery>today or delivery<(select order_date from public.shein_orders where ref=i.order_ref)
      then raise exception 'date_livraison_invalide'; end if;
    if loc is null or length(loc)>40 then raise exception 'emplacement_requis'; end if;
    if jsonb_array_length(coalesce(parcel->'skus','[]'))>0 and not exists(
      select from jsonb_array_elements_text(parcel->'skus') s where lower(s)=lower(i.sku))
      then raise exception 'mauvais_colis'; end if;
    if parcel_count>1 and not coalesce((p_data->>'verified')::boolean,false) then raise exception 'contenu_a_confirmer'; end if;

    select array_agg(s.id) into available from public.commandes c join public.items s on s.commande_id=c.id left join public.catalog_products cp on cp.supplier_id=public.scalency_supplier_id(s.shein_url)
    where upper(trim(c.tracking_number))=track and c.deleted_at is null and s.deleted_at is null
      and s.status in ('a_recevoir','en_stock','vendu')
      and not exists(select from public.shein_receipts sr where sr.stock_id=s.id)
      and (coalesce(nullif(s.receipt_sku,''),nullif(cp.supplier_sku,'')) is null or
           lower(coalesce(nullif(s.receipt_sku,''),cp.supplier_sku))=lower(i.sku))
      and app_private.shein_size(s.size)=app_private.shein_size(i.size);
    if legacy is not null and not (legacy=any(coalesce(available,'{}'::uuid[]))) then raise exception 'piece_modifiee'; end if;
    if legacy is null and cardinality(available)>0 and not coalesce((p_data->>'separate')::boolean,false)
      then raise exception 'stock_existant'; end if;
    if exists(select from public.items where deleted_at is null and status<>'envoye' and
      lower(trim(emplacement))=lower(loc) and id is distinct from legacy) then raise exception 'emplacement_occupe'; end if;
    if legacy is null then
      insert into public.items(size,photo_url,shein_url,emplacement,receipt_title,receipt_sku,status)
        values(coalesce(nullif(i.size,''),'Non renseignée'),i.photo,i.product_url,loc,i.title,i.sku,'en_stock') returning * into physical;
    else
      update public.items set status=case when status='a_recevoir' then 'en_stock' else status end,
        emplacement=loc,receipt_title=i.title,receipt_sku=i.sku where id=legacy and deleted_at is null
        and status in ('a_recevoir','en_stock','vendu') returning * into strict physical;
    end if;
    insert into public.shein_receipts(stock_id,supplier_line,unit_no,tracking,delivered_on)
      values(physical.id,i.id,unit,track,delivery) returning * into r;
    if physical.commande_id is not null and not exists(select from public.items where commande_id=physical.commande_id and status='a_recevoir' and deleted_at is null) then
      update public.commandes set status='recue' where id=physical.commande_id and status='en_attente';
    end if;
    if sale_id is null then return r.stock_id; end if;
  else
    select * into strict r from public.shein_receipts where stock_id=(p_data->>'id')::uuid for update;
    select * into strict physical from public.items where id=r.stock_id and deleted_at is null for update;
    if r.revision is distinct from (p_data->>'revision')::integer then raise exception 'piece_modifiee'; end if;
    select * into strict i from public.shein_order_items where id=r.supplier_line;
  end if;

  if p_op in ('receive','assign') then
    if r.return_stage is not null or r.sale is not null or (physical.status<>'en_stock' and not (p_op='receive' and physical.status='vendu')) then raise exception 'piece_modifiee'; end if;
    select payload into strict ord from public.scalency_records where kind='orders' and remote_id=sale_id
      and (account=acct or payload->>'account'=acct) for share;
    select v into strict ln from jsonb_array_elements(ord->'items') v where v->>'id'=line_id;
    if ord->>'normalized_status' in ('cancelled','expired','refunded','suspended','returning','returned','shipped','delivered','completed','ready_for_pickup')
       or ord->>'state' in ('cancelled','expired','refunded','suspended','returning','returned','shipped') or
       coalesce(ln->>'state','') in ('cancelled','refunded','shipped','returned') then raise exception 'vente_indisponible'; end if;
    qty:=coalesce((ln->>'quantity')::int,1);
    select n into slot from generate_series(1,least(qty,200)) n where not exists(select from public.shein_receipts s
      where s.account=acct and s.sale=sale_id and s.sale_line=line_id and s.sale_slot=n) order by n limit 1;
    if slot is null then raise exception 'vente_deja_affectee'; end if;
    update public.shein_receipts set account=acct,sale=sale_id,sale_line=line_id,sale_slot=slot where stock_id=r.stock_id;
    update public.items set status='vendu',sold_at=coalesce(sold_at,now()) where id=r.stock_id;
  elsif p_op='send' then
    if r.sale is null or physical.status<>'vendu' then raise exception 'piece_modifiee'; end if;
    update public.items set status='envoye',sent_at=now(),emplacement=null where id=r.stock_id;
  elsif p_op='terms' then
    if r.return_stage is not null or physical.status='envoye' then raise exception 'piece_modifiee'; end if;
    if (p_data->>'return_by')::date<r.delivered_on then raise exception 'date_retour_invalide'; end if;
    update public.shein_receipts set eligible=(p_data->>'eligible')::boolean,return_by=(p_data->>'return_by')::date where stock_id=r.stock_id;
  elsif p_op in ('requested','deposited','refunded') then
    if r.sale is not null or (p_op='requested' and (physical.status<>'en_stock' or coalesce(r.eligible,(i.return_observation->>'eligible')::boolean,true)=false or r.return_stage is not null))
      or (p_op='deposited' and r.return_stage is distinct from 'requested')
      or (p_op='refunded' and r.return_stage is distinct from 'deposited') then raise exception 'piece_modifiee'; end if;
    update public.shein_receipts set return_stage=p_op,eligible=true where stock_id=r.stock_id;
    update public.items set status='retour_shein',emplacement=case when p_op='requested' then emplacement else null end where id=r.stock_id;
  else raise exception 'action_inconnue'; end if;
  update public.shein_receipts set revision=revision+1,updated_at=now() where stock_id=r.stock_id;
  return r.stock_id;
end $$;

-- An observed cancellation releases only a piece still physically present.
create or replace function public.shein_release_cancelled_sale() returns trigger language plpgsql
security invoker set search_path='' as $$
declare piece record;
begin
  for piece in select s.stock_id from public.shein_receipts s join public.items i on i.id=s.stock_id
    where s.sale=new.remote_id and s.account in (new.account,new.payload->>'account') and i.status='vendu' and i.deleted_at is null
      and (new.payload->>'normalized_status' in ('cancelled','expired') or new.payload->>'state' in ('cancelled','expired')
        or exists(select from jsonb_array_elements(new.payload->'items') it where it->>'id'=s.sale_line and it->>'state'='cancelled'))
    order by s.stock_id for update of s,i loop
    update public.items set status='en_stock',sold_at=null,bordereau_url=null where id=piece.stock_id;
  end loop;
  return new;
end $$;
-- Sales marked available from the physical-stock screen can be allocated again.
create or replace function public.shein_unassign_restock() returns trigger language plpgsql
security definer set search_path='' as $$
begin
  update public.shein_receipts set account=null,sale=null,sale_line=null,sale_slot=null,
    revision=revision+1,updated_at=now() where stock_id=new.id and sale is not null;
  return new;
end $$;
revoke all on function public.shein_unassign_restock() from public,anon,authenticated;
drop trigger if exists logistics_restock on public.items;
create trigger logistics_restock after update of status on public.items for each row
  when (old.status in ('vendu','envoye') and new.status='en_stock') execute function public.shein_unassign_restock();
drop trigger if exists logistics_sale_observed on public.scalency_records;
create trigger logistics_sale_observed after insert or update of payload on public.scalency_records
  for each row when(new.kind='orders') execute function public.shein_release_cancelled_sale();
revoke all on function public.shein_release_cancelled_sale(),public.shein_logistics_change(text,jsonb),public.shein_lookup_tracking(text) from public,anon,authenticated;
grant execute on function public.shein_logistics_change(text,jsonb),public.shein_lookup_tracking(text) to service_role;
notify pgrst, 'reload schema';

begin;
alter table public.catalog_collection_jobs add column if not exists manual_requested_at timestamptz;
create index if not exists catalog_collection_manual_queue on public.catalog_collection_jobs(manual_requested_at,created_at,id)
  where status='queued' and manual_requested_at is not null;

create or replace function public.library_add_references(p_refs jsonb,p_source text,p_user uuid) returns integer
language plpgsql security invoker set search_path='' as $$
declare queued integer;
begin
  if jsonb_typeof(p_refs)<>'array' or jsonb_array_length(p_refs)>100 or p_source not in ('manual','listing') then
    raise exception 'invalid_references';
  end if;
  insert into public.catalog_library(sku,supplier_id,input,source,added_by)
    select nullif(btrim(r.expected_sku),''),r.expected_supplier_id,left(r.input,2000),p_source,p_user
    from jsonb_to_recordset(p_refs) r(input text,expected_sku text,expected_supplier_id text)
    on conflict do nothing;
  queued:=public.enqueue_catalog_collection(p_refs);
  if p_source='manual' then
    update public.catalog_collection_jobs j set manual_requested_at=now()
      from jsonb_to_recordset(p_refs) r(reference_key text)
      where j.reference_key=r.reference_key and j.status='queued' and j.manual_requested_at is null;
  end if;
  return queued;
end $$;

-- Existing claim performs retries, expiry handling and scheduled collection. A pasted link
-- can be leased before that maintenance using the same device lock, lease and authorization.
create or replace function public.claim_manual_catalog_collection(p_device uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare d public.catalog_collectors; j public.catalog_collection_jobs;
begin
  select * into d from public.catalog_collectors where id=p_device and revoked_at is null and expires_at>now() for update;
  if not found then raise exception 'device_revoked'; end if;
  if not d.enabled then return jsonb_build_object('paused',true,'job',null); end if;
  select * into j from public.catalog_collection_jobs
    where collector_id=p_device and status='running' and lease_expires_at>now() order by created_at,id limit 1;
  if not found then
    select q.* into j from public.catalog_collection_jobs q
      where q.status='queued' and q.manual_requested_at is not null and public.is_sold_catalog_reference(q.expected_sku,q.expected_supplier_id)
      order by q.manual_requested_at,q.created_at,q.id limit 1 for update of q skip locked;
    if not found then return null; end if;
    update public.catalog_collection_jobs set status='running',attempts=attempts+1,collector_id=p_device,
      lease=gen_random_uuid(),lease_expires_at=now()+interval '3 minutes',started_at=now(),message=null
      where id=j.id returning * into j;
    update public.catalog_products set collection_status='running',collection_message=null where id=j.product_id;
  end if;
  update public.catalog_collectors set last_seen_at=now() where id=p_device;
  return jsonb_build_object('paused',false,'job',to_jsonb(j));
end $$;

revoke all on function public.claim_manual_catalog_collection(uuid) from public,anon,authenticated;
grant execute on function public.claim_manual_catalog_collection(uuid) to service_role;
notify pgrst,'reload schema';
commit;

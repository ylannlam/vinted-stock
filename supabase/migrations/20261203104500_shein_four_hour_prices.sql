begin;

-- Keep the existing trigger and its callers. Checked timestamps use the actual SHEIN observation.
create or replace function public.shein_refresh_due(p_id uuid,p_checked timestamptz)
returns timestamptz language sql immutable strict as $$
  select p_checked+interval '4 hours';
$$;

update public.catalog_products
set next_check_at=public.shein_refresh_due(id,last_checked_at)
where collection_status='completed' and last_checked_at is not null
  and next_check_at is distinct from public.shein_refresh_due(id,last_checked_at);

commit;

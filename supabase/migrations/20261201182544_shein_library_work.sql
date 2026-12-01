begin;

-- Keep the interval stable for one observation so repeated polls never move its deadline.
create function public.shein_refresh_due(p_id uuid,p_checked timestamptz)
returns timestamptz language sql immutable strict as $$
  select p_checked + interval '6 hours' + interval '1 second' *
    ((('x'||substr(md5(p_id::text),1,7))::bit(28)::bigint) % 14401)::double precision;
$$;
create function public.shein_next_check() returns trigger language plpgsql set search_path='' as $$
begin
  if new.last_checked_at is not null and new.collection_status='completed' then
    new.next_check_at:=public.shein_refresh_due(new.id,new.last_checked_at);
  end if;
  return new;
end $$;
create trigger shein_next_check before insert or update of last_checked_at,collection_status on public.catalog_products
for each row execute function public.shein_next_check();
update public.catalog_products set next_check_at=public.shein_refresh_due(id,last_checked_at)
where collection_status='completed' and last_checked_at is not null;

create or replace function public.queue_library_sources() returns integer
language plpgsql security invoker set search_path='' as $$
declare refs jsonb;
begin
  select coalesce(jsonb_agg(r),'[]') into refs from (
    select case when p.id is not null or b.supplier_id is not null then 'product:'||coalesce(p.supplier_id,b.supplier_id)
                else 'sku:'||lower(b.sku) end reference_key,
           coalesce(p.supplier_url,b.input) input,coalesce(b.sku,p.supplier_sku) expected_sku,
           coalesce(p.supplier_id,b.supplier_id) expected_supplier_id
    from public.catalog_library b left join lateral (
      select s.* from public.catalog_products s where s.supplier_id=b.supplier_id or lower(s.supplier_sku)=lower(b.sku)
      order by (s.supplier_id=b.supplier_id) desc nulls last,s.updated_at desc,s.id limit 1
    ) p on true
    left join lateral (
      select j.status,j.created_at from public.catalog_collection_jobs j where
        lower(j.expected_sku)=lower(coalesce(b.sku,p.supplier_sku)) or j.expected_supplier_id=coalesce(p.supplier_id,b.supplier_id) or j.product_id=p.id
      order by (j.status in ('running','queued')) desc,j.created_at desc,j.id limit 1
    ) latest on true
    where coalesce(p.next_check_at,public.shein_refresh_due(p.id,p.last_checked_at),'-infinity')<=now()
      and (latest.status is null or latest.status not in ('running','queued'))
      and (latest.status is null or latest.status not in ('failed','blocked') or
        (latest.created_at < now()-interval '8 hours' and (b.source='manual' or latest.status='blocked')))
      and (latest.created_at is null or latest.created_at<now()-interval '15 minutes')
    order by p.last_checked_at nulls first,b.created_at,b.id limit 20
  ) r;
  return public.enqueue_catalog_collection(refs);
end $$;

create table public.shein_preparation_goals (
  account text primary key, owner_id uuid not null references public.profiles(id),
  target integer not null check(target between 0 and 250),
  outstanding integer not null default 0 check(outstanding between 0 and 250)
);
create table public.shein_preparations (
  id uuid primary key default gen_random_uuid(), account text not null, owner_id uuid not null references public.profiles(id),
  product_id uuid not null references public.catalog_products(id), sku text not null, size_label text not null,
  created_at timestamptz not null default now(), submitted_at timestamptz,
  unique(account,product_id)
);
create unique index shein_preparations_account_sku on public.shein_preparations(account,lower(sku));
create table public.shein_preparation_uploads (
  path text primary key,task_id uuid not null references public.shein_preparations(id) on delete cascade
);
alter table public.shein_preparation_goals enable row level security;
alter table public.shein_preparations enable row level security;
alter table public.shein_preparation_uploads enable row level security;
revoke all on public.shein_preparation_goals,public.shein_preparations,public.shein_preparation_uploads from public,anon,authenticated;
grant select,insert,update,delete on public.shein_preparation_goals,public.shein_preparations,public.shein_preparation_uploads to service_role;

-- Alphabetic labels are matched as complete tokens, numeric sizes only in the French system.
create function public.shein_size_available(p_sizes jsonb,p_size text) returns boolean
language sql immutable set search_path='' as $$
  select exists(select from jsonb_array_elements(coalesce(p_sizes,'[]')) s
    where s->>'availability'='available' and nullif(trim(p_size),'') is not null and
    (upper(trim(p_size))=upper(trim(s->>'size')) or
      (upper(trim(p_size))=any(regexp_split_to_array(upper(s->>'size'),'[^A-Z0-9]+')) and
        (p_size !~ '^[0-9]+$' or upper(s->>'size') !~ '(US|UK|IT|DE)'))));
$$;

-- Count an article once as it moves from a task to a draft, a local lot and a remote job.
create view public.shein_work_in_progress with(security_invoker=true) as
with entries as (
  select l.account,e.draft_id,e.job_id,e.status from public.scalency_lot_entries e join public.scalency_publication_lots l on l.id=e.lot_id
), jobs as (
  select account,remote_id,payload->>'status' as status from public.scalency_records where kind='jobs' and payload->>'type'='publish'
), remote_work as (
  select coalesce(e.account,j.account) account,e.draft_id,coalesce(j.remote_id,e.job_id) job_id
  from entries e full join jobs j on j.remote_id=e.job_id and j.account=e.account
  where j.status in ('queued','pending','waiting','scheduled','planned','running','sent','retry')
    or (j.status is null and e.status in ('pending','dispatched','working','sending','queued','uncertain'))
)
select account,'draft:'||id::text as item from public.shein_preparations where submitted_at is null
union select d.fields->>'account_id','draft:'||d.id::text from public.listing_drafts d
 where d.state in ('draft','preparing','scheduled') and d.published_at is null and d.vinted_id is null
   and (d.payload->>'scalency_job_id' is null or exists(select from remote_work w where w.job_id=d.payload->>'scalency_job_id'))
union select w.account,coalesce('draft:'||w.draft_id::text,'draft:'||d.id::text,'job:'||w.job_id) from remote_work w
 left join public.listing_drafts d on d.payload->>'scalency_job_id'=w.job_id and d.fields->>'account_id'=w.account;
revoke all on public.shein_work_in_progress from public,anon,authenticated;
grant select on public.shein_work_in_progress to service_role;

create function public.shein_allocate(p_allowed text[],p_goals jsonb default null,p_owner uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g record; n int; needed int; made int; report jsonb:='[]';
begin
  perform pg_advisory_xact_lock(hashtext('shein-library-allocation'));
  if p_goals is not null then
    insert into public.shein_preparation_goals(account,owner_id,target,outstanding)
    select x.account,p_owner,x.target,x.target from jsonb_to_recordset(p_goals) x(account text,target int)
    where x.account=any(p_allowed)
    on conflict(account) do update set target=excluded.target,outstanding=excluded.target,owner_id=excluded.owner_id;
  end if;
  for g in select goals.*,sz.value->>'size' as size_label
    from public.shein_preparation_goals goals
    join public.scalency_records a on a.kind='accounts' and a.remote_id=goals.account and a.payload->>'linked'='true'
    left join public.scalency_settings sz on sz.id='listing-size:'||goals.account
    where goals.account=any(p_allowed) and (goals.outstanding>0 or p_goals is not null)
    order by goals.account for update of goals
  loop
    select count(*) into n from public.shein_work_in_progress where account=g.account;
    needed:=least(g.outstanding,greatest(0,g.target-n));
    made:=0;
    if needed>0 and nullif(trim(g.size_label),'') is not null then
      insert into public.shein_preparations(account,owner_id,product_id,sku,size_label)
      select g.account,g.owner_id,p.id,p.supplier_sku,g.size_label
      from public.catalog_products p where p.supplier_sku is not null and p.last_checked_at>=now()-interval '10 hours'
        and p.collection_status='completed' and public.shein_size_available(p.sizes,g.size_label)
        and exists(select from public.catalog_library b where b.source='manual' and (b.supplier_id=p.supplier_id or lower(b.sku)=lower(p.supplier_sku)))
        and not exists(select from public.shein_preparations t where t.account=g.account and (t.product_id=p.id or lower(t.sku)=lower(p.supplier_sku)))
        and not exists(select from public.listing_drafts d where d.fields->>'account_id'=g.account and (d.catalog_product_id=p.id or lower(d.fields->>'sku')=lower(p.supplier_sku)))
        and not exists(select from public.scalency_posted_catalog i where i.account_id=g.account and (i.product_id=p.id or lower(i.sku)=lower(p.supplier_sku)))
        and not exists(select from public.scalency_records j where j.kind='jobs' and j.account=g.account and j.payload->>'type'='publish'
          and j.payload->>'status' in ('queued','pending','waiting','scheduled','planned','running','sent','retry') and lower(j.payload#>>'{refs,sku}')=lower(p.supplier_sku))
        and not exists(select from public.scalency_lot_entries e join public.scalency_publication_lots l on l.id=e.lot_id
          where l.account=g.account and e.status<>'failed' and lower(e.sku)=lower(p.supplier_sku))
      order by (select count(*) from public.shein_preparations t where t.product_id=p.id),p.created_at,p.id
      limit needed on conflict do nothing;
      get diagnostics made=row_count;
    end if;
    update public.shein_preparation_goals set outstanding=needed-made where account=g.account;
    report:=report||jsonb_build_object('account',g.account,'assigned',made,'missing',needed-made,'total',n+made);
  end loop;
  return report;
end $$;

create function public.shein_submit_task(p_task uuid,p_photos jsonb,p_price text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare t public.shein_preparations; p public.catalog_products;
begin
  select * into strict t from public.shein_preparations where id=p_task for update;
  if t.submitted_at is not null then return t.id; end if;
  select * into strict p from public.catalog_products where id=t.product_id for share;
  if not public.shein_size_available(p.sizes,t.size_label) or p.collection_status in ('failed','blocked') or p.last_checked_at is null or p.last_checked_at<now()-interval '10 hours' then raise exception 'size_unconfirmed'; end if;
  if p_price !~ '^[0-9]{1,5}([.][0-9]{1,2})?$' or p_price::numeric<=0 or jsonb_array_length(p_photos) not between 1 and 20 or
     exists(select from jsonb_array_elements(p_photos) photo where not exists(select from public.shein_preparation_uploads u where u.task_id=t.id and u.path=photo->>'path')) then raise exception 'invalid_submission'; end if;
  insert into public.listing_drafts(id,owner_id,fields,catalog_product_id,photos,payload)
  values(t.id,t.owner_id,jsonb_build_object('account_id',t.account,'sku',t.sku,'size_text',t.size_label,'price',p_price),t.product_id,p_photos,'{"scalency_source":"stock-vinted"}');
  update public.shein_preparations set submitted_at=now() where id=t.id;
  return t.id;
end $$;
create or replace function public.library_add_references(p_refs jsonb,p_source text,p_user uuid) returns integer
language plpgsql security invoker set search_path='' as $$
begin
  if jsonb_typeof(p_refs)<>'array' or jsonb_array_length(p_refs)>100 or p_source not in ('manual','listing') then raise exception 'invalid_references'; end if;
  insert into public.catalog_library(sku,supplier_id,input,source,added_by)
    select nullif(btrim(r.expected_sku),''),r.expected_supplier_id,left(r.input,2000),p_source,p_user
    from jsonb_to_recordset(p_refs) r(input text,expected_sku text,expected_supplier_id text)
    on conflict do nothing;
  if p_source='manual' then
    update public.catalog_library b set source='manual'
    where b.source='listing' and exists(select from jsonb_to_recordset(p_refs) r(expected_sku text,expected_supplier_id text)
      where lower(b.sku)=lower(r.expected_sku) or b.supplier_id=r.expected_supplier_id);
  end if;
  return public.enqueue_catalog_collection(p_refs);
end; $$;

create function public.shein_add_batch(p_refs jsonb,p_source text,p_user uuid) returns integer
language plpgsql security invoker set search_path='' as $$
declare part jsonb; total int:=0;
begin
  if jsonb_typeof(p_refs)<>'array' or jsonb_array_length(p_refs)>250 then raise exception 'invalid_references'; end if;
  for part in select jsonb_agg(v order by n) from jsonb_array_elements(p_refs) with ordinality r(v,n) group by (n-1)/100 loop
    total:=total+public.library_add_references(part,p_source,p_user);
  end loop;
  return total;
end $$;
revoke all on function public.shein_add_batch(jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.shein_add_batch(jsonb,text,uuid) to service_role;
create function public.shein_task_counts() returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(account,n),'{}') from (select account,count(*) n from public.shein_preparations where submitted_at is null group by account) c;
$$;
revoke all on function public.shein_task_counts() from public,anon,authenticated;
grant execute on function public.shein_task_counts() to service_role;
revoke all on function public.shein_refresh_due(uuid,timestamptz),public.shein_next_check(),public.shein_size_available(jsonb,text),public.shein_allocate(text[],jsonb,uuid),public.shein_submit_task(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.shein_refresh_due(uuid,timestamptz),public.shein_next_check(),public.shein_size_available(jsonb,text),public.shein_allocate(text[],jsonb,uuid),public.shein_submit_task(uuid,jsonb,text) to service_role;
notify pgrst,'reload schema';
commit;

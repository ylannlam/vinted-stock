-- A reservation belongs to a Paris date. Only jobs still in an active provider
-- state may carry forward automatically. An old, unsent lot needs a new slot.
create or replace function public.scalency_daily_capacity(p_account text, p_day date default (now() at time zone 'Europe/Paris')::date)
returns jsonb language sql stable security invoker set search_path='' as $$
with jobs as (
  select remote_id, payload->>'status' as status,
    case when payload->>'status'='done' and nullif(payload->>'new_item_id','') is not null
      then coalesce(nullif(payload->>'done_at',''),nullif(payload->>'updated_at',''))::timestamptz end as published,
    coalesce(nullif(payload->>'not_before','')::timestamptz,
             nullif(payload->>'created_at','')::timestamptz,
             nullif(payload->>'done_at','')::timestamptz,sort_at,
             nullif(payload->>'updated_at','')::timestamptz) as due
  from public.scalency_records where kind='jobs' and account=p_account and payload->>'type'='publish'
), activity as (
  select published, case
    when status in ('queued','pending','waiting','scheduled','planned','running','sent','retry')
      then greatest((due at time zone 'Europe/Paris')::date,(now() at time zone 'Europe/Paris')::date)
    when status not in ('done','failed','cancelled','skipped') then (due at time zone 'Europe/Paris')::date
  end as reserved_day from jobs
  union all
  select d.published_at, case when d.published_at is null and (d.state in ('preparing','scheduled') or
    (d.state='attention' and (d.payload->>'cadence_reserved'='true' or d.message like 'Vérifie la file Scalency%'
                              or entry.status='uncertain')))
    then (coalesce(d.scheduled_at,entry.scheduled_for,entry.created_at,
                   nullif(d.payload->>'cadence_reserved_at','')::timestamptz,d.updated_at,d.created_at)
          at time zone 'Europe/Paris')::date end
  from public.listing_drafts d
  left join lateral (
    select e.status,e.scheduled_for,l.created_at,e.job_id
    from public.scalency_lot_entries e join public.scalency_publication_lots l on l.id=e.lot_id
    where e.draft_id=d.id and l.account=p_account and l.owner_id=d.owner_id
      and (e.reviewed_version=d.version-1 or (e.reviewed_version=d.version-2 and e.status in ('uncertain','queued')))
    order by e.reviewed_version desc limit 1
  ) entry on true
  where d.fields->>'account_id'=p_account and d.state in ('preparing','scheduled','published','attention')
    and not exists(select from jobs j where j.remote_id in (d.payload->>'scalency_job_id',entry.job_id))
), stats as (
  select min((published at time zone 'Europe/Paris')::date) as first_day,
    count(*) filter(where (published at time zone 'Europe/Paris')::date=p_day) as posted,
    count(*) filter(where reserved_day=p_day) as reserved from activity
), settings as (
  select coalesce(c.mode,'starter') as mode,coalesce(c.starter_limit,4) as starter_limit,
         coalesce(c.normal_limit,10) as normal_limit from (values(1)) dummy(n)
    left join public.scalency_account_cadence c on c.account=p_account
), report as (
  select settings.*,stats.*,case when mode='starter' then starter_limit else normal_limit end as day_limit
  from settings cross join stats
)
select to_jsonb(report)||jsonb_build_object('day',p_day,'starter_day',case when first_day is not null then greatest(1,p_day-first_day+1) end,
  'remaining',greatest(0,day_limit-posted-reserved)) from report;
$$;

-- Keep undated single sends tied to the day they were accepted, even if the
-- draft was created earlier or is edited later during reconciliation.
create or replace function public.scalency_reserve_single(p_account text,p_owner uuid,p_draft uuid,p_version integer,p_fields jsonb,p_due timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform public.scalency_check_capacity(p_account,1,(coalesce(p_due,now()) at time zone 'Europe/Paris')::date);
  update public.listing_drafts set state='preparing',fields=p_fields,scheduled_at=p_due,
    payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object('cadence_reserved',true,'cadence_reserved_at',now()),message='Transmission à Scalency'
    where id=p_draft and owner_id=p_owner and state='draft' and version=p_version and fields->>'account_id'=p_account;
  return found;
end; $$;

-- Moving an expired reservation into today consumes a new slot.
create or replace function public.scalency_move_pending(p_owner uuid, p_account text, p_entries jsonb, p_end timestamptz)
returns void language plpgsql security invoker set search_path='' as $$
declare
  today date := (now() at time zone 'Europe/Paris')::date;
  target_day date := (p_end at time zone 'Europe/Paris')::date;
  n integer := jsonb_array_length(p_entries);
  matched integer := 0;
  incoming integer := 0;
  row_data record;
begin
  if n is null or n not between 1 and 100 or target_day is null or target_day not between today and today+30
    or (select count(distinct x.id) from jsonb_to_recordset(p_entries) as x(id uuid)) <> n
    or exists (select from jsonb_to_recordset(p_entries) as x(at timestamptz)
      where x.at is null or x.at <= now() or x.at >= p_end or (x.at at time zone 'Europe/Paris')::date <> target_day)
  then raise exception 'lot_window'; end if;

  perform pg_advisory_xact_lock(hashtextextended('cadence:' || p_account, 0));
  for row_data in
    select coalesce(d.scheduled_at,e.scheduled_for,l.created_at) as due from jsonb_to_recordset(p_entries) as x(id uuid,version integer,previous timestamptz)
    join public.listing_drafts d on d.id=x.id and d.version=x.version
    join public.scalency_lot_entries e on e.draft_id=d.id and e.reviewed_version=d.version-1
    join public.scalency_publication_lots l on l.id=e.lot_id
    where d.owner_id=p_owner and l.owner_id=p_owner and l.account=p_account and d.fields->>'account_id'=p_account
      and d.state='preparing' and d.payload->>'scalency_job_id' is null and e.status='pending' and e.job_id is null
      and e.scheduled_for is not distinct from x.previous
    order by e.id for update of e,d
  loop
    matched := matched+1;
    if (row_data.due at time zone 'Europe/Paris')::date <> target_day then incoming := incoming+1; end if;
  end loop;
  if matched <> n then raise exception 'lot_changed'; end if;
  perform public.scalency_check_capacity(p_account, incoming, target_day);

  update public.scalency_lot_entries e set scheduled_for=x.at, next_attempt=x.at, window_end=p_end, message=null
    from jsonb_to_recordset(p_entries) as x(id uuid,version integer,at timestamptz)
    where e.draft_id=x.id and e.reviewed_version=x.version-1;
  update public.listing_drafts d set scheduled_at=x.at, updated_at=now()
    from jsonb_to_recordset(p_entries) as x(id uuid,at timestamptz) where d.id=x.id;
end;
$$;

-- Both delivery workers claim the same working -> sending transition. Reserve
-- the new date under the same account lock as manual sends before permitting it.
create or replace function public.scalency_rebook_late_send() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  lot_account text;
  due timestamptz;
  reason text;
  today date := (now() at time zone 'Europe/Paris')::date;
begin
  select l.account,coalesce(d.scheduled_at,old.scheduled_for,l.created_at) into strict lot_account,due
  from public.scalency_publication_lots l join public.listing_drafts d on d.id=old.draft_id
  where l.id=old.lot_id and d.owner_id=l.owner_id and d.fields->>'account_id'=l.account
    and d.version=old.reviewed_version+1 and d.state='preparing';
  if old.window_end<=now() then
    reason:='Créneau terminé. Choisis un nouveau créneau pour ce brouillon.';
  elsif (due at time zone 'Europe/Paris')::date < today then
    begin
      perform public.scalency_check_capacity(lot_account,1,today);
    exception when raise_exception then
      if sqlerrm<>'daily_capacity' then raise; end if;
      reason:='Plafond du jour atteint. Le brouillon peut être reprogrammé.';
    end;
    if reason is null then
      update public.listing_drafts set scheduled_at=now() where id=old.draft_id;
    end if;
  end if;
  if reason is not null then
    perform public.scalency_finish_lot_entry(old.id,old.token,'failed',reason);
    -- No row is returned to the worker, so it cannot issue the provider POST.
    return null;
  end if;
  return new;
end $$;
revoke all on function public.scalency_rebook_late_send() from public,anon,authenticated;
drop trigger if exists rebook_late_publication on public.scalency_lot_entries;
create trigger rebook_late_publication before update of status on public.scalency_lot_entries
for each row when (old.status='working' and new.status='sending')
execute function public.scalency_rebook_late_send();

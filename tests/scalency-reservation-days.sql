begin;
do $$
declare
  a text:='daily-rollover-'||gen_random_uuid();
  member uuid;
  ids uuid[]:=array[gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  today date:=(now() at time zone 'Europe/Paris')::date;
  midnight timestamptz:=today::timestamp at time zone 'Europe/Paris';
  yesterday timestamptz:=midnight-interval '1 minute';
  lot text:=gen_random_uuid()::text;
  item uuid; ticket uuid:=gen_random_uuid(); sent uuid; next_slot timestamptz;
begin
  select id into strict member from public.profiles where role='admin' limit 1;
  insert into public.scalency_records(kind,account,remote_id,payload) values('accounts','',a,'{"linked":true}');
  perform public.scalency_set_cadence(a,'starter',7,12);
  insert into public.scalency_records(kind,account,remote_id,payload) values
    ('jobs',a,'old-verify',jsonb_build_object('type','publish','status','verify','not_before',yesterday)),
    ('jobs',a,'undated-verify',jsonb_build_object('type','publish','status','verify','created_at',yesterday)),
    ('jobs',a,'closed',jsonb_build_object('type','publish','status','done','created_at',midnight));
  insert into public.listing_drafts(id,owner_id,fields,payload)
    select x,member,jsonb_build_object('account_id',a,'title','Test'), '{"batch":{"status":"ready"}}' from unnest(ids) x;
  perform public.scalency_accept_limited_lot(lot,member,a,jsonb_build_array(jsonb_build_object('id',ids[1],'version',1)));
  update public.scalency_publication_lots set created_at=yesterday where id=lot;
  update public.listing_drafts set state='attention',payload='{"cadence_reserved":true}',updated_at=yesterday where id=ids[2];
  assert (public.scalency_daily_capacity(a)->>'remaining')::int=7,'old receipts and drafts must release the daily limit';
  assert (public.scalency_daily_capacity(a,today-1)->>'reserved')::int=4,'reservations stay on the original Paris day';
  insert into public.scalency_records(kind,account,remote_id,payload) values
    ('jobs',a,'active',jsonb_build_object('type','publish','status','queued','not_before',yesterday)),
    ('jobs',a,'today-verify',jsonb_build_object('type','publish','status','verify','not_before',midnight)),
    ('jobs',a,'tomorrow',jsonb_build_object('type','publish','status','scheduled','not_before',((today+1)::timestamp at time zone 'Europe/Paris'))),
    ('jobs',a,'posted',jsonb_build_object('type','publish','status','done','new_item_id','1','done_at',midnight));
  assert (public.scalency_daily_capacity(a)->>'remaining')::int=4,'active, uncertain today, and published each use one slot';
  assert (public.scalency_daily_capacity(a,today+1)->>'reserved')::int=1,'future reservation';
  assert public.scalency_reserve_single(a,member,ids[3],1,jsonb_build_object('account_id',a),null);
  update public.listing_drafts set updated_at=yesterday where id=ids[3];
  assert (public.scalency_daily_capacity(a)->>'remaining')::int=3,'single immediate reservation has a stable date';
  select id into strict item from public.scalency_lot_entries where lot_id=lot;
  perform public.scalency_set_cadence(a,'starter',4,12);
  next_slot:=midnight+interval '23 hours 59 minutes 59 seconds';
  if next_slot>now() and (next_slot at time zone 'Europe/Paris')::date=today then
    begin
      perform public.scalency_move_pending(member,a,jsonb_build_array(jsonb_build_object('id',ids[1],
        'version',2,'previous',null,'at',next_slot-interval '1 millisecond')),next_slot);
      raise exception 'expired move exceeded cap';
    exception when raise_exception then if sqlerrm<>'daily_capacity' then raise; end if; end;
  end if;
  update public.scalency_lot_entries set status='working',token=ticket where id=item;
  update public.scalency_lot_entries set status='sending' where id=item returning id into sent;
  assert sent is null,'worker must receive no permission to send beyond the new-day limit';
  assert (select state='draft' from public.listing_drafts where id=ids[1]),'keep the unsent draft';
  assert (select status='failed' from public.scalency_lot_entries where id=item),'close the expired attempt';

  perform public.scalency_set_cadence(a,'starter',5,12);
  lot:=lot||'-retry';
  perform public.scalency_accept_limited_lot(lot,member,a,jsonb_build_array(jsonb_build_object('id',ids[1],'version',3)));
  update public.scalency_publication_lots set created_at=yesterday where id=lot;
  update public.scalency_lot_entries set status='working',token=ticket where lot_id=lot;
  update public.scalency_lot_entries set status='sending' where lot_id=lot returning id into sent;
  assert sent is not null and (public.scalency_daily_capacity(a)->>'remaining')::int=0,'late send must acquire the last slot before sending';
  perform public.scalency_finish_lot_entry(sent,ticket,'queued',null,0,'new-job');
  insert into public.scalency_records(kind,account,remote_id,payload) values
    ('jobs',a,'new-job',jsonb_build_object('type','publish','status','queued','created_at',now()));
  assert (public.scalency_daily_capacity(a)->>'reserved')::int=4,'local and remote receipts count once';
end $$;
rollback;

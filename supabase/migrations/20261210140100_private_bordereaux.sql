-- Shipping labels hold buyers' names and addresses: the bucket becomes private.
-- Apply AFTER the site version that opens labels through signed links is live.
update storage.buckets set public=false where id='bordereaux';

drop policy if exists "Public read bordereaux" on storage.objects;
drop policy if exists "Authenticated upload bordereaux" on storage.objects;
drop policy if exists "Authenticated delete bordereaux" on storage.objects;
drop policy if exists bordereaux_read on storage.objects;
drop policy if exists bordereaux_upload on storage.objects;
drop policy if exists bordereaux_delete on storage.objects;

create policy bordereaux_read on storage.objects for select to authenticated
  using (bucket_id='bordereaux' and (select public.get_my_role()) in ('admin','stock'));
create policy bordereaux_upload on storage.objects for insert to authenticated
  with check (bucket_id='bordereaux' and (select public.get_my_role()) in ('admin','stock'));
create policy bordereaux_delete on storage.objects for delete to authenticated
  using (bucket_id='bordereaux' and (select public.get_my_role()) in ('admin','stock'));

-- Items keep the exact object name instead of a public link. Lots still group by
-- the same value because every piece of a lot shares one file. A link whose file
-- is not found under that name is left as is: the site still reads old links.
update public.items i
   set bordereau_url=o.name
  from storage.objects o
 where i.bordereau_url like '%/storage/v1/object/public/bordereaux/%'
   and o.bucket_id='bordereaux'
   and o.name=substring(i.bordereau_url from '/storage/v1/object/public/bordereaux/([^?#]+)');

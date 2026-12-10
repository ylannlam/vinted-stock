-- « J'ai demandé le retour » cliqué par erreur : tant que le colis n'est pas déposé, la pièce revient au stock à revendre.
-- L'éligibilité est forcée à vrai par la demande ; on mémorise la valeur précédente pour la restituer à l'annulation.
alter table public.shein_receipts add column if not exists return_previous jsonb;

create or replace function public.shein_remember_return_terms() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
  new.return_previous:=jsonb_build_object('eligible',old.eligible);
  return new;
end $$;
revoke all on function public.shein_remember_return_terms() from public,anon,authenticated;
drop trigger if exists logistics_return_previous on public.shein_receipts;
create trigger logistics_return_previous before update of return_stage on public.shein_receipts for each row
  when (old.return_stage is null and new.return_stage='requested') execute function public.shein_remember_return_terms();

create or replace function public.shein_cancel_return_request(p_id uuid,p_revision integer) returns uuid
language plpgsql security invoker set search_path='' as $$
declare r public.shein_receipts%rowtype; physical public.items%rowtype;
begin
  -- Même verrou que shein_logistics_change : une annulation ne croise jamais un dépôt, une affectation ou une réception.
  perform pg_advisory_xact_lock(721985);
  select * into strict r from public.shein_receipts where stock_id=p_id for update;
  select * into strict physical from public.items where id=r.stock_id and deleted_at is null for update;
  if r.revision is distinct from p_revision or r.return_stage is distinct from 'requested' or r.sale is not null
    or physical.status<>'retour_shein' then raise exception 'piece_modifiee'; end if;
  -- Une demande antérieure à cette migration n’a pas d’historique : l’éligibilité redevient inconnue plutôt que forcée à vrai.
  update public.shein_receipts set return_stage=null,
    eligible=case when return_previous ? 'eligible' then (return_previous->>'eligible')::boolean else null end,
    return_previous=null,revision=revision+1,updated_at=now() where stock_id=r.stock_id;
  update public.items set status='en_stock' where id=r.stock_id;
  return r.stock_id;
end $$;
revoke all on function public.shein_cancel_return_request(uuid,integer) from public,anon,authenticated;
grant execute on function public.shein_cancel_return_request(uuid,integer) to service_role;
notify pgrst, 'reload schema';

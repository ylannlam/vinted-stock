begin;

-- Relais Cloudflare limité à 100 000 requêtes par jour : le catalogue SHEIN est relu toutes les 12 h au lieu de 4 h.
-- Le contrôle juste avant l'envoi d'une annonce (2 h par défaut) reste inchangé.
create or replace function public.shein_refresh_due(p_id uuid,p_checked timestamptz)
returns timestamptz language sql immutable strict as $$
  select p_checked+interval '12 hours';
$$;

update public.catalog_products
set next_check_at=public.shein_refresh_due(id,last_checked_at)
where collection_status='completed' and last_checked_at is not null
  and next_check_at is distinct from public.shein_refresh_due(id,last_checked_at);

commit;

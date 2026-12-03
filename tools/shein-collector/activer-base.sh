#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
if ! docker inspect supabase-db >/dev/null 2>&1; then
  sudo -v
  docker_cmd=(sudo docker)
else
  docker_cmd=(docker)
fi
psql_stock() {
  "${docker_cmd[@]}" exec -i supabase-db psql -X -v ON_ERROR_STOP=1 -U supabase_admin -d postgres "$@"
}
installed=$(psql_stock -Atc "select to_regprocedure('public.shein_task_counts()') is not null")
if [[ "$installed" != t ]]; then
  valid=$(psql_stock -Atc "select to_regclass('public.scalency_posted_catalog') is not null and to_regclass('public.listing_drafts') is not null and to_regclass('public.catalog_library') is not null")
  if [[ "$valid" != t ]]; then
    echo 'La base sélectionnée ne contient pas le catalogue Stock Vinted attendu.'
    exit 1
  fi
  base_file=shein-library.sql
  [[ -f "$base_file" ]] || base_file=../../supabase/migrations/20261201182544_shein_library_work.sql
  psql_stock -f - < "$base_file"
fi
priority=$(psql_stock -Atc "select to_regprocedure('public.claim_manual_catalog_collection(uuid)') is not null")
if [[ "$priority" != t ]]; then
  priority_file=shein-priority.sql
  [[ -f "$priority_file" ]] || priority_file=../../supabase/migrations/20261201235500_shein_manual_priority.sql
  psql_stock -f - < "$priority_file"
fi
cadence=$(psql_stock -Atc "select public.shein_refresh_due('00000000-0000-0000-0000-000000000001',now())=now()+interval '4 hours'")
if [[ "$cadence" != t ]]; then
  cadence_file=shein-cadence.sql
  [[ -f "$cadence_file" ]] || cadence_file=../../supabase/migrations/20261203104500_shein_four_hour_prices.sql
  psql_stock -f - < "$cadence_file"
fi
psql_stock -Atc "select case when public.shein_task_counts() is not null then 'Bibliothèque SHEIN activée.' end"

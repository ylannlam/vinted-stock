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
if [[ "$installed" == t ]]; then
  echo 'La bibliothèque est déjà activée.'
  exit 0
fi
valid=$(psql_stock -Atc "select to_regclass('public.scalency_posted_catalog') is not null and to_regclass('public.listing_drafts') is not null and to_regclass('public.catalog_library') is not null")
if [[ "$valid" != t ]]; then
  echo 'La base sélectionnée ne contient pas le catalogue Stock Vinted attendu.'
  exit 1
fi
psql_stock -f - < shein-library.sql
psql_stock -Atc "select case when public.shein_task_counts() is not null then 'Bibliothèque SHEIN activée.' end"

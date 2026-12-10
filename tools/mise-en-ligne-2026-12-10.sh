#!/bin/sh
# Mise en ligne des corrections du 10/12/2026 (bordereaux privés + réception d'une pièce)
# sur la base Supabase auto-hébergée dans WSL (~/supabase-stock-vinted).
#
# À lancer dans Ubuntu (WSL), une étape à la fois, dans cet ordre :
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/mise-en-ligne-2026-12-10.sh verifier
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/mise-en-ligne-2026-12-10.sh sauvegarder
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/mise-en-ligne-2026-12-10.sh reception
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/mise-en-ligne-2026-12-10.sh retours
#   (publier le site)
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/mise-en-ligne-2026-12-10.sh bordereaux
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/mise-en-ligne-2026-12-10.sh verifier
#
# "verifier" ne modifie rien. Les migrations s'appliquent en une seule transaction :
# une erreur annule tout. Aucun mot de passe ni clé n'est affiché.
set -eu

[ "$(id -u)" = 0 ] || { echo "Lance la commande avec sudo devant." >&2; exit 1; }
OWNER=${SUDO_USER:-utilisateur}
HOME_DIR=$(getent passwd "$OWNER" | cut -d: -f6)
SUPA="$HOME_DIR/supabase-stock-vinted"
SAVE="$HOME_DIR/sauvegardes-stock-vinted"
REPO=/mnt/c/Users/utilisateur/vinted-stock
MIG="$REPO/supabase/migrations"
[ -d "$SUPA" ] || { echo "Dossier introuvable : $SUPA" >&2; exit 1; }

dc() { docker compose --project-directory "$SUPA" -f "$SUPA/docker-compose.yml" "$@"; }
sql_as() { user=$1; shift; dc exec -T db psql -U "$user" -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }

verifier() {
  echo "== État de la base (lecture seule) =="
  sql_as postgres -P pager=off <<'SQL'
\echo '-- Dossier bordereaux'
select id, public from storage.buckets where id in ('bordereaux','photos') order by id;
\echo '-- Règles de lecture des fichiers (storage.objects)'
select policyname, cmd, roles::text, left(coalesce(qual,''),90) as condition
  from pg_policies where schemaname='storage' and tablename='objects' order by policyname;
\echo '-- Liens de bordereaux dans les articles'
with c as (
  select i.bordereau_url u,
         substring(i.bordereau_url from '/storage/v1/object/public/bordereaux/([^?#]+)') p
    from public.items i where i.bordereau_url is not null)
select count(*) as avec_bordereau,
       count(p) as liens_publics,
       count(*) - count(p) as deja_chemins,
       count(*) filter (where p is not null and exists(select 1 from storage.objects o where o.bucket_id='bordereaux' and o.name=c.p)) as convertibles,
       count(distinct u) as lots_avant,
       count(distinct coalesce((select o.name from storage.objects o where o.bucket_id='bordereaux' and o.name=c.p), u)) as lots_apres
  from c;
\echo '-- Fonctions'
select f as fonction, exists(select 1 from pg_proc where proname=f) as presente
  from unnest(array['get_my_role','receive_stock_order','receive_stock_item','shein_record_return_terms','claim_manual_catalog_collection','shein_cancel_return_request']) f;
SQL
}

sauvegarder() {
  stamp=$(date +%Y%m%d-%H%M%S)
  install -d -m 700 -o "$OWNER" -g "$OWNER" "$SAVE"
  echo "== Sauvegarde $stamp =="
  dc exec -T db pg_dump -U postgres -d postgres -Fc > "$SAVE/base-$stamp.dump"
  tar -C "$SUPA/volumes" -czf "$SAVE/stockage-$stamp.tar.gz" storage
  tar -C "$SUPA" -czf "$SAVE/config-$stamp.tar.gz" .env docker-compose.yml volumes/api volumes/db/init 2>/dev/null || \
    tar -C "$SUPA" -czf "$SAVE/config-$stamp.tar.gz" .env docker-compose.yml
  (cd "$SAVE" && sha256sum "base-$stamp.dump" "stockage-$stamp.tar.gz" "config-$stamp.tar.gz" >> SHA256SUMS)
  chown "$OWNER:$OWNER" "$SAVE"/*-"$stamp".* "$SAVE/SHA256SUMS"; chmod 600 "$SAVE"/*-"$stamp".*
  # Contrôle : la copie de la base doit être lisible par pg_restore.
  dc exec -T db pg_restore --list < "$SAVE/base-$stamp.dump" > /dev/null
  ls -lh "$SAVE"/*-"$stamp".*
  echo "Sauvegarde OK. Copie conseillée hors du PC (clé USB ou Drive) : $SAVE"
}

appliquer() {
  file=$1; user=$2
  [ -f "$file" ] || { echo "Migration introuvable : $file" >&2; exit 1; }
  echo "== Migration $(basename "$file") =="
  sql_as "$user" --single-transaction < "$file"
  echo "Appliquée."
}

case "${1:-}" in
  verifier) verifier ;;
  sauvegarder) sauvegarder ;;
  reception) appliquer "$MIG/20261210140000_receive_stock_item.sql" postgres ;;
  bordereaux) appliquer "$MIG/20261210140100_private_bordereaux.sql" supabase_admin ;;
  # shein_receipts appartient à supabase_admin : seul son propriétaire peut lui ajouter une colonne.
  retours) appliquer "$MIG/20261210150000_cancel_shein_return_request.sql" supabase_admin ;;
  *) echo "Étape attendue : verifier | sauvegarder | reception | retours | bordereaux" >&2; exit 1 ;;
esac

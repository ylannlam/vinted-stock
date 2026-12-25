#!/usr/bin/env bash
# Essai de la copie de nuit dans un dossier jetable, avec une fausse base : rien de réel n'est lu ni écrit.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/supa/volumes/storage" "$tmp/save"
printf 'photo' > "$tmp/supa/volumes/storage/a.webp"; : > "$tmp/supa/docker-compose.yml"
cat > "$tmp/bin/docker" <<'SH'
#!/bin/sh
case "$*" in
  *pg_dump*) [ "${FAKE_DUMP:-ok}" = fail ] && exit 1; [ "${FAKE_DUMP:-ok}" = empty ] && exit 0; printf 'PGDMP copie de test\n';;
  *pg_restore*) cat > /dev/null; [ "${FAKE_RESTORE:-ok}" = fail ] && exit 1; exit 0;;
  *) exit 2;;
esac
SH
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH" OWNER="$(id -un)" HOME_DIR="$tmp" SUPA="$tmp/supa" SAVE="$tmp/save"
# Comme sous cron : fichiers lisibles par tous par défaut, c'est au script de les rendre privés.
run() { (umask 022; sh "$root/nuit.sh" "$@"); }
fail() { echo "ÉCHEC : $1" >&2; ls -la "$SAVE" >&2; exit 1; }
count() { find "$SAVE" -maxdepth 1 -name "$1" | wc -l | tr -d ' '; }
refused() { if run > "$tmp/out" 2>&1; then fail "$1 : aurait dû échouer"; fi; }

# 1. Base muette, copie vide ou illisible : rien n'est gardé, l'échec est noté.
FAKE_DUMP=fail refused 'base muette'
FAKE_DUMP=empty refused 'copie vide'
FAKE_RESTORE=fail refused 'copie illisible'
[ "$(count 'nuit-*')" = 0 ] && [ -f "$SAVE/nuit.log" ] || fail 'un échec ne doit laisser que le journal'
[ "$(count '.nuit-*')" = 0 ] || fail 'copie partielle laissée'
[ "$(grep -c 'ÉCHEC' "$SAVE/nuit.log")" = 3 ] || fail 'les 3 échecs doivent être notés'

# 2. Anciennes copies : celles de nuit sont triées, celles faites à la main ne sont jamais touchées.
old() { printf x > "$SAVE/$1"; touch -d "$2" "$SAVE/$1"; }
old nuit-20260101-030000.dump '40 days ago'; old nuit-20261201-030000.dump '20 days ago'
old base-20261129-232559.dump '400 days ago'; old stockage-20261129-232751.tar.gz '400 days ago'; old SHA256SUMS '400 days ago'
old nuit-stockage-20261001-030000.tar.gz '80 days ago'; old nuit-stockage-20261101-030000.tar.gz '50 days ago'; old nuit-stockage-20261201-030000.tar.gz '20 days ago'

# 3. Première copie du jour : base + photos, relisibles par leur propriétaire seulement.
run > "$tmp/out" || fail 'la copie aurait dû réussir'
today=$(date +%Y%m%d)
dump=$(find "$SAVE" -maxdepth 1 -name "nuit-$today-*.dump"); [ -n "$dump" ] || fail 'copie du jour absente'
grep -q 'PGDMP copie de test' "$dump" || fail 'contenu de la copie'
[ "$(stat -c %a "$dump")" = 600 ] || fail 'la copie doit être privée (600)'
files=$(find "$SAVE" -maxdepth 1 -name "nuit-stockage-$today-*.tar.gz"); [ -n "$files" ] || fail 'copie des photos absente'
tar -tzf "$files" | grep -q 'storage/a.webp' || fail 'photos non copiées'
[ "$(stat -c %a "$files")" = 600 ] || fail 'la copie des photos doit être privée (600)'
[ ! -e "$SAVE/nuit-20260101-030000.dump" ] || fail 'copie de nuit de plus de 30 jours gardée'
[ -e "$SAVE/nuit-20261201-030000.dump" ] || fail 'copie de nuit récente supprimée'
[ -e "$SAVE/base-20261129-232559.dump" ] && [ -e "$SAVE/stockage-20261129-232751.tar.gz" ] && [ -e "$SAVE/SHA256SUMS" ] || fail 'copie faite à la main supprimée'
[ "$(count 'nuit-stockage-*.tar.gz')" = 2 ] && [ -e "$SAVE/nuit-stockage-20261201-030000.tar.gz" ] || fail 'les 2 dernières copies de photos doivent rester'
grep -q 'OK base' "$SAVE/nuit.log" || fail 'réussite non notée'

# 4. Le cron repasse dans l'heure : rien de plus, même si la base ne répond plus.
before=$(ls -la "$SAVE" | md5sum)
run > "$tmp/out"; FAKE_DUMP=fail run > "$tmp/out"
[ "$(ls -la "$SAVE" | md5sum)" = "$before" ] || fail 'une seconde copie le même jour'

# 5. Le lendemain : nouvelle copie de la base, mais pas des photos (celle de la semaine suffit).
mv "$dump" "$SAVE/nuit-20261224-030000.dump"
sleep 1
run > "$tmp/out" || fail 'copie du lendemain'
[ "$(count "nuit-$today-*.dump")" = 1 ] || fail 'copie du lendemain absente'
[ "$(count 'nuit-stockage-*.tar.gz')" = 2 ] && [ -e "$files" ] && [ "$(count "nuit-stockage-$today-*.tar.gz")" = 1 ] || fail 'photos recopiées alors que la copie de la semaine existe'

# 6. Dossier de la base introuvable : refus net, rien d'écrit ailleurs.
if SUPA="$tmp/absent" run > "$tmp/out" 2>&1; then fail 'dossier absent accepté'; fi
# 7. L'installation demande les droits administrateur.
if [ "$(id -u)" != 0 ]; then if run installer > "$tmp/out" 2>&1; then fail 'installation sans sudo acceptée'; fi; grep -q 'sudo' "$tmp/out" || fail 'message sudo'; fi
echo 'copie de nuit : tous les essais passent'

#!/bin/sh
# Copie automatique de la vraie base Stock Vinted (Supabase dans Ubuntu, sur le PC).
#
# Lancée chaque heure par cron (root) ; elle ne travaille qu'une fois par jour : la première heure où le PC est
# allumé. Elle garde 30 jours de copies de la base (quelques Mo chacune) et, une fois par semaine, une copie des
# photos et fichiers (les 2 dernières). Elle ne touche jamais aux copies faites à la main (base-*, stockage-*).
#
# Installation, une seule fois, dans Ubuntu :
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/sauvegarde/nuit.sh installer
# Faire une copie tout de suite :
#   sudo sh /mnt/c/Users/utilisateur/vinted-stock/tools/sauvegarde/nuit.sh
# Arrêter :
#   sudo rm /etc/cron.d/stock-vinted-sauvegarde
set -eu

OWNER=${OWNER:-${SUDO_USER:-utilisateur}}
HOME_DIR=${HOME_DIR:-$(getent passwd "$OWNER" | cut -d: -f6)}
SUPA=${SUPA:-$HOME_DIR/supabase-stock-vinted}
SAVE=${SAVE:-$HOME_DIR/sauvegardes-stock-vinted}
KEEP_DAYS=${KEEP_DAYS:-30}
KEEP_FILES=${KEEP_FILES:-2}
BIN=${BIN:-/usr/local/bin/stock-vinted-sauvegarde}
CRON=${CRON:-/etc/cron.d/stock-vinted-sauvegarde}

if [ "${1:-}" = installer ]; then
  [ "$(id -u)" = 0 ] || { echo "Lance la commande avec sudo devant." >&2; exit 1; }
  install -m 755 "$0" "$BIN"
  printf '%s\n' "# Copie quotidienne de la base Stock Vinted (une fois par jour, à la première heure où le PC est allumé)." \
    "17 * * * * root OWNER=$OWNER $BIN >/dev/null 2>&1" > "$CRON"
  chmod 644 "$CRON"
  echo "Installé. Première copie maintenant :"
  OWNER=$OWNER "$BIN"
  exit 0
fi

[ -d "$SUPA" ] || { echo "Dossier introuvable : $SUPA" >&2; exit 1; }
dc() { docker compose --project-directory "$SUPA" -f "$SUPA/docker-compose.yml" "$@"; }
day=$(date +%Y%m%d); stamp=$(date +%Y%m%d-%H%M%S)
install -d -m 700 -o "$OWNER" -g "$OWNER" "$SAVE"
log() { printf '%s %s\n' "$(date '+%F %T')" "$1" >> "$SAVE/nuit.log"; chown "$OWNER:$OWNER" "$SAVE/nuit.log" 2>/dev/null || true; }

# Déjà faite aujourd'hui : rien à faire (le cron repasse chaque heure).
for done in "$SAVE"/nuit-"$day"-*.dump; do [ -e "$done" ] && exit 0; done

part="$SAVE/.nuit-$stamp.partiel"
fail() { rm -f "$part" "$part.tar"; log "ÉCHEC : $1"; echo "Copie impossible : $1" >&2; exit 1; }

dc exec -T db pg_dump -U postgres -d postgres -Fc > "$part" 2>/dev/null || fail "la base n'a pas répondu"
[ -s "$part" ] || fail "copie vide"
# Une copie n'est gardée que si elle est relisible.
dc exec -T db pg_restore --list < "$part" > /dev/null 2>&1 || fail "copie illisible"
chown "$OWNER:$OWNER" "$part"; chmod 600 "$part"
mv "$part" "$SAVE/nuit-$stamp.dump"
size=$(wc -c < "$SAVE/nuit-$stamp.dump" | tr -d ' ')

# Photos et fichiers : une copie par semaine (la première copie de nuit en fait une aussi).
files=''
recent=$(find "$SAVE" -maxdepth 1 -name 'nuit-stockage-*.tar.gz' -mtime -7 | head -1)
if [ -z "$recent" ] && [ -d "$SUPA/volumes/storage" ]; then
  if tar -C "$SUPA/volumes" -czf "$part.tar" storage 2>/dev/null; then
    chown "$OWNER:$OWNER" "$part.tar"; chmod 600 "$part.tar"
    mv "$part.tar" "$SAVE/nuit-stockage-$stamp.tar.gz"; files=' + photos et fichiers'
  else rm -f "$part.tar"; log "photos et fichiers non copiés cette fois"; fi
fi

# Ménage : seulement les copies de nuit, jamais celles faites à la main.
find "$SAVE" -maxdepth 1 -name 'nuit-*.dump' -mtime +"$KEEP_DAYS" -exec rm -f {} +
ls -1t "$SAVE"/nuit-stockage-*.tar.gz 2>/dev/null | tail -n +$((KEEP_FILES+1)) | while read -r old; do rm -f "$old"; done
find "$SAVE" -maxdepth 1 -name '.nuit-*.partiel*' -mmin +120 -exec rm -f {} +

log "OK base $size octets$files"
echo "Copie faite : $SAVE/nuit-$stamp.dump ($size octets)$files"

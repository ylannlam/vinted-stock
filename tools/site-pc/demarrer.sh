#!/bin/bash
# Garde le site allumé dans Ubuntu. Lancé chaque minute par cron : un seul exemplaire à la fois, relance après un arrêt.
D="$HOME/stock-vinted-site"; CLES="${STOCK_VINTED_CLES:-/mnt/c/Users/utilisateur/.stock-vinted-site/site.env}"
exec 9>"$D/verrou"; flock -n 9 || exit 0
[ -r "$CLES" ] && [ -f "$D/site/dist/index.html" ] || exit 0
export STOCK_VINTED_DATA="$D/donnees"; mkdir -p "$STOCK_VINTED_DATA"
cd "$D/site" || exit 1
while true; do
  [ -f "$D/site.log" ] && [ "$(stat -c %s "$D/site.log")" -gt 5000000 ] && mv -f "$D/site.log" "$D/site.old.log"
  debut=$(date +%s)
  "$D/node/bin/node" --env-file="$CLES" --max-old-space-size=350 tools/site-pc/serveur.mjs >>"$D/site.log" 2>&1 9>&- &
  echo $! >"$D/site.pid"; wait $!
  echo "$(date -Is) arrêt du site, relance" >>"$D/site.log"
  [ $(( $(date +%s) - debut )) -gt 60 ] && sleep 1 || sleep 20
done

#!/bin/sh
# Mesure la mémoire du serveur Ubuntu (WSL) et l'envoie au site Stock Vinted, qui affiche
# « Serveur saturé — augmente la RAM » quand elle commence à manquer.
#
# Installation (sans sudo), dans Ubuntu :
#   cp surveille-memoire.sh ~/stock-vinted-memoire.sh && chmod 700 ~/stock-vinted-memoire.sh
#   (crontab -l 2>/dev/null | grep -v stock-vinted-memoire; echo '* * * * * $HOME/stock-vinted-memoire.sh') | crontab -
# Le jeton est dans ~/.config/stock-vinted/memoire.jeton (lisible par l'utilisateur seul) ; le site n'en connaît que l'empreinte.
#
#   ~/stock-vinted-memoire.sh --affiche   montre la mesure sans rien envoyer
#   ~/stock-vinted-memoire.sh --envoie    envoie tout de suite
# Sans option (appel chaque minute) : un envoi toutes les 5 minutes, chaque minute quand la mémoire est serrée.

choix="${1:-}"
jeton="$HOME/.config/stock-vinted/memoire.jeton"
site="${STOCK_VINTED_SITE:-https://vinted-stock.vercel.app}"

set -- $(awk '/^MemTotal:/{t=$2}/^MemAvailable:/{a=$2}/^SwapTotal:/{s=$2}/^SwapFree:/{f=$2}
  END{printf "%d %d %d %d",t/1024,a/1024,s/1024,f/1024}' /proc/meminfo)
[ "$#" -eq 4 ] && [ "$1" -gt 0 ] || exit 1
total=$1 libre=$2 echange=$3 echange_libre=$4
pression=$(awk '/^some/{for(i=1;i<=NF;i++)if($i~/^avg60=/){sub("avg60=","",$i);print $i}}' /proc/pressure/memory 2>/dev/null)
case "$pression" in ''|*[!0-9.]*) pression=0;; esac
corps=$(printf '{"action":"server_memory","total":%d,"available":%d,"swapTotal":%d,"swapFree":%d,"pressure":%s}' \
  "$total" "$libre" "$echange" "$echange_libre" "$pression")

if [ "$choix" = "--affiche" ]; then echo "$corps"; exit 0; fi

# Mémoire serrée : moins de 15 % disponible, plus du tiers de l'échange utilisé, ou des programmes qui attendent.
serre=$(awk -v t="$total" -v a="$libre" -v s="$echange" -v f="$echange_libre" -v p="$pression" \
  'BEGIN{print (a<t*0.15||(s>0&&(s-f)>s/3)||p>=2)?1:0}')
minute=$(date +%M)
if [ "$choix" != "--envoie" ] && [ "$serre" != 1 ] && [ $((${minute#0} % 5)) -ne 0 ]; then exit 0; fi

[ -r "$jeton" ] || exit 1
# Le jeton passe par l'entrée standard : il n'apparaît pas dans la liste des programmes. Seule une réponse 2xx compte.
code=$(printf 'Authorization: Bearer svmem_%s\n' "$(cat "$jeton")" | curl -sS -m 20 -o /dev/null -w '%{http_code}' \
  -X POST "$site/api/collector" -H @- -H 'Content-Type: application/json' -d "$corps")
case "$code" in 2??) exit 0;; *) echo "Mesure refusée par le site (réponse $code)." >&2; exit 1;; esac

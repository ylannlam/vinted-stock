#!/bin/bash
# Installe une nouvelle version du site : modules, construction à côté, puis bascule. L'ancienne reste en service si une étape échoue.
set -e
D="$HOME/stock-vinted-site"; CLES="${STOCK_VINTED_CLES:-/mnt/c/Users/utilisateur/.stock-vinted-site/site.env}"
export PATH="$D/node/bin:$PATH"; cd "$D/site"
avant=$(git rev-parse HEAD)
if [ -n "$1" ]; then
  git fetch -q "$1" "+HEAD:refs/heads/recu"; git reset -q --hard recu
fi
retour(){ git reset -q --hard "$avant"; rm -rf dist-nouveau; echo "Mise à jour annulée, l'ancienne version reste en service."; }
trap retour ERR
git diff --quiet "$avant" HEAD -- package-lock.json || npm ci --no-audit --no-fund --loglevel=error >/dev/null
# Le fichier des clés est écrit par Windows : sans ce nettoyage, chaque valeur garderait un retour chariot.
set -a; . <(tr -d '\r' < "$CLES"); set +a
npx vite build --outDir dist-nouveau --emptyOutDir --logLevel error
[ -f dist-nouveau/index.html ]
trap - ERR
# Les morceaux de la version d'avant restent servis : une page déjà ouverte continue de marcher.
[ -d dist/assets ] && cp -n dist/assets/* dist-nouveau/assets/ 2>/dev/null || true
rm -rf dist-ancien; [ -d dist ] && mv dist dist-ancien; mv dist-nouveau dist
[ -f "$D/site.pid" ] && kill "$(cat "$D/site.pid")" 2>/dev/null || true
echo "Version $(git rev-parse --short HEAD) installée."

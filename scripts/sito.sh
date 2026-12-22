#!/usr/bin/env bash
# Prepara _sito/ e, senza argomenti, lo avvia in locale su http://localhost:8787 (database e memoria sul Mac, nessuna spesa).
#   ./scripts/sito.sh prepara   solo la cartella
set -e
cd "$(dirname "$0")/.."
rsync -a --delete --delete-excluded --exclude wrangler.toml --exclude .dev.vars --exclude .wrangler sito/ _sito/
mkdir -p _sito/camerino _sito/data
rsync -a --exclude '*.test.js' --exclude misura.mjs --exclude package.json v2/ _sito/camerino/
rsync -a font img _sito/ && rm -rf _sito/img/prova _sito/img/capi
cp data/v2-donna.json data/v2-uomo.json _sito/data/
[[ ${1:-} == prepara ]] && exit
[[ -f sito/.dev.vars ]] || printf "PROVA=1\nFINTA=https://sosukeaizen04.github.io/camerino-anteprima/v2/esempio-addosso.jpg\nSEGRETO=solo-in-locale\n" > sito/.dev.vars
# chiavi di prova pubbliche di Cloudflare: il controllo anti-bot passa sempre
grep -q TURNSTILE sito/.dev.vars || printf "\nTURNSTILE_CHIAVE=1x00000000000000000000AA\nTURNSTILE_SEGRETO=1x0000000000000000000000000000000AA\n" >> sito/.dev.vars
# attesa finta come quella vera (~15 s), per vedere le schermate d'attesa; RITARDO=0 per i collaudi veloci
grep -q RITARDO sito/.dev.vars || printf "RITARDO=12000\n" >> sito/.dev.vars
# in locale le immagini sono finte: il tetto del giorno non deve fermare i collaudi
# la prova finta restituisce un foglio a quattro viste vero (generato il 22/12), così il giro dell'avatar si prova in locale
grep -q FINTA_FOGLIO sito/.dev.vars || printf "\nFINTA_FOGLIO=http://127.0.0.1:8787/camerino/esempio-foglio.jpg\n" >> sito/.dev.vars
grep -q LIMITE_GIORNO sito/.dev.vars || printf "LIMITE_GIORNO=100000\n" >> sito/.dev.vars
grep -q OSPITI_PER sito/.dev.vars || printf "OSPITI_PER_CONNESSIONE=100000\n" >> sito/.dev.vars
cd sito
npx -y wrangler@4 d1 execute camerino --local --file ../server/schema.sql >/dev/null
exec npx -y wrangler@4 dev --port 8787 --test-scheduled

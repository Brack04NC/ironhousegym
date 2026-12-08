#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 1 ]]; then
  echo 'Uso: bash scripts/verify-d1-backup.sh DIRECTORY_BACKUP' >&2
  exit 2
fi

backup_dir=$(cd -- "$1" && pwd -P)
repo_dir=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
cd -- "$backup_dir"
if ! sha256sum schema.sql dati.sql | cmp -s backup.sha256 -; then
  echo 'I due file SQL non corrispondono al manifesto backup.sha256.' >&2
  exit 1
fi

restore_dir=$(mktemp -d "$backup_dir/prova-XXXXXXXX")
log="$restore_dir/importazione.log"
trap 'echo "Verifica interrotta. Controlla la directory privata $restore_dir." >&2' ERR
cd -- "$repo_dir"
wrangler=(node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js)
local_db=(d1 execute DB --local --persist-to "$restore_dir/state" --config wrangler.json)

for dump in schema.sql dati.sql; do
  "${wrangler[@]}" "${local_db[@]}" --file "$backup_dir/$dump" >> "$log" 2>&1
done

totals='SELECT (SELECT count(*) FROM d1_migrations) AS migrazioni, (SELECT count(*) FROM members) AS iscritti, (SELECT count(*) FROM workouts) AS schede, (SELECT count(*) FROM entries) AS allenamenti'
result=$("${wrangler[@]}" "${local_db[@]}" --json --command "$totals; PRAGMA foreign_key_check; PRAGMA quick_check;" 2>> "$log")
jq -e --slurpfile expected "$backup_dir/conteggi.json" '
  if length != 3 or any(.[]; .success != true) then error("Verifica D1 incompleta")
  elif ($expected | length) != 1 or .[0].results != $expected then error("Conteggi diversi dal backup")
  elif .[1].results != [] then error("Violazioni delle chiavi esterne")
  elif .[2].results != [{"quick_check":"ok"}] then error("quick_check fallito")
  else true end
' <<< "$result" > /dev/null

jq -n --arg completed "$(date -u +%FT%TZ)" --argjson seconds "$SECONDS" --slurpfile totals "$backup_dir/conteggi.json" \
  '{completato_utc:$completed, durata_secondi:$seconds, conteggi:$totals[0], violazioni_fk:0, quick_check:"ok"}' \
  > "$restore_dir/verifica.json"
echo "Ripristino verificato. Esito aggregato in $restore_dir/verifica.json"

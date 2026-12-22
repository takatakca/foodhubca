#!/usr/bin/env bash
# Is the production host calm enough for a release? One reading every 20 seconds, 180 good ones in a row: one hour.
#
#   watch-host.sh [--readings 180]
#
# Read-only and light: /proc and one public address. It never calls Docker, whose commands weigh on a full host.
# It stops at the first bad reading, because the hour then has to start again. The limits are those of
# prepare-image.sh: MIN_AVAILABLE_MIB (1024) and MAX_PRESSURE_PCT (10).
# Exit 0: every reading passed. Exit 1: one failed, the last line says why. Exit 2: the host figures are not readable.
set -euo pipefail

proc=${FOODHUB_PROC_DIR:-/proc}
url=${FOODHUB_RELEASE_URL:-https://foodhub.on2go.ca/api/release}
min=${MIN_AVAILABLE_MIB:-1024}
max=${MAX_PRESSURE_PCT:-10}
pause=${WATCH_PAUSE_SECONDS:-20}
readings=180

if [ "${1:-}" = --readings ] && [ $# -eq 2 ]; then readings=$2; shift 2; fi
if [ $# -ne 0 ] || ! [[ $readings =~ ^[1-9][0-9]{0,4}$ ]]; then echo 'Usage: watch-host.sh [--readings 180]' >&2; exit 64; fi

figures() {
  awk '$1 == "MemAvailable:" { mib = int($2 / 1024) }
       $1 == "full" { for (i = 2; i <= NF; i++) if (sub(/^avg60=/, "", $i)) pressure = int($i + 0.5) }
       $1 == "oom_kill" { killed = $2 }
       END { if (mib == "" || pressure == "" || killed == "") exit 1; print mib, pressure, killed }' \
    "$proc/meminfo" "$proc/pressure/memory" "$proc/vmstat" 2>/dev/null
}

before=''
for ((n = 1; n <= readings; n++)); do
  read -r available pressure killed < <(figures) || { echo 'STOP: the memory figures of this host are not readable' >&2; exit 2; }
  before=${before:-$killed}
  code=$(curl -s -o /dev/null -m 8 -w '%{http_code}' "$url" || true)
  echo "$(date +%T)  $n/$readings  $available MiB available, pressure $pressure %, $((killed - before)) new kills, site $code"
  bad=()
  [ "$available" -ge "$min" ] || bad+=("$available MiB available, $min needed")
  [ "$pressure" -le "$max" ] || bad+=("memory pressure $pressure %, limit $max")
  [ "$killed" -eq "$before" ] || bad+=("$((killed - before)) processes killed for lack of memory")
  [ "$code" = 200 ] || bad+=("the site answered $code")
  if [ ${#bad[@]} -gt 0 ]; then
    echo "FAIL at reading $n of $readings: $(printf '%s; ' "${bad[@]}" | sed 's/; $//'). The count starts again from zero."
    exit 1
  fi
  if [ "$n" -lt "$readings" ]; then sleep "$pause"; fi
done
echo "PASS: $readings good readings in a row over $((SECONDS / 60)) minutes."

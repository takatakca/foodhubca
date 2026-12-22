#!/usr/bin/env bash
# Is the production host calm enough for a release? One reading every 20 seconds, 180 good ones in a row: one hour.
#
#   watch-host.sh [--readings 180]
#
# Read-only and light: /proc, /sys and one public address. It never calls Docker, whose commands weigh on a full host.
# It stops at the first bad reading, because the hour then has to start again. The limits are those of
# prepare-image.sh: MIN_AVAILABLE_MIB (1024) and MAX_PRESSURE_PCT (10).
# It names the largest containers at the start and at the end: one that grew in between will fill the host again.
# Exit 0: every reading passed. Exit 1: one failed, the last line says why. Exit 2: the host figures are not readable.
set -euo pipefail

proc=${FOODHUB_PROC_DIR:-/proc}
cgroups=${FOODHUB_CGROUP_DIR:-/sys/fs/cgroup}
containers=${FOODHUB_CONTAINERS_DIR:-/var/lib/docker/containers}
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

largest() {
  local dir id bytes name list=''
  while read -r bytes id; do
    name=$(grep -o '"Name":"/[^"]*' "$containers/$id/config.v2.json" 2>/dev/null | head -n 1 | cut -d/ -f2 || true)
    list+="${name:-${id:0:12}} $((bytes / 1048576)) MiB, "
  done < <(for dir in "$cgroups"/system.slice/docker-*.scope "$cgroups"/docker/*/; do
    id=${dir%/} id=${id##*/} id=${id#docker-}
    bytes=$(cat "$dir/memory.current" 2>/dev/null) && echo "$bytes ${id%.scope}"
  done | sort -rn | head -n 8)
  [ -z "$list" ] || echo "Largest at the $1: ${list%, }"
}

largest start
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
    largest end
    echo "FAIL at reading $n of $readings: $(printf '%s; ' "${bad[@]}" | sed 's/; $//'). The count starts again from zero."
    exit 1
  fi
  if [ "$n" -lt "$readings" ]; then sleep "$pause"; fi
done
largest end
echo "PASS: $readings good readings in a row over $((SECONDS / 60)) minutes."

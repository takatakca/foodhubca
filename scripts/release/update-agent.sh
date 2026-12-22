#!/usr/bin/env bash
# Put a reviewed screen agent in service on ONE screen of the relay, or put the previous one back. Only that screen's
# agent container is replaced: its browser, profile and sign-in are not touched.
#
#   update-agent.sh --project COMPOSE_PROJECT --screen s01 --commit FULL_SHA [--apply]
#   update-agent.sh --project COMPOSE_PROJECT --screen s01 --back [--apply]
#
# For a relay whose agents run from a folder of their Compose project, mounted on /agent by docker-compose.override.yml.
# Without --apply it only checks. With it, the new agent must have a living page in front of it within three minutes,
# or the previous one comes back by itself. Look at the screen in Food Hub before doing the next one.
# Exit 0: done, or ready. 2: Docker or GitHub did not answer. 3: refused, nothing changed. 4: failed, see the last line.
set -euo pipefail

proc=${FOODHUB_PROC_DIR:-/proc}
source=${AGENT_SOURCE:-https://raw.githubusercontent.com/takatakca/foodhubca}
min=${MIN_AVAILABLE_MIB:-1024}
max=${MAX_PRESSURE_PCT:-10}
patience=${DOCKER_WAIT_SECONDS:-60}
pause=${CHECK_PAUSE_SECONDS:-10}
within=${WORKS_WITHIN_SECONDS:-180}
project='' screen='' commit='' back=0 apply=0 fresh='' edited=''

stop() { echo "STOP: $1" >&2; exit "$2"; }
trap 'rm -rf "$fresh" "$edited"' EXIT

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) apply=1; shift; continue ;;
    --back) back=1; shift; continue ;;
    --project|--screen|--commit) [ $# -ge 2 ] || stop "missing value for $1" 64 ;;
    *) stop "unknown option $1" 64 ;;
  esac
  case "$1" in
    --project) project=$2 ;;
    --screen) screen=$2 ;;
    --commit) commit=$2 ;;
  esac
  shift 2
done
[[ $project =~ ^[a-z0-9]{20,32}$ ]] || stop 'give the Compose project with --project' 64
[[ $screen =~ ^s[0-9]{2}$ ]] || stop 'give one screen with --screen, such as s01' 64
if [ "$back" = 1 ]; then [ -z "$commit" ] || stop 'choose --commit or --back' 64
else [[ $commit =~ ^[0-9a-f]{40}$ ]] || stop 'give the full commit with --commit' 64; fi

# A page that comes back takes memory again: never start on a host that has none.
read -r available pressure < <(awk '$1 == "MemAvailable:" { mib = int($2 / 1024) }
  $1 == "full" { for (i = 2; i <= NF; i++) if (sub(/^avg60=/, "", $i)) p = int($i + 0.5) }
  END { if (mib == "" || p == "") exit 1; print mib, p }' "$proc/meminfo" "$proc/pressure/memory" 2>/dev/null) ||
  stop 'the memory figures of this host are not readable' 2
echo "$(date +%T)  $available MiB available, memory pressure $pressure %."
[ "$available" -ge "$min" ] || stop "$min MiB available are needed" 3
[ "$pressure" -le "$max" ] || stop "the memory pressure must be at most $max %" 3

only() {
  local ids
  ids=$(timeout "$patience" docker ps -q --no-trunc --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$1") || stop 'Docker does not answer' 2
  [ "$(grep -c . <<< "$ids" || true)" -eq 1 ] || stop "one running container was expected for $1" 3
  echo "$ids"
}
look() { timeout "$patience" docker inspect -f "$2" "$1" || stop 'Docker does not answer' 2; }
label() { look "$1" "{{index .Config.Labels \"com.docker.compose.project.$2\"}}"; }

agent=$(only "$screen-agent")
browser=$(only "$screen")
folder=$(look "$agent" '{{range .Mounts}}{{if eq .Destination "/agent"}}{{.Source}}{{end}}{{end}}')
home=$(dirname "$folder")
old=$(basename "$folder")
override=$home/docker-compose.override.yml
[[ $old == agent-* && -f $folder/agent.mjs && -f $override ]] ||
  stop "the agent of $screen does not run from a folder mounted by docker-compose.override.yml" 3

# The same files as the last time Compose made this container: nothing else may change with it.
files=()
IFS=, read -ra list < <(label "$agent" config_files)
for file in "${list[@]}"; do files+=(-f "$file"); done
environment=$(label "$agent" environment_file)
compose() {
  local overriding=$1; shift
  timeout "$patience" docker compose -p "$project" ${environment:+--env-file "$environment"} "${files[@]/$override/$overriding}" "$@"
}
hashes() { compose "$1" config --hash '*' 2>/dev/null | sort; }
before=$(hashes "$override") || stop 'Compose cannot read the configuration of the relay' 2
replace() { compose "$override" "$@" up -d --no-deps --no-build --pull never "$screen-agent" 2>&1; }
same=$(replace --dry-run) || stop 'Compose cannot simulate a start' 2
[[ $same == *Running* && $same != *Recreate* ]] ||
  stop "the running agent of $screen does not match the files on this host: find out why before replacing it" 3

if [ "$back" = 1 ]; then
  new=$(cat "$home/.agent-before-$screen" 2>/dev/null) || stop "no previous agent is known for $screen" 3
  [ -f "$home/$new/agent.mjs" ] || stop "$new is no longer on this host" 3
else
  fresh=$(mktemp -d "$home/.agent-new-XXXXXX")
  get() { curl -fsSL --retry 3 -m 60 "$source/$commit/deploy/screens/agent/$1" -o "$fresh/$1" && [ -s "$fresh/$1" ]; }
  get Dockerfile || stop "GitHub did not give the agent of $commit" 2
  names=$(sed -n 's/^COPY --chown=node:node \(.*\) \.\/$/\1/p' "$fresh/Dockerfile")
  [[ $names == agent.mjs\ * ]] || stop 'the Dockerfile of that agent does not list its files as expected' 3
  for name in package.json $names; do
    [[ $name =~ ^[a-z.-]+$ ]] || stop "unexpected file name in the Dockerfile" 3
    get "$name" || stop "GitHub did not give $name" 2
  done
  version=$(sed -n "s/^const VERSION = 'agent-\([0-9.]*\)';$/\1/p" "$fresh/agent.mjs")
  [ -n "$version" ] || stop 'the version of that agent is not readable' 3
  new=agent-$version-${commit:0:7}
  [ "$new" != "$old" ] || stop "$screen already runs $new" 3
  cp -a "$folder/node_modules" "$fresh/node_modules" || stop 'the libraries of the running agent are not readable' 3
  wanted=$(sed -n 's/.*"playwright-core": "\([0-9.]*\)".*/\1/p' "$fresh/package.json")
  grep -q "^ *\"version\": \"$wanted\"" "$fresh/node_modules/playwright-core/package.json" ||
    stop "that agent needs playwright-core $wanted, and the running one has another version" 3
  chmod -R a+rX "$fresh" # the agent does not run as root
  # Without settings an agent says which are missing and leaves: by then it has found every file it needs.
  said=$(timeout "$patience" docker run --rm --network none -v "$fresh:/agent:ro" -w /agent \
    "$(look "$agent" '{{.Config.Image}}')" node agent.mjs 2>&1 || true)
  [[ $said == *'Missing FOODHUB_URL'* ]] || stop "that agent does not start: $(tail -n 1 <<< "$said" | cut -c1-200)" 3
fi

# One line of the mount file changes, in the block of this agent only.
edited=$home/.docker-compose.override.$$.yml
awk -v key="$screen-agent:" -v old="$old" -v new="$new" '
  { match($0, /^ */); depth = RLENGTH; blank = ($0 ~ /^ *(#.*)?$/) }
  inside && !blank && depth <= at { inside = 0 }
  inside && (i = index($0, old)) { $0 = substr($0, 1, i - 1) new substr($0, i + length(old)) }
  $1 == key { inside = 1; at = depth }
  { print }' "$override" > "$edited"
[ "$(diff "$override" "$edited" | grep -c '^>' || true)" -eq 1 ] || stop "docker-compose.override.yml does not mount $old once for $screen-agent" 3
after=$(hashes "$edited") || stop 'Compose refuses the new mount file' 3
[ "$(diff <(echo "$before") <(echo "$after") | sed -n 's/^> \([^ ]*\) .*/\1/p')" = "$screen-agent" ] ||
  stop "something other than the agent of $screen would change" 3

if [ "$apply" = 0 ]; then echo "READY: $screen would go from $old to $new. Nothing was changed."; exit 0; fi

if [ "$back" = 0 ]; then
  rm -rf "${home:?}/$new" && mv "$fresh" "$home/$new"
fi
cp -p "$override" "$home/docker-compose.override.yml.before-$screen"
cat "$edited" > "$override"

# "tabs dead", as the browser itself tells them. An agent without dead-tab.mjs cannot ask: it only has to stay up.
page() {
  if [ -f "$home/$1/dead-tab.mjs" ]; then
    timeout "$patience" docker exec "$2" node -e "import('/agent/dead-tab.mjs').then((m) => m.listTabs('http://127.0.0.1:9222')).then((t) => console.log(t.length, t.filter((x) => x.dead).length))" 2>/dev/null || true
  else echo '1 0'; fi
}
works() {
  local good=0 id up restarts tabs dead end=$((SECONDS + within))
  while [ $SECONDS -lt $end ]; do
    sleep "$pause"
    id=$(only "$screen-agent") || continue
    read -r up restarts <<< "$(look "$id" '{{.State.Running}} {{.RestartCount}}')" || true
    [ "${restarts:-0}" -lt 3 ] || return 1 # it keeps falling over: no need to wait
    [ "$id" != "$agent" ] && [ "$up $restarts" = 'true 0' ] || continue
    read -r tabs dead <<< "$(page "$1" "$id")" || true
    if [ "${tabs:-0}" -ge 1 ] && [ "$dead" = 0 ]; then good=$((good + 1)); else good=0; fi
    if [ $good -ge 2 ]; then return 0; fi
  done
  return 1
}

echo "$(date +%T)  $screen: from $old to $new."
if replace > /dev/null && works "$new"; then
  [ "$(only "$screen")" = "$browser" ] || stop "the agent works, but the browser of $screen was replaced too" 4
  echo "$old" > "$home/.agent-before-$screen"
  if [ -f "$home/$new/dead-tab.mjs" ]; then page='and its page is alive'; else page='and stays up. It cannot tell whether its page is alive: look at the screen in Food Hub'; fi
  echo "DONE: $screen runs $new $page. Its browser was not touched. To undo: --screen $screen --back --apply"
  exit 0
fi
cp -p "$home/docker-compose.override.yml.before-$screen" "$override"
if replace > /dev/null; then stop "$new did not work on $screen: $old is back" 4; fi
stop "$new did not work on $screen, and $old did not start again. In $home: docker compose -p $project up -d --no-deps --no-build $screen-agent" 4

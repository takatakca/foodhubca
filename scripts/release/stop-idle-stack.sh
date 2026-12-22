#!/usr/bin/env bash
# Stop one self-hosted Supabase stack that serves nothing, to give memory back to the production host. Nothing is
# deleted: its containers and volumes stay, and "docker start" brings it back.
#
#   stop-idle-stack.sh --project COMPOSE_PROJECT --containers N --at-least N [--apply]
#
# Use --apply only with the owner's written approval for that exact project. Without it, this only checks.
# --containers: the running containers the project must have, no more and no fewer.
# --at-least: how many answers its gateway log must hold, with not one success among them. An emptied or half-read log
# never passes for an idle stack.
# Made for a host that freezes: start it with "setsid nohup", and it goes on when the console drops.
# Exit 0: stopped, or idle and ready to stop. Exit 2: Docker did not answer. Exit 3: not idle, or not that stack.
set -euo pipefail

keep=${STOP_LIST_DIR:-/root}
patience=${DOCKER_WAIT_SECONDS:-600}
project='' containers='' floor='' apply=0

stop() { echo "STOP: $1" >&2; exit "$2"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) apply=1; shift; continue ;;
    --project|--containers|--at-least) [ $# -ge 2 ] || stop "missing value for $1" 64 ;;
    *) stop "unknown option $1" 64 ;;
  esac
  case "$1" in
    --project) project=$2 ;;
    --containers) containers=$2 ;;
    --at-least) floor=$2 ;;
  esac
  shift 2
done
[[ $project =~ ^[a-z0-9]{20,32}$ ]] || stop 'give the Compose project with --project' 64
[[ $containers =~ ^[1-9][0-9]?$ ]] || stop 'give the expected number of containers with --containers' 64
[[ $floor =~ ^[1-9][0-9]*$ ]] || stop 'give the answers its log must hold with --at-least' 64

running() { timeout "$patience" docker ps -q --filter "label=com.docker.compose.project=$project"; }

# An access line reads: address - user [time] "request" status size "referer" "agent". Other lines have no status there.
counts=$(timeout "$patience" docker logs "supabase-kong-$project" 2>/dev/null |
  awk -F'"' '{ split($3, after, " "); status = after[1] }
    status ~ /^[1-5][0-9][0-9]$/ { all++ }
    status ~ /^[23][0-9][0-9]$/ { good++ }
    END { print all + 0, good + 0 }') ||
  stop "the gateway log of $project is not readable" 2
read -r all good <<< "$counts"
echo "$(date +%T)  Gateway of $project: $all answers, $good successes."
[ "$good" -eq 0 ] || stop 'this stack has answered someone: leave it alone and ask the owner again' 3
[ "$all" -ge "$floor" ] || stop "its log holds fewer than $floor answers: it proves nothing" 3

ids=$(running) || stop 'the container list is not readable' 2
found=$(grep -c . <<< "$ids" || true)
echo "$(date +%T)  Running containers: $found."
[ "$found" -eq "$containers" ] || stop "expected $containers running containers" 3

if [ "$apply" = 0 ]; then echo 'CHECK ONLY: idle, nothing was stopped.'; exit 0; fi

list="$keep/stopped-$project.txt"
printf '%s\n' "$ids" > "$list"
echo "$(date +%T)  Stopping. To undo: docker start \$(cat $list)"
# shellcheck disable=SC2086 # one argument per container
docker stop -t 60 $ids > /dev/null || stop "Docker did not stop them all. Again when it answers: docker stop -t 60 \$(cat $list)" 2
left=$(running) || stop 'stopped, but the container list is not readable' 2
[ -z "$left" ] || stop "some are still running. Again: docker stop -t 60 \$(cat $list)" 2
echo "$(date +%T)  STOPPED: $found containers of $project. Volumes kept."

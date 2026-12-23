#!/usr/bin/env bash
# Prepare a published Food Hub image on the production host, so Coolify can release it without compiling there.
#
#   prepare-image.sh --app APP_UUID --sha SHA40 --digest sha256:HEX64 \
#                    --rollback-sha SHA40 --rollback-digest sha256:HEX64 [--apply]
#
# Without --apply it only reads and says what is missing. With --apply it pulls, checks, tags and protects the new
# image and the rollback image. It never deploys, restarts, stops or deletes anything: the single "Deploy" stays a
# person's click in Coolify, after the owner's approval for that exact commit.
#
# It refuses when the host is short of memory (MIN_AVAILABLE_MIB, default 1024), under memory pressure
# (MAX_PRESSURE_PCT, "full" over five minutes, default 10) or when Docker is slower than DOCKER_WAIT_SECONDS (30):
# a rolling release runs two Food Hub containers for a moment.
set -euo pipefail

repo=${FOODHUB_IMAGE_REPOSITORY:-ghcr.io/takatakca/foodhubca}
proc=${FOODHUB_PROC_DIR:-/proc}
url=${FOODHUB_RELEASE_URL:-https://foodhub.on2go.ca/api/release}
refs=${FOODHUB_REFS_URL:-https://github.com/takatakca/foodhubca.git/info/refs?service=git-upload-pack}
min=${MIN_AVAILABLE_MIB:-1024}
max=${MAX_PRESSURE_PCT:-10}
hold_seconds=${HOLD_SECONDS:-86400}
patience=${DOCKER_WAIT_SECONDS:-30}
app='' sha='' digest='' old_sha='' old_digest='' apply=0

stop() { echo "STOP: $1" >&2; exit "$2"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) apply=1; shift; continue ;;
    --app|--sha|--digest|--rollback-sha|--rollback-digest) [ $# -ge 2 ] || stop "missing value for $1" 64 ;;
    *) stop "unknown option $1" 64 ;;
  esac
  case "$1" in
    --app) app=$2 ;;
    --sha) sha=$2 ;;
    --digest) digest=$2 ;;
    --rollback-sha) old_sha=$2 ;;
    --rollback-digest) old_digest=$2 ;;
  esac
  shift 2
done

[[ $app =~ ^[a-z0-9]{20,32}$ ]] || stop 'give the Coolify application id with --app' 64
for value in "$sha" "$old_sha"; do [[ $value =~ ^[0-9a-f]{40}$ ]] || stop 'give both full 40-character commits' 64; done
for value in "$digest" "$old_digest"; do [[ $value =~ ^sha256:[0-9a-f]{64}$ ]] || stop 'give both image digests as sha256:…' 64; done
[ "$sha" != "$old_sha" ] || stop 'the new commit and the rollback commit are the same' 64

available=$(awk '/^MemAvailable:/ {print int($2 / 1024)}' "$proc/meminfo" 2>/dev/null || true)
pressure=$(awk '$1 == "full" {for (i = 2; i <= NF; i++) if (sub(/^avg300=/, "", $i)) print int($i + 0.5)}' "$proc/pressure/memory" 2>/dev/null || true)
[ -n "$available" ] && [ -n "$pressure" ] || stop 'memory figures are not readable on this host' 2
echo "Memory: $available MiB available (needs $min), pressure $pressure % over five minutes (limit $max)."
[ "$available" -ge "$min" ] || stop 'not enough memory for a rolling release' 2
[ "$pressure" -le "$max" ] || stop 'the host is under memory pressure' 2

# Going back must mean going back to what customers have now, even if someone released in the meantime.
served=$(curl -fsS -m 15 -w '\n%{http_code}' "$url" | python3 -c '
import json, sys
body, status = sys.stdin.read().rsplit("\n", 1)
release = json.loads(body)
if status != "200" or not isinstance(release, dict) or release.get("app") != "foodhub" or release.get("ok") is not True:
    sys.exit(1)
sha = release.get("sha")
if not isinstance(sha, str) or len(sha) != 40 or any(c not in "0123456789abcdef" for c in sha):
    sys.exit(1)
print(sha)
' 2>/dev/null) || served=''
[ "$served" = "$old_sha" ] || stop "the site serves '${served:-no readable version}', not the rollback commit" 3

# Coolify deploys the head of main, and compiles on this host when it has no image for it. This reads the branch the
# way "git ls-remote" does.
head=$(curl -s -m 20 "$refs" | tr -d '\000' | grep -aoE '[0-9a-f]{40} refs/heads/main$' | cut -c1-40 || true)
[ "$head" = "$sha" ] || stop "main is at '${head:-an unreadable commit}', not at the new commit: Coolify would compile" 3

# Prints what Docker says about an image or a container, or nothing when it does not exist. A Docker engine that
# hangs or fails must never look like a missing image: that is what a host out of memory does.
look() {
  local answer
  if answer=$(timeout "$patience" docker "$@" 2>&1); then echo "$answer"; return; fi
  [[ ${answer,,} == *'no such '* ]] || stop "Docker gave no usable answer within $patience seconds${answer:+: $answer}" 2
}
revision() { look image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'; }

prepare() {
  local commit=$1 wanted=$2 tag="$app:$1" ref="$repo@$2" found origin
  found=$(revision "$tag")
  if [ -n "$found" ]; then
    [ "$found" = "$commit" ] || stop "$tag carries another revision ($found)" 3
    origin=$(look image inspect "$tag" --format '{{join .RepoDigests " "}}')
    [[ $origin == *"$wanted"* ]] || stop "$tag comes from another image than $wanted" 3
    echo "Present: $tag"
  elif [ "$apply" = 1 ]; then
    docker pull --quiet "$ref" >/dev/null
    found=$(revision "$ref")
    [ "$found" = "$commit" ] || stop "$ref carries revision '${found:-none}', not $commit" 3
    docker tag "$ref" "$tag"
    echo "Pulled, checked and tagged: $tag"
  else
    echo "Missing: $tag. --apply would pull $ref."
  fi
}

# A tagged image that no container uses is removed by the next cleanup: Coolify keeps no old image on this server.
protect() {
  local name="hold-$1" state
  state=$(look container inspect "$name" --format '{{.State.Status}}')
  if [ -n "$state" ]; then
    echo "Protected: $name ($state)"
  elif [ "$apply" = 1 ]; then
    docker run --detach --name "$name" --network none --entrypoint sleep "$app:$1" "$hold_seconds" >/dev/null
    echo "Protected: $name, for $hold_seconds seconds"
  else
    echo "Not protected: --apply would start $name."
  fi
}

prepare "$old_sha" "$old_digest"
prepare "$sha" "$digest"
protect "$old_sha"
protect "$sha"

if [ "$apply" = 1 ]; then
  echo 'READY: merge nothing, then one "Deploy" in Coolify, never "Deploy (without cache)".'
  echo 'The log must say "Build step skipped". If it says "Building new image" or "Rebuilding image", cancel at once.'
  echo "After the proof and a stable day: docker rm -f hold-$sha hold-$old_sha"
else
  echo 'CHECK ONLY: nothing was changed.'
fi

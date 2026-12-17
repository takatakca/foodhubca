#!/usr/bin/env bash
# Run from a shell with the Android SDK, JDK and Gradle already set up.
set +x
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
project=$(cd "$here/.." && pwd)
build=${FH_NEXT_BUILD:-"$project/../../.next"}
if [[ ! -f "$build/BUILD_ID" || ! -d "$build/../node_modules/next" ]]; then
  echo 'Build FoodHub with npm run build first, or set FH_NEXT_BUILD to a compiled .next directory.' >&2
  exit 1
fi
build=$(cd "$build" && pwd)
temp=$(mktemp -d "${TMPDIR:-/tmp}/foodhub-fixture.XXXXXXXX")
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf -- "$temp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Copy build outputs only. No project environment, source, logs, credentials or cached responses.
mkdir -p "$temp/site/.next"
for entry in "$build"/*; do
  case "${entry##*/}" in cache|diagnostics|trace|trace-*|standalone|dev) continue ;; esac
  cp -R "$entry" "$temp/site/.next/"
done
ln -s "$build/../node_modules" "$temp/site/node_modules"
printf '{"private":true}\n' > "$temp/site/package.json"
cp "$here/server.cjs" "$here/control.cjs" "$temp/"
env -i PATH="$PATH" HOME="$temp" TMPDIR="$temp" node "$temp/server.cjs" >"$temp/server.log" 2>&1 &
pid=$!
for ((i=0; i<300; i++)); do
  [[ -f "$temp/ready" ]] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
if [[ ! -f "$temp/ready" ]]; then
  echo 'The isolated Next fixture did not start. No tests were run.' >&2
  exit 1
fi

# The ephemeral login is generated locally, never passed in a command argument or printed.
export FH_FIXTURE_URL="http://127.0.0.1:$(<"$temp/ready")"
export FH_FIXTURE_USERNAME=owner
export FH_FIXTURE_PASSWORD="$(<"$temp/private")"
export FH_FIXTURE_LOCATION=DEMO
export FH_FIXTURE_CONTROL="$temp/control.cjs"
rm -f "$temp/private"
if [[ "${1:-}" == "--api-only" ]]; then
  python3 "$here/check.py"
else
  cd "$project"
  # The Gradle test task doesn't treat fixture environment variables as input changes.
  gradle --console=plain :app:testDebugUnitTest --rerun-tasks --offline
fi

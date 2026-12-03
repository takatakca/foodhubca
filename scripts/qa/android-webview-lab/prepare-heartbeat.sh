#!/usr/bin/env bash
set -euo pipefail

root=$1
runtime=$2
revision=$3
lab=$(cd "$(dirname "$0")" && pwd)
client=$(mktemp -d)
trap 'rm -rf -- "$client"' EXIT
git -C "$root" archive "$revision" components/live/device-heartbeat.tsx lib/ui/sound.ts package.json package-lock.json | tar -x -C "$client"
cp "$lab/heartbeat-entry.mjs" "$lab/heartbeat-build.mjs" "$client/"
(cd "$client" && npm ci --ignore-scripts --no-audit --no-fund && node heartbeat-build.mjs)
mkdir -p "$runtime"
cp "$client/dist/heartbeat.js" "$runtime/heartbeat.js"
printf 'Heartbeat sources %s, component blob %s\n' "$revision" "$(git -C "$root" rev-parse "$revision:components/live/device-heartbeat.tsx")"

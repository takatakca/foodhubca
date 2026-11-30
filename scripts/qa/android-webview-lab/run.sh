#!/usr/bin/env bash
set -euo pipefail

runtime=$1
lab=$(cd "$(dirname "$0")" && pwd)
pkg=ca.takatak.foodhub.tablet.httpfixture
activity="$pkg/ca.takatak.foodhub.tablet.MainActivity"
data="system-images;android-34;google_apis;x86_64"

set +o pipefail
yes | sdkmanager "$data"
set -o pipefail
printf 'no\n' | avdmanager create avd --force --name foodhub_fixture --package "$data"
accel=off
if [[ -r /dev/kvm && -w /dev/kvm ]] && emulator -accel-check; then
  accel=on
fi
printf 'Emulator acceleration: %s\n' "$accel"
emulator @foodhub_fixture -accel "$accel" -no-window -noaudio -no-snapshot -no-boot-anim \
  -gpu swiftshader_indirect -memory 2048 -cores 2 >"$runtime/emulator.log" 2>&1 &
emulator_pid=$!
fixture_pid=
cleanup() {
  result=$?
  if [[ $result != 0 ]]; then
    tail -n 45 "$runtime/emulator.log" || true
    adb shell dumpsys webviewupdate | head -n 15 || true
  fi
  if [[ -n $fixture_pid ]]; then
    kill "$fixture_pid" 2>/dev/null || true
  fi
  kill "$emulator_pid" 2>/dev/null || true
}
trap cleanup EXIT

wait_for_boot() {
  local previous=${1:-}
  timeout 650 bash -c '
    while true; do
      booted=$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")
      boot_id=$(adb shell cat /proc/sys/kernel/random/boot_id 2>/dev/null | tr -d "\r")
      if [[ "$booted" == 1 && "$boot_id" != "$1" && -n "$boot_id" ]]; then
        adb shell cmd package list packages android >/dev/null 2>&1 && exit
      fi
      sleep 5
    done
  ' wait "$previous"
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell wm dismiss-keyguard
}

set_scenario() {
  printf '%s %s\n' "$1" "$2" >"$runtime/scenario.tmp"
  mv "$runtime/scenario.tmp" "$runtime/scenario"
}

wait_for_boot
adb shell getprop ro.build.version.sdk
adb shell dumpsys webviewupdate | sed -n '1,16p'
set_scenario preflight success
touch "$runtime/ledger.jsonl"
python3 "$lab/mock.py" "$runtime" &
fixture_pid=$!
# Verify the endpoint chain and the IP subject. The test installs only the CA in its own debug APK.
curl --fail --silent --show-error --retry 10 --retry-connrefused --retry-delay 1 --noproxy '*' \
  --connect-to 10.0.2.2:18443:127.0.0.1:18443 --cacert "$runtime/ca.crt" https://10.0.2.2:18443/kitchen \
  | grep -F 'Synthetic kitchen ready'

ledger() {
  python3 "$lab/verify.py" "$runtime/ledger.jsonl" "$@"
}

launch() {
  adb shell am force-stop "$pkg"
  set_scenario "$1" "$2"
  adb shell am start -W -n "$activity"
}

install() {
  adb uninstall "$pkg" >/dev/null 2>&1 || true
  adb install -g "$runtime/$1/app/build/outputs/apk/debug/app-debug.apk"
  adb shell dumpsys package "$pkg" | rg 'versionName=' | head -n 1
}

wait_for_ui() {
  local wanted=$1
  local tries=12
  until (( tries == 0 )); do
    if adb shell uiautomator dump /sdcard/foodhub-fixture.xml >/dev/null 2>&1 \
      && adb exec-out cat /sdcard/foodhub-fixture.xml | grep -Fq "$wanted"; then
      printf 'Visible via UI Automator: %s\n' "$wanted"
      return
    fi
    tries=$((tries - 1))
    sleep 2
  done
  printf 'Visible UI marker not found: %s\n' "$wanted" >&2
  return 1
}

install baseline
launch before-503 retry
ledger wait before-503 /kitchen 503
sleep 14
ledger exact before-503 /kitchen 503

install fixed
launch after-503 retry
ledger wait after-503 /kitchen 503,200
ledger exact after-503 /kitchen 503,200 --minimum-delay 8
wait_for_ui 'Synthetic kitchen ready'
sleep 12
ledger exact after-503 /kitchen 503,200

launch after-401 auth
ledger wait after-401 /kitchen 401
wait_for_ui 'Synthetic sign in'
sleep 13
ledger exact after-401 /kitchen 401

launch after-image-503 subresource
ledger wait after-image-503 /status.png 503
wait_for_ui 'Synthetic kitchen with image'
sleep 13
ledger exact after-image-503 /kitchen 200
ledger exact after-image-503 /status.png 503

launch after-cold-disconnect offline
ledger wait after-cold-disconnect /kitchen 0
wait_for_ui 'Nouvel essai dans 10 secondes'
set_scenario after-cold-restored success
ledger wait after-cold-restored /kitchen 200
wait_for_ui 'Synthetic kitchen ready'

boot_before=$(adb shell cat /proc/sys/kernel/random/boot_id | tr -d '\r')
set_scenario after-reboot success
adb reboot
wait_for_boot "$boot_before"
# Wait for BOOT_COMPLETED to start the real print-queue listener, before starting UI ourselves.
ledger wait after-reboot /api/foodhub/kitchen/print-queue 401 --timeout 65
ledger exact after-reboot /kitchen ''
adb shell am start -W -n "$activity"
ledger wait after-reboot /kitchen 200
wait_for_ui 'Synthetic kitchen ready'
ledger readonly

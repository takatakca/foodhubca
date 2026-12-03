#!/usr/bin/env bash
set -euo pipefail

runtime=$1
profile=${2:-standalone}
lab=$(cd "$(dirname "$0")" && pwd)
pkg=ca.takatak.foodhub.tablet.httpfixture
activity="$pkg/ca.takatak.foodhub.tablet.MainActivity"
google_image="system-images;android-34;google_apis;x86_64"
aosp_image="system-images;android-34;default;x86_64"
for required in awk curl df find grep ldd python3 sed sort timeout tr yes; do
  command -v "$required" >/dev/null || { printf 'Missing runner command: %s\n' "$required" >&2; exit 1; }
done
sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
test -d "$sdk_root"
sdk_manager="$sdk_root/cmdline-tools/latest/bin/sdkmanager"
if [[ ! -x $sdk_manager ]]; then
  sdk_manager="$(find "$sdk_root/cmdline-tools" -name sdkmanager -type f | sort -V | tail -n 1)"
fi
test -x "$sdk_manager"
avd_manager="$(dirname "$sdk_manager")/avdmanager"
test -x "$avd_manager"
export PATH="$sdk_root/emulator:$sdk_root/platform-tools:$PATH"
export ANDROID_USER_HOME="$runtime/android-user"
export ANDROID_AVD_HOME="$runtime/avd"
mkdir -p "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"

emulator_pid=
fixture_pid=
kvm_acl_changed=
cleanup() {
  result=$?
  if [[ $result != 0 ]]; then
    if [[ -f "$runtime/emulator.log" ]]; then tail -n 45 "$runtime/emulator.log"; fi
    timeout 8 adb devices || true
    timeout 8 adb shell getprop sys.boot_completed || true
    timeout 8 adb shell dumpsys webviewupdate | sed -n '1,15p' || true
  fi
  if [[ -n $fixture_pid ]]; then
    kill "$fixture_pid" 2>/dev/null || true
  fi
  if [[ -n $emulator_pid ]]; then
    kill "$emulator_pid" 2>/dev/null || true
  fi
  if [[ -n $kvm_acl_changed ]]; then
    sudo -n setfacl --restore="$runtime/kvm-original.acl"
  fi
}
trap cleanup EXIT

df -h "$runtime" "$sdk_root"
if [[ -d "$sdk_root/system-images" ]]; then
  find "$sdk_root/system-images" -maxdepth 4 -name system.img -printf 'Preinstalled system image: %P\n'
fi

install_sdk_package() {
  local package=$1
  local attempt
  for attempt in 1 2; do
    printf 'SDK package %s (attempt %s)\n' "$package" "$attempt"
    if timeout 240 "$sdk_manager" --sdk_root="$sdk_root" "$package" < <(yes 2>/dev/null); then
      return
    fi
    df -h "$runtime" "$sdk_root"
    if [[ $package == system-images* && -d "$sdk_root/.temp" ]]; then
      # Delete only an incomplete SDK system image download from this workflow.
      find "$sdk_root/.temp" -maxdepth 3 -type f -name '*x86_64-34*.zip' -print -delete
    fi
  done
  return 1
}

if [[ ! -x "$sdk_root/emulator/emulator" ]]; then install_sdk_package emulator; fi
if [[ ! -x "$sdk_root/platform-tools/adb" ]]; then install_sdk_package platform-tools; fi

check_emulator_dependencies() {
  local root="$sdk_root/emulator"
  local target
  local missing=0
  test -x "$root/qemu/linux-x86_64/qemu-system-x86_64" || return 1
  for target in \
    "$root/emulator" \
    "$root/qemu/linux-x86_64/qemu-system-x86_64" \
    "$root/lib64/qt/plugins/platforms/libqxcb.so" \
    "$root/lib64/qt/plugins/platforms/libqoffscreen.so"; do
    [[ -f $target ]] || continue
    printf 'Runtime dependency check: %s\n' "${target#"$root/"}"
    if ! timeout 12 env LD_LIBRARY_PATH="$root/lib64:$root/lib64/qt/lib:$root/lib64/gles_swiftshader" ldd "$target" \
      >"$runtime/ldd.log" 2>&1; then
      cat "$runtime/ldd.log"
      return 1
    fi
    if grep -F 'not found' "$runtime/ldd.log"; then missing=1; fi
  done
  return "$missing"
}

if ! check_emulator_dependencies; then
  # Only the disposable hosted VM gets the standard Ubuntu libraries used by this emulator.
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
  test "${GITHUB_ACTIONS:-}" = true
  timeout 180 sudo -n apt-get install --no-install-recommends -y \
    libpulse0 libgl1 libegl1 libgbm1 libx11-6 libx11-xcb1 libxcb-cursor0 libxcb-icccm4 \
    libxcb-image0 libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 libxcb-shape0 libxcb-xfixes0 \
    libxcb-xkb1 libxkbcommon-x11-0
  check_emulator_dependencies
fi

if [[ -s "$sdk_root/system-images/android-34/google_apis/x86_64/system.img" ]]; then
  data=$google_image
else
  data=$aosp_image
  # Official Android system-image metadata gives 720,747,116 bytes for AOSP API 34 r04,
  # compared with 1,563,721,130 bytes for Google APIs API 34 r14.
  if [[ ! -s "$sdk_root/system-images/android-34/default/x86_64/system.img" ]]; then
    install_sdk_package "$data"
  fi
fi
emulator -version | sed -n '1p'
printf 'Selected system image: %s\n' "$data"
df -h "$runtime" "$sdk_root"
printf 'no\n' | "$avd_manager" create avd --force --name foodhub_fixture --package "$data" \
  --path "$ANDROID_AVD_HOME/foodhub_fixture.avd"
test -f "$ANDROID_AVD_HOME/foodhub_fixture.avd/config.ini"
if [[ ! -f "$ANDROID_AVD_HOME/foodhub_fixture.ini" ]]; then
  # Driver versions have used different defaults for the name index; both paths are throwaway runner state.
  printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-34\n' "$ANDROID_AVD_HOME/foodhub_fixture.avd" \
    > "$ANDROID_AVD_HOME/foodhub_fixture.ini"
fi
emulator -list-avds | grep -Fx foodhub_fixture

if [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
  # Limit the exception to this one runner UID and hardware device on a disposable GitHub-hosted VM.
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
  test "${GITHUB_ACTIONS:-}" = true
  test -c /dev/kvm
  if ! command -v setfacl >/dev/null; then sudo -n apt-get install -y acl; fi
  getfacl --absolute-names /dev/kvm >"$runtime/kvm-original.acl"
  sudo -n setfacl -m "u:$(id -u):rw" /dev/kvm
  kvm_acl_changed=1
fi
timeout 15 emulator -accel-check
emulator @foodhub_fixture -accel on -no-window -noaudio -no-snapshot -no-boot-anim \
  -gpu swiftshader_indirect -memory 2048 -cores 2 >"$runtime/emulator.log" 2>&1 &
emulator_pid=$!

wait_for_boot() {
  local previous=${1:-}
  timeout 360 bash -c '
    while true; do
      kill -0 "$2" || exit 1
      booted=$(timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")
      boot_id=$(timeout 5 adb shell cat /proc/sys/kernel/random/boot_id 2>/dev/null | tr -d "\r")
      if [[ "$booted" == 1 && ( -z "$1" || ( -n "$boot_id" && "$boot_id" != "$1" ) ) ]]; then
        timeout 5 adb shell cmd package list packages android >/dev/null 2>&1 && exit
      fi
      sleep 5
    done
  ' wait "$previous" "$emulator_pid"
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
  timeout 12 adb shell dumpsys package "$pkg" | awk '/versionName=/ && !found { print; found=1 } END { if (!found) exit 1 }'
}

wait_for_ui() {
  local wanted=$1
  local alternate=${2:-}
  local tries=12
  until (( tries == 0 )); do
    if timeout 12 adb shell uiautomator dump /sdcard/foodhub-fixture.xml >/dev/null 2>&1 \
      && timeout 8 adb exec-out cat /sdcard/foodhub-fixture.xml >"$runtime/ui.xml" \
      && { grep -Fq "$wanted" "$runtime/ui.xml" \
        || { [[ -n $alternate ]] && grep -Fq "$alternate" "$runtime/ui.xml"; }; }; then
      printf 'Visible via UI Automator: %s\n' "$wanted"
      return
    fi
    tries=$((tries - 1))
    sleep 2
  done
  printf 'Visible UI marker not found: %s\n' "$wanted" >&2
  return 1
}

wait_for_webview() {
  local marker=$1
  local pid port attempts=8
  pid=$(timeout 8 adb shell pidof "$pkg" | tr -d '\r')
  port=$(timeout 8 adb forward tcp:0 "localabstract:webview_devtools_remote_$pid" | tr -d '\r')
  while (( attempts > 0 )); do
    if curl --silent --show-error --max-time 4 --noproxy '*' "http://127.0.0.1:$port/json/list" >"$runtime/webview.json" 2>/dev/null \
      && python3 - "$runtime/webview.json" "$marker" <<'PY'
import json
import sys
from pathlib import Path
views = json.loads(Path(sys.argv[1]).read_bytes())
raise SystemExit(not any(
    view.get("title") == sys.argv[2] and view.get("url", "").startswith("https://10.0.2.2:18443/")
    for view in views
))
PY
    then
      timeout 8 adb forward --remove "tcp:$port"
      printf 'Active WebView title from the debug-only local inspector: %s\n' "$marker"
      return
    fi
    attempts=$((attempts - 1))
    sleep 1
  done
  timeout 8 adb forward --remove "tcp:$port"
  wait_for_ui "$marker"
}

if [[ $profile == diagnostic ]]; then
  install fixed
  adb logcat -c
  launch diagnose-503 retry
  ledger wait diagnose-503 /kitchen 503
  sleep 16
  echo 'Diagnostic request timeline (no user data):'
  python3 - "$runtime/ledger.jsonl" <<'PY'
import json
import sys
from pathlib import Path
for line in Path(sys.argv[1]).read_text().splitlines():
    row = json.loads(line)
    if row['scenario'] == 'diagnose-503':
        print(row)
PY
  timeout 12 adb logcat -d -s 'FoodHubFixture:I' '*:S'
  timeout 12 adb shell uiautomator dump /sdcard/foodhub-fixture.xml >/dev/null
  timeout 8 adb exec-out cat /sdcard/foodhub-fixture.xml > "$runtime/ui.xml"
  python3 - "$runtime/ui.xml" <<'PY'
import sys
import xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1])
print('Known UI text markers:')
for node in root.iter('node'):
    text = node.get('text', '')
    if any(marker in text for marker in ('Synthetic', 'trying again in 10 seconds', 'Nouvel essai dans 10 secondes', 'HTTP 503')):
        print(text)
PY
  timeout 8 adb shell dumpsys activity activities | awk '/mResumedActivity|topResumedActivity/ && /httpfixture/'
  timeout 8 adb shell dumpsys activity services "$pkg" | awk '/OrderWatchService|isForeground=/'
  ledger readonly
  exit
fi

if [[ $profile == standalone || $profile == combined ]]; then
  install baseline
  # The new Android guest can report a transient transport error while its network initializes.
  launch guest-network-ready success
  ledger wait guest-network-ready /kitchen 200
  launch before-503 retry
  ledger wait before-503 /kitchen 503
  sleep 14
  ledger exact before-503 /kitchen 503
fi

install fixed
if [[ $profile == combined ]]; then
  launch enrolled enrolled
  ledger wait enrolled /kitchen 200
  wait_for_webview 'Synthetic enrolled tablet'
fi
launch after-503 retry
ledger wait after-503 /kitchen 503,200
ledger exact after-503 /kitchen 503,200 --minimum-delay 8
wait_for_webview 'Synthetic kitchen ready'
if [[ $profile == combined ]]; then
  ledger wait after-503 /api/foodhub/devices/heartbeat 200
  ledger wait after-503 /api/foodhub/kitchen/print-queue 401,401 --native --timeout 45 --minimum-delay 13
fi
sleep 12
ledger exact after-503 /kitchen 503,200

launch after-401 auth
ledger wait after-401 /kitchen 401
wait_for_webview 'Synthetic sign in'
sleep 13
ledger exact after-401 /kitchen 401

launch after-image-503 subresource
ledger wait after-image-503 /status.png 503
wait_for_webview 'Synthetic kitchen with image'
sleep 13
ledger exact after-image-503 /kitchen 200
ledger exact after-image-503 /status.png 503
if [[ $profile == combined ]]; then
  launch other-site foreign
  ledger wait other-site /fixture/other-site-loaded 204
  wait_for_webview 'Synthetic other site'
  ledger heartbeat
  exit
fi

adb install "$runtime/fixed/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"
instrument() {
  adb shell am force-stop "$pkg"
  set_scenario "$1" retry
  output=$(timeout 120 adb shell am instrument -w -e probe "$2" "$pkg.test/ca.takatak.foodhub.tablet.FixtureInstrumentation")
  printf '%s\n' "$output"
  grep -Fq "fixture-pass:$2" <<<"$output"
}
instrument after-double-tap double-tap
ledger exact after-double-tap /kitchen 503,200 --maximum-delay 8
instrument after-new-page new-page
ledger exact after-new-page /kitchen 503
ledger exact after-new-page /kitchen/new 200
instrument after-resume settings-resume
ledger exact after-resume /kitchen 503,200 --minimum-delay 12
instrument after-settings settings
ledger exact after-settings /kitchen 503
ledger exact after-settings /kitchen/new 200

# The Settings probe saves a different URL intentionally; reinstall to cold/test boot default URL.
install fixed
launch after-cold-disconnect offline
ledger wait after-cold-disconnect /kitchen 0
wait_for_ui 'Nouvel essai dans 10 secondes' 'Trying again in 10 seconds'
set_scenario after-cold-restored success
ledger wait after-cold-restored /kitchen 200
wait_for_webview 'Synthetic kitchen ready'

boot_before=$(timeout 8 adb shell cat /proc/sys/kernel/random/boot_id 2>/dev/null | tr -d '\r' || true)
set_scenario after-reboot success
timeout 8 adb reboot
if [[ -z $boot_before ]]; then timeout 35 adb wait-for-disconnect; fi
wait_for_boot "$boot_before"
# Wait for BOOT_COMPLETED to start the real print-queue listener, before starting UI ourselves.
ledger wait after-reboot /api/foodhub/kitchen/print-queue 401 --timeout 65
ledger exact after-reboot /kitchen ''
adb shell am start -W -n "$activity"
ledger wait after-reboot /kitchen 200
wait_for_webview 'Synthetic kitchen ready'
ledger readonly

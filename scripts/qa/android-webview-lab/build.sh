#!/usr/bin/env bash
set -euo pipefail

root=$1
runtime=$2
before=$3
after=$4
profile=${5:-standalone}
lab=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$runtime"
chmod 700 "$runtime"
openssl req -x509 -new -newkey rsa:2048 -nodes -days 1 -sha256 \
  -subj '/CN=Food Hub ephemeral Android fixture root' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout "$runtime/ca.key" -out "$runtime/ca.crt" 2>"$runtime/openssl.log"
openssl req -new -newkey rsa:2048 -nodes -sha256 -subj '/CN=10.0.2.2' \
  -keyout "$runtime/server.key" -out "$runtime/server.csr" 2>>"$runtime/openssl.log"
cat > "$runtime/server.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:10.0.2.2
EOF
openssl x509 -req -in "$runtime/server.csr" -CA "$runtime/ca.crt" -CAkey "$runtime/ca.key" \
  -CAcreateserial -days 1 -sha256 -extfile "$runtime/server.ext" -out "$runtime/server.crt"
openssl verify -purpose sslserver -verify_ip 10.0.2.2 -CAfile "$runtime/ca.crt" "$runtime/server.crt"

versions=(fixed)
if [[ $profile == standalone || $profile == combined ]]; then versions=(baseline fixed); fi
for version in "${versions[@]}"; do
  case "$version" in
    baseline) revision=$before ;;
    fixed) revision=$after ;;
  esac
  source_dir="$runtime/$version"
  mkdir -p "$source_dir"
  git -C "$root" archive "$revision:apps/kitchen-tablet" | tar -x -C "$source_dir"
  # No copied environment files or trust from the hosting repository.
  test ! -e "$source_dir/app/src/debug"
  test ! -e "$source_dir/app/src/androidTest"
  MAIN_PATH=app/src/main/java/ca/takatak/foodhub/tablet/MainActivity.kt
  app_tree=$(git -C "$root" rev-parse "$revision:apps/kitchen-tablet")
  printf 'app=%s source=%s tree=%s MainActivity=%s\n' "$version" "$revision" "$app_tree" \
    "$(sha256sum "$source_dir/$MAIN_PATH" | cut -d' ' -f1)"
  mkdir -p "$source_dir/app/src/debug/res/raw" "$source_dir/app/src/debug/res/xml"
  cp "$runtime/ca.crt" "$source_dir/app/src/debug/res/raw/foodhub_lab_ca.pem"
  cat > "$source_dir/app/src/debug/AndroidManifest.xml" <<'EOF'
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/foodhub_lab_network" />
</manifest>
EOF
  cat > "$source_dir/app/src/debug/res/xml/foodhub_lab_network.xml" <<'EOF'
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="@raw/foodhub_lab_ca" />
    </trust-anchors>
  </base-config>
</network-security-config>
EOF
  python3 - "$source_dir/app/build.gradle.kts" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
original = path.read_text()
build_types = '    buildTypes {\n'
debug = '''        getByName("debug") {
            applicationIdSuffix = ".httpfixture"
            buildConfigField("String", "DEFAULT_KITCHEN_URL", "\\"https://10.0.2.2:18443/kitchen\\"")
        }
'''
assert original.count(build_types) == 1
path.write_text(original.replace(build_types, build_types + debug))
PY
  if [[ $version == fixed && $profile == standalone ]]; then
    test_root="$source_dir/app/src/androidTest/java/ca/takatak/foodhub/tablet"
    mkdir -p "$test_root"
    cp "$lab/FixtureInstrumentation.kt" "$test_root/"
    sed -i '/^    defaultConfig {/ a\        testInstrumentationRunner = "ca.takatak.foodhub.tablet.FixtureInstrumentation"' "$source_dir/app/build.gradle.kts"
    assemble=(:app:assembleDebug :app:assembleDebugAndroidTest)
  else
    assemble=(:app:assembleDebug)
  fi
  source_hash="$(git -C "$root" show "$revision:apps/kitchen-tablet/$MAIN_PATH" | sha256sum | cut -d' ' -f1)"
  test "$(sha256sum "$source_dir/$MAIN_PATH" | cut -d' ' -f1)" = "$source_hash"
  if [[ $profile == diagnostic ]]; then
    python3 "$lab/diagnose.py" "$source_dir/$MAIN_PATH"
    printf 'DIAGNOSTIC COPY ONLY, lifecycle logs inserted: %s\n' "$(sha256sum "$source_dir/$MAIN_PATH" | cut -d' ' -f1)"
  fi
  # This version is installed temporarily on the emulator. No release APK/signing or upload is used.
  version_label="lab-${profile}-${version}-${revision:0:7}"
  (cd "$source_dir" && FOODHUB_TABLET_VERSION="$version_label" bash ./gradlew --no-daemon --stacktrace "${assemble[@]}")
  if [[ $profile != diagnostic ]]; then
    test "$(sha256sum "$source_dir/$MAIN_PATH" | cut -d' ' -f1)" = "$source_hash"
  fi
  apk="$source_dir/app/build/outputs/apk/debug/app-debug.apk"
  sha256sum "$apk"
  printf 'debug version label: %s\n' "$version_label"
done

#!/usr/bin/env bash
set -eu -o pipefail
test "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 33
fixture_dir=$(mktemp -d)
trap 'rm -rf "$fixture_dir"' EXIT
mkdir -p "$fixture_dir/classes" "$fixture_dir/dex"
platform="$ANDROID_HOME/platforms/android-33/android.jar"
if ! test -f "$platform"; then
  "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" 'platforms;android-33'
fi
sdk_build=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
cat > "$fixture_dir/Notice.java" <<'JAVA'
package demo.relay;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class Notice extends BroadcastReceiver {
  @Override public void onReceive(Context context, Intent intent) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    manager.createNotificationChannel(new NotificationChannel("fixture", "Fixture", NotificationManager.IMPORTANCE_LOW));
    int id = intent.getIntExtra("id", 1);
    if ("clear".equals(intent.getAction())) {
      manager.cancel(id);
    } else if ("post".equals(intent.getAction())) {
      manager.notify(id, new Notification.Builder(context, "fixture")
          .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Synthetic test")
          .setContentText("Synthetic fixture on a hosted emulator").build());
    }
  }
}
JAVA
javac --release 8 -cp "$platform" -d "$fixture_dir/classes" "$fixture_dir/Notice.java"
"$sdk_build/d8" --min-api 26 --lib "$platform" --output "$fixture_dir/dex" "$fixture_dir/classes/demo/relay/Notice.class"
keytool -genkeypair -keyalg RSA -keysize 2048 -validity 2 -alias ci -storepass fixture -keypass fixture \
  -keystore "$fixture_dir/key.jks" -dname 'CN=Ephemeral Relay Fixture' >/dev/null
for pkg in demo.relay.merchant demo.relay.neighbour; do
  cat > "$fixture_dir/AndroidManifest.xml" <<XML
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="$pkg">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="33"/>
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
  <application android:label="Relay counter test"><receiver android:name="demo.relay.Notice" android:exported="true"/></application>
</manifest>
XML
  "$sdk_build/aapt2" link -o "$fixture_dir/$pkg.apk" -I "$platform" --manifest "$fixture_dir/AndroidManifest.xml"
  (cd "$fixture_dir/dex" && zip -q "$fixture_dir/$pkg.apk" classes.dex)
  "$sdk_build/apksigner" sign --ks "$fixture_dir/key.jks" --ks-pass pass:fixture "$fixture_dir/$pkg.apk"
  adb install -g "$fixture_dir/$pkg.apk"
done
node scripts/relay-emulator/count.mjs

#!/usr/bin/env bash
# Runs the app's tests on an emulated phone against the stand-in node. Needs a
# running emulator or phone (10.0.2.2 is this computer, seen from an emulator),
# and both APKs built. Screenshots go to mobile/test/out.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf out && mkdir out
openssl req -x509 -newkey rsa:2048 -nodes -keyout out/key.pem -out out/cert.pem -days 30 -subj "/CN=stand-in" 2>/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -keyout out/key2.pem -out out/cert2.pem -days 30 -subj "/CN=stand-in" 2>/dev/null
print=$(openssl x509 -in out/cert.pem -noout -fingerprint -sha256 | cut -d= -f2)
print2=$(openssl x509 -in out/cert2.pem -noout -fingerprint -sha256 | cut -d= -f2)
node fakenode.mjs 8006 out/cert.pem out/key.pem '' out/cert2.pem out/key2.pem > out/node.log 2>&1 &
trap 'kill %1; rm -f out/key.pem out/key2.pem' EXIT
apk=../android/app/build/outputs/apk
adb install -r "$apk/debug/app-debug.apk"
adb install -r "$apk/androidTest/debug/app-debug-androidTest.apk"
# a phone that has just started is busy for a while, and "… isn't responding" about another app would cover this one
adb shell settings put global hide_error_dialogs 1
timeout 180 adb shell am wait-for-broadcast-idle > /dev/null || true
adb logcat -c
adb shell am instrument -w -e node 10.0.2.2:8006 -e print "$print" -e print2 "$print2" com.centrovek.easyvisor.test.test/androidx.test.runner.AndroidJUnitRunner | tee out/result.txt
adb pull /sdcard/Android/data/com.centrovek.easyvisor.test/files/. out/ || true
adb logcat -d > out/logcat.txt
grep -q '^OK (' out/result.txt || { grep -E 'ANR in|Displayed|AndroidRuntime|chromium|TestRunner|cr_' out/logcat.txt | tail -80; tail -20 out/node.log; exit 1; }

# the release build, which the tests above can't drive: does it install, start and show its first page?
if [ -f "$apk/release/app-release.apk" ]; then
  adb install "$apk/release/app-release.apk"
  adb shell am start -W -n com.centrovek.easyvisor/.ServersActivity
  for i in $(seq 10); do
    sleep 3
    adb shell uiautomator dump /sdcard/release.xml > /dev/null 2>&1 || true
    shown=$(adb shell cat /sdcard/release.xml 2> /dev/null || true)
    if [[ $shown == *'package="com.centrovek.easyvisor"'* && $shown == *'Add a server'* ]]; then
      adb exec-out screencap -p > out/release.png
      echo "The release starts."
      exit 0
    fi
  done
  adb logcat -d | grep -E 'AndroidRuntime|ActivityManager' | tail -40
  echo "The release did not show its first page."; exit 1
fi

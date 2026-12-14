#!/usr/bin/env bash
# One command on a computer with Node 20, JDK 17 and the Android SDK (ANDROID_HOME set):
#   ./build-apk.sh        ->  gun-down.apk in this folder
set -euo pipefail
cd "$(dirname "$0")"
npm install --no-audit --no-fund
npm run build:single
npm run android:prepare
(cd android && chmod +x gradlew && ./gradlew assembleDebug --no-daemon)
cp android/app/build/outputs/apk/debug/app-debug.apk gun-down.apk
echo "Built gun-down.apk"

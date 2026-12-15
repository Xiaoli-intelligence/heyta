#!/bin/bash
# 先签内部服务，再签框架。主程序由 package-app.sh 在此之后统一签名。
set -euo pipefail
SOURCE="$1/Sparkle.framework"
APP="$2"
IDENTITY="$3"
PLIST="$APP/Contents/Info.plist"
FRAMEWORK="$APP/Contents/Frameworks/Sparkle.framework"
[[ -d "$SOURCE" && -f "$PLIST" && ! -e "$FRAMEWORK" ]] || exit 1
mkdir -p "$APP/Contents/Frameworks"
ditto "$SOURCE" "$FRAMEWORK"
B="$FRAMEWORK/Versions/B"
TIMESTAMP=--timestamp
if [[ "$IDENTITY" == "-" ]]; then TIMESTAMP=--timestamp=none; fi
for part in "$B/XPCServices/Downloader.xpc" "$B/XPCServices/Installer.xpc" "$B/Autoupdate" "$B/Updater.app" "$FRAMEWORK"; do
  codesign --force --options runtime "$TIMESTAMP" --sign "$IDENTITY" "$part"
done
codesign --verify --deep --strict "$FRAMEWORK"
plutil -insert SUFeedURL -string 'https://dl.waytofuture.cn/app-releases/heyta/latest/appcast.xml' "$PLIST"
plutil -insert SUPublicEDKey -string "$(node "$(dirname "$0")/../../../scripts/appcast/sparkle-appcast.mjs" public-key)" "$PLIST"
plutil -insert SUEnableAutomaticChecks -bool YES "$PLIST"
plutil -insert SUAllowsAutomaticUpdates -bool NO "$PLIST"
plutil -insert SUScheduledCheckInterval -integer 21600 "$PLIST"

#!/bin/bash
# Builds WorkPulse.app into desktop/build/ (or $OUT).
# Version/build come from desktop/VERSION and desktop/BUILD_NUMBER unless WP_VERSION / WP_BUILD are
# set; the OTA update public key from desktop/update_public_key.txt unless WP_PUBLIC_KEY is set.
set -euo pipefail
cd "$(dirname "$0")/.."
CONFIG="${CONFIG:-release}"
VERSION="${WP_VERSION:-$(cat VERSION)}"
BUILD="${WP_BUILD:-$(cat BUILD_NUMBER)}"
PUBKEY="${WP_PUBLIC_KEY:-$(cat update_public_key.txt 2>/dev/null || true)}"
FEED="${WP_FEED_URL:-https://workpulse.amanahworks.com/downloads/latest.json}"
OUT="${OUT:-build}"
swift build -c "$CONFIG" --product WorkPulse
swift build -c "$CONFIG" --product WorkPulseSim
swift build -c "$CONFIG" --product WorkPulseRelease
BIN="$(swift build -c "$CONFIG" --show-bin-path)"
APP="$OUT/WorkPulse.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN/WorkPulse" "$APP/Contents/MacOS/WorkPulse"
cp Resources/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>WorkPulse</string>
  <key>CFBundleDisplayName</key><string>WorkPulse</string>
  <key>CFBundleIdentifier</key><string>com.workpulse.desktop</string>
  <key>CFBundleExecutable</key><string>WorkPulse</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$BUILD</string>
  <key>WPUpdatePublicKey</key><string>$PUBKEY</string>
  <key>WPUpdateFeedURL</key><string>$FEED</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppleEventsUsageDescription</key><string>WorkPulse reads the address of the active browser tab to record which website (domain only) you work in.</string>
  <key>NSScreenCaptureUsageDescription</key><string>WorkPulse takes periodic (optionally blurred) screenshots while the timer is running.</string>
</dict>
</plist>
PLIST
# macOS remembers privacy grants (Screen Recording, Automation) by the app's designated requirement.
# An ad-hoc signature's default requirement is its cdhash, which changes with every build, so each
# update silently lost the Screen Recording grant and macOS asked again. Pin the requirement to the
# bundle identifier so grants survive updates. Set WP_CODESIGN_IDENTITY to sign with a real
# certificate (e.g. "Developer ID Application: …") instead of ad-hoc.
IDENTITY="${WP_CODESIGN_IDENTITY:--}"
if [ "$IDENTITY" = "-" ]; then
  codesign --force --sign - -r='designated => identifier "com.workpulse.desktop"' "$APP" || echo "warning: ad-hoc codesign failed"
else
  codesign --force --options runtime --sign "$IDENTITY" "$APP" || echo "warning: codesign with $IDENTITY failed"
fi
echo "Built $APP ($VERSION build $BUILD)"

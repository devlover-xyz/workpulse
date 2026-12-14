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
# Meetings link LiveKit's WebRTC + FFI as dynamic frameworks: embed them and point the binary at them,
# or the app would not launch outside the build folder.
mkdir -p "$APP/Contents/Frameworks"
for FW in LiveKitWebRTC RustLiveKitFFI; do
  ditto "$BIN/$FW.framework" "$APP/Contents/Frameworks/$FW.framework"
done
install_name_tool -add_rpath "@executable_path/../Frameworks" "$APP/Contents/MacOS/WorkPulse"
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
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>com.workpulse.desktop.start</string>
      <key>CFBundleURLSchemes</key><array><string>workpulse</string></array>
    </dict>
  </array>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppleEventsUsageDescription</key><string>WorkPulse reads the address of the active browser tab to record which website (domain only) you work in.</string>
  <key>NSScreenCaptureUsageDescription</key><string>WorkPulse takes periodic (optionally blurred) screenshots while the timer is running, and shares your screen in meetings when you choose to.</string>
  <key>NSCameraUsageDescription</key><string>WorkPulse uses your camera when you turn it on in a meeting.</string>
  <key>NSMicrophoneUsageDescription</key><string>WorkPulse uses your microphone when you join a meeting.</string>
</dict>
</plist>
PLIST
# macOS pins privacy grants (Screen Recording, Automation) of an ad-hoc signed app to its cdhash,
# which changes with every build, so every update lost Screen Recording and macOS asked again.
# Sign with a stable certificate instead: "WorkPulse Code Signing" (create it once with
# scripts/make-codesign-cert.sh) or WP_CODESIGN_IDENTITY, e.g. a Developer ID certificate.
IDENTITY="${WP_CODESIGN_IDENTITY:-}"
if [ -z "$IDENTITY" ] && security find-certificate -c "WorkPulse Code Signing" >/dev/null 2>&1; then
  IDENTITY="WorkPulse Code Signing"
fi
if [ -n "$IDENTITY" ]; then
  # Nested frameworks first: signing the app does not sign what is inside it.
  codesign --force --sign "$IDENTITY" "$APP"/Contents/Frameworks/*.framework
  codesign --force --sign "$IDENTITY" "$APP"
  echo "Signed with \"$IDENTITY\""
elif [ "${WP_ALLOW_ADHOC:-}" = "1" ] || [ "$CONFIG" = "debug" ]; then
  codesign --force --sign - "$APP"/Contents/Frameworks/*.framework >/dev/null 2>&1 || true
  codesign --force --sign - "$APP" >/dev/null 2>&1 || echo "warning: ad-hoc codesign failed"
  echo "warning: ad-hoc signed: Screen Recording permission will not survive updates"
else
  echo "error: no signing identity. Run scripts/make-codesign-cert.sh once (or set WP_ALLOW_ADHOC=1)." >&2
  exit 1
fi
echo "Built $APP ($VERSION build $BUILD)"

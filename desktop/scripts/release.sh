#!/bin/bash
# Publishes a new desktop version for OTA updates.
#   desktop/scripts/release.sh 1.2.0 "What's new in this version"
# Then run `bun run deploy` to upload it to workpulse.amanahworks.com. It is also uploaded to
# GitHub Releases when the GitHub CLI is signed in (WP_GITHUB_RELEASE=0 skips that).
set -euo pipefail
cd "$(dirname "$0")/.."
NEW_VERSION="${1:?usage: release.sh <version> [notes]}"
NOTES="${2:-}"
KEY="${WP_SIGNING_KEY:-$HOME/.config/workpulse/update_signing_key}"
BASE_URL="${WP_DOWNLOAD_BASE:-https://workpulse.amanahworks.com/downloads}"
DEST="../web/public/downloads"

[ -f "$KEY" ] || { echo "Signing key $KEY not found (create it once with: desktop/scripts/keygen.sh)"; exit 1; }
BUILD=$(( $(cat BUILD_NUMBER) + 1 ))
echo "$NEW_VERSION" > VERSION
echo "$BUILD" > BUILD_NUMBER
./scripts/build-app.sh

ZIP="WorkPulse-$NEW_VERSION.zip"
mkdir -p "$DEST"
rm -f "$DEST/$ZIP"
ditto -c -k --keepParent build/WorkPulse.app "$DEST/$ZIP"
cp "$DEST/$ZIP" "$DEST/WorkPulse.zip"   # stable link for first-time downloads
"$(swift build -c release --show-bin-path)/WorkPulseRelease" sign --key "$KEY" --archive "$DEST/$ZIP" \
  --version "$NEW_VERSION" --build "$BUILD" --url "$BASE_URL/$ZIP" --notes "$NOTES" > "$DEST/latest.json"
echo "Release $NEW_VERSION (build $BUILD) prepared in web/public/downloads. Publish it with: bun run deploy"
if [ "${WP_GITHUB_RELEASE:-1}" != "0" ]; then
  ./scripts/github-release.sh "$NEW_VERSION" "$NOTES" || echo "GitHub release skipped. Later: desktop/scripts/github-release.sh $NEW_VERSION"
fi

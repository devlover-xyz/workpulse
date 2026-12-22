#!/bin/bash
# Uploads a built desktop release to GitHub Releases, so the download link
#   https://github.com/<repo>/releases/latest/download/WorkPulse.zip
# always serves the newest version.
#   desktop/scripts/github-release.sh 1.5.8 "What's new in this version"
# Needs the GitHub CLI, signed in: gh auth login
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="${1:?usage: github-release.sh <version> [notes]}"
NOTES="${2:-}"
REPO="${WP_GITHUB_REPO:-devlover-xyz/workpulse}"
DEST="../web/public/downloads"
ZIP="$DEST/WorkPulse-$VERSION.zip"

[ -f "$ZIP" ] || { echo "$ZIP not found (build it first with desktop/scripts/release.sh $VERSION)"; exit 1; }
command -v gh >/dev/null || { echo "GitHub CLI not installed: brew install gh"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Not signed in to GitHub: gh auth login"; exit 1; }

# Every release carries WorkPulse.zip too: releases/latest/download/WorkPulse.zip is the stable link.
STABLE="$(mktemp -d)/WorkPulse.zip"
cp "$ZIP" "$STABLE"
BODY="${NOTES:-WorkPulse $VERSION}

**Install:** download WorkPulse.zip, move WorkPulse.app to Applications and open it. macOS 14+ on Apple silicon.
The first time, allow it in System Settings → Privacy & Security → Open Anyway (the app is not notarized).
Guide: https://devlover-xyz.github.io/workpulse/docs/desktop-app/"

if gh release view "v$VERSION" --repo "$REPO" >/dev/null 2>&1; then
  gh release upload "v$VERSION" "$ZIP" "$STABLE" --repo "$REPO" --clobber
else
  gh release create "v$VERSION" "$ZIP" "$STABLE" --repo "$REPO" --title "WorkPulse $VERSION" --notes "$BODY" --latest
fi
echo "Published: https://github.com/$REPO/releases/tag/v$VERSION"

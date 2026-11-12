#!/bin/bash
# One-time: creates the OTA update signing key. KEEP THE PRIVATE KEY SECRET AND BACKED UP —
# without it you cannot ship updates to installed apps.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY="${WP_SIGNING_KEY:-$HOME/.config/workpulse/update_signing_key}"
swift build -c release --product WorkPulseRelease >/dev/null
"$(swift build -c release --show-bin-path)/WorkPulseRelease" keygen "$KEY" > update_public_key.txt
echo "Private key: $KEY (back it up!)"
echo "Public key:  $(cat update_public_key.txt) -> desktop/update_public_key.txt"

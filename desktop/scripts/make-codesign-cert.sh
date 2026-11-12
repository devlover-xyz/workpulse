#!/bin/bash
# Creates the stable self-signed code-signing identity "WorkPulse Code Signing" (run once per build Mac).
#
# Why: macOS pins privacy grants (Screen Recording, Automation) of an ad-hoc signed app to its
# cdhash, which changes with every build, so each update lost Screen Recording and macOS asked
# again. A grant for an app signed with a certificate is pinned to the certificate instead, so it
# survives updates. build-app.sh uses this identity automatically when it is in the keychain.
#
# Keep the exported .p12 (in ~/.config/workpulse) safe: releases signed with a different
# certificate make every user grant Screen Recording again.
set -euo pipefail
NAME="WorkPulse Code Signing"
DIR="$HOME/.config/workpulse"
P12="$DIR/codesign.p12"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if security find-certificate -c "$NAME" "$KEYCHAIN" >/dev/null 2>&1; then
  echo "\"$NAME\" is already in the login keychain."
  exit 0
fi

mkdir -p "$DIR"
chmod 700 "$DIR"
if [ ! -f "$P12" ]; then
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  cat > "$TMP/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF
  openssl req -x509 -newkey rsa:2048 -nodes -days 7300 -config "$TMP/cert.cnf" \
    -keyout "$TMP/key.pem" -out "$TMP/cert.pem" 2>/dev/null
  # -legacy keeps the PKCS#12 readable by `security import` with OpenSSL 3.
  openssl pkcs12 -export -legacy -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -name "$NAME" \
    -out "$P12" -passout pass:workpulse 2>/dev/null \
  || openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -name "$NAME" -out "$P12" -passout pass:workpulse
  chmod 600 "$P12"
  echo "Created $P12 (back it up)."
fi
security import "$P12" -k "$KEYCHAIN" -P workpulse -T /usr/bin/codesign
echo "Imported \"$NAME\" into the login keychain."

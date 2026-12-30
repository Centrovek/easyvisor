#!/usr/bin/env bash
# Makes the key that signs Easyvisor's Android releases, once, and gives GitHub what it needs to sign with it.
# Needs openssl, and for GitHub the gh command, signed in. Run it on your own computer:
#
#   mobile/release-key.sh [repository, such as Centrovek/easyvisor]
#
# The key is kept in ~/easyvisor-key, or in $EASYVISOR_KEY_DIR. When it is there already it is used, never replaced.
set -euo pipefail
umask 077
dir=${EASYVISOR_KEY_DIR:-$HOME/easyvisor-key}
key=$dir/easyvisor-release.p12
stop() { echo "$1" >&2; exit 1; }

P=${EASYVISOR_KEYSTORE_PASSWORD:-}
if [ -z "$P" ]; then
  if [ -e "$key" ]; then read -rsp "Password of the key in $dir: " P; echo
  else
    read -rsp 'New password, at least 12 letters and digits: ' P; echo
    read -rsp 'The same again: ' again; echo
    [ "$P" = "$again" ] || stop "These are not the same. Nothing was made."
  fi
fi
export P

if [ -e "$key" ]; then
  openssl pkcs12 -in "$key" -passin env:P -noout 2>/dev/null || stop "That is not the password of $key."
else
  [[ $P =~ ^[A-Za-z0-9]{12,}$ ]] || stop "The password needs at least 12 letters and digits, and nothing else. Nothing was made."
  mkdir -p "$dir"
  tmp=$(mktemp -d "$dir/.new.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  openssl req -x509 -newkey rsa:4096 -sha256 -days 10000 -subj /CN=Easyvisor -keyout "$tmp/key.pem" -out "$tmp/cert.pem" -passout env:P 2>/dev/null
  openssl pkcs12 -export -name easyvisor -inkey "$tmp/key.pem" -in "$tmp/cert.pem" -out "$tmp/new.p12" -passin env:P -passout env:P
  mv "$tmp/new.p12" "$key"
  echo "The key is in $key."
fi

if [ -n "${1:-}" ]; then
  base64 < "$key" | tr -d '\n' | gh secret set ANDROID_KEYSTORE --repo "$1"
  printf %s "$P" | gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$1"
  echo "GitHub can sign releases of $1 now."
fi
echo "Keep a copy of the file and its password in a safe place: without them no update installs over an earlier release."

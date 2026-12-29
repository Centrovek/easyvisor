#!/bin/sh
# Builds the browser extension as a zip file, with the version in deploy/package/VERSION. Needs Node and zip.
# It ends up in deploy/package/out/. README.md says how to install it.
set -eu
top=$(cd "$(dirname "$0")/.." && pwd)
cd "$top"
for t in node npm zip; do command -v "$t" >/dev/null || { echo "Can't build the extension here. Missing: $t" >&2; exit 1; }; done
version=$(tr '~' '-' < deploy/package/VERSION)
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
dir=$root/easyvisor-extension
npm --prefix client ci --no-audit --no-fund --loglevel=error
npm --prefix client run build:ext
cp -r client/dist/ext "$dir"
cp -r LICENSE LICENSES DISCLAIMER.md "$dir/"
# Browsers want numbers only as the version, and show version_name instead of it.
node -e '
const fs = require("fs"), [file, version] = process.argv.slice(1), m = JSON.parse(fs.readFileSync(file, "utf8"));
fs.writeFileSync(file, JSON.stringify({ ...m, version: version.split("-")[0], version_name: version }, null, 2) + "\n");' "$dir/manifest.json" "$version"
out=$top/deploy/package/out/easyvisor-extension_$version.zip
mkdir -p "$(dirname "$out")"
rm -f "$out"
(cd "$root" && zip -qrX "$out" easyvisor-extension)
echo "$out"

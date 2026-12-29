#!/bin/sh
# Puts the package back from a copy of /opt/easyvisor, for a node that was set up again:
#   sh /opt/easyvisor/package/reinstall.sh
# Does nothing where the package is installed.
set -eu
umask 022
opt=$(cd "$(dirname "$0")/.." && pwd)
kept=$opt/package

if dpkg-query -W -f '${db:Status-Status}' easyvisor 2>/dev/null | grep -qx installed; then
    echo "Easyvisor is already installed."
    exit 0
fi
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/pkg/opt/easyvisor"
cp -r "$kept/files/." "$root/pkg/"
cp -r "$kept/DEBIAN" "$root/pkg/DEBIAN"
# Only the package's own files: the folder can hold others.
(cd "$opt/../.." && sed -n 's/^[0-9a-f]*  \(opt\/easyvisor\/.*\)$/\1/p' "$kept/DEBIAN/md5sums" | tr '\n' '\0' | xargs -0 cp --parents -t "$root/pkg")
cp "$kept/DEBIAN/md5sums" "$root/pkg/opt/easyvisor/package/DEBIAN/"
(cd "$root/pkg" && md5sum --quiet -c DEBIAN/md5sums) || { echo "The copy of Easyvisor is damaged. Install it from its package." >&2; exit 1; }
find "$root/pkg" -type d -exec chmod 755 {} +
dpkg-deb --root-owner-group --build "$root/pkg" "$root/easyvisor.deb" >/dev/null
dpkg --force-confold -i "$root/easyvisor.deb"

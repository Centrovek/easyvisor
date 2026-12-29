#!/bin/sh
# Builds Easyvisor's web server as a package for Proxmox VE nodes.
#
#   deploy/package/build.sh             a test version, older than the release it leads up to
#   deploy/package/build.sh --release   the version in the VERSION file, from committed files only
#
# Needs Go, Node and dpkg-deb, so a computer with Debian or Ubuntu. The package ends up in deploy/package/out/. Install or update with
#   apt install ./easyvisor_<version>_amd64.deb
set -eu
umask 022
here=$(cd "$(dirname "$0")" && pwd)
top=$(cd "$here/../.." && pwd)
cd "$top"
missing=
for t in git go npm dpkg-deb md5sum; do command -v "$t" >/dev/null || missing="$missing $t"; done
[ -z "$missing" ] || { echo "Can't build the package here. Missing:$missing (dpkg-deb comes with Debian and Ubuntu)" >&2; exit 1; }

version=$(cat "$here/VERSION")
changed=$(git status --porcelain --untracked-files=normal -- agent client server deploy LICENSE LICENSES)
if [ "${1:-}" = --release ]; then
    [ -z "$changed" ] || { echo "Commit these first:" >&2; echo "$changed" >&2; exit 1; }
else
    version="$version~git$(TZ=UTC git log -1 --format=%cd --date=format-local:%Y%m%d%H%M%S).$(git rev-parse --short=7 HEAD)${changed:+.changed}"
fi
SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
export SOURCE_DATE_EPOCH

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
chmod 755 "$root"
opt=$root/opt/easyvisor
mkdir -p "$opt/web" "$root/DEBIAN" "$root/etc/default" "$root/usr/lib/systemd/system" "$root/usr/share/doc/easyvisor" "$here/out"

npm --prefix client ci --no-audit --no-fund --loglevel=error
npm --prefix client run build:web
cp -r client/dist/web/. "$opt/web/"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go -C server/web build -trimpath -ldflags "-s -w -X main.version=$version" -o "$opt/easyvisor-web" .
sed "s/^our \$VERSION = .*/our \$VERSION = '$version';/" server/runner/easyvisor-runner > "$opt/easyvisor-runner"
cp agent/easyvisor-agent "$opt/easyvisor-agent"
cp "$here/easyvisor-runner.service" "$here/easyvisor-web.service" "$root/usr/lib/systemd/system/"
cp "$here/default" "$root/etc/default/easyvisor"
cp LICENSE "$root/usr/share/doc/easyvisor/copyright"
cp -r LICENSES "$root/usr/share/doc/easyvisor/"
for f in postinst prerm postrm triggers conffiles; do cp "$here/$f" "$root/DEBIAN/$f"; done

find "$root" -type d -exec chmod 755 {} +
find "$root" -type f -exec chmod 644 {} +
chmod 755 "$opt/easyvisor-web" "$opt/easyvisor-runner" "$opt/easyvisor-agent" "$root/DEBIAN/postinst" "$root/DEBIAN/prerm" "$root/DEBIAN/postrm"

cat > "$root/DEBIAN/control" <<END
Package: easyvisor
Version: $version
Architecture: amd64
Maintainer: Easyvisor <noreply@github.com>
Installed-Size: $(du -sk --exclude=DEBIAN "$root" | cut -f1)
Depends: pve-manager (>= 9), perl, init-system-helpers
Section: admin
Priority: optional
Homepage: https://github.com/Centrovek/easyvisor
Description: Easyvisor web interface for Proxmox VE
 A web server that runs on a Proxmox VE node, with its own pages, next to
 Proxmox's own web interface. Install it on every node that should have it.
END
# For reinstall.sh: what the package has outside /opt/easyvisor, and what it does when installed.
keep=$opt/package
mkdir -p "$keep/files"
cp "$here/reinstall.sh" "$keep/"
cp -r "$root/etc" "$root/usr" "$keep/files/"
cp -r "$root/DEBIAN" "$keep/DEBIAN"
find "$keep" -type d -exec chmod 755 {} +
(cd "$root" && find opt usr -type f -print0 | sort -z | xargs -0 md5sum > DEBIAN/md5sums)
cp "$root/DEBIAN/md5sums" "$keep/DEBIAN/"
out=$here/out/easyvisor_${version}_amd64.deb
dpkg-deb --root-owner-group -Zxz --build "$root" "$out" >/dev/null
echo "$out"

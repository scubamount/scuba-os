#!/usr/bin/env bash
# Packs the files of a release into release/. Usage: package-release.sh <Darwin-arm64 binary> <Linux-x86_64 binary>
# The binaries must be the tested ones from CI. They carry the guest and the page, so each is one file that works alone.
set -euo pipefail; export COPYFILE_DISABLE=1 LC_ALL=C
cd "$(dirname "$0")/../.."; V=$(node -p 'require("./package.json").version'); O=release; mkdir -p $O; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
[ -f "$O/scuba-os-$V-source.tar" ] || { echo "run tools/scripts/source-bundle.ts first" >&2; exit 1; }
for f in guest/images.lock guest/packages.lock tools/scripts/build-rootfs.sh tools/scripts/build-tinyx.sh; do tar -xOf "$O/scuba-os-$V-source.tar" "scuba-os-$V-source/$f" | cmp - "$f" || { echo "the source bundle is for another image: run source-bundle.ts again" >&2; exit 1; }; done
tools/scripts/guest-lock.sh
pack() { # <name> <folder>: the same bytes for the same content
  find "$2" -exec touch -h -t 202601010000 {} +; (cd "$2" && find . -mindepth 1 -type f | sort | sed 's|^\./||' > "$T/list" && tar --format ustar --uid 0 --gid 0 --uname root --gname root -cf - -T "$T/list" | gzip -n9 > "$OLDPWD/$O/$1"); }
for x in "Darwin-arm64:$1" "Linux-x86_64:$2"; do
  b=${x#*:}; d="$T/${x%%:*}"; mkdir "$d"; install -m755 "$b" "$d/scuba"; cp LICENSE THIRD_PARTY.md "$d/"; cp guest/NOTICES.txt "$d/GUEST-NOTICES.txt"
  LC_ALL=C grep -aq 'images/manifest.json' "$b" && [ "$(wc -c < "$b")" -gt 10000000 ] || { echo "$b does not carry the guest" >&2; exit 1; }
  ! LC_ALL=C grep -aq '/Users/' "$b" || [ "$(LC_ALL=C grep -ao '/Users/[a-z]*' "$b" | sort -u)" = /Users/runner ] || { echo "$b has a personal path in it" >&2; exit 1; }
  pack "scuba-${x%%:*}.tar.gz" "$d"
done
mkdir "$T/site"; cp -R dist-site/. "$T/site/"; cp LICENSE "$T/site/LICENSE.txt"; pack "scuba-os-$V-site.tar.gz" "$T/site"
(cd $O && shasum -a 256 scuba-Darwin-arm64.tar.gz scuba-Linux-x86_64.tar.gz "scuba-os-$V-site.tar.gz" "scuba-os-$V-source.tar" > SHA256SUMS && cat SHA256SUMS && du -h ./*)

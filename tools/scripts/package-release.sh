#!/usr/bin/env bash
# Packs the files of a release into release/. Usage: package-release.sh <Darwin-arm64 binary> <Linux-x86_64 binary>
# The binaries must be the tested ones from CI. They carry the guest and the page, so each is one file that works alone.
set -euo pipefail; export COPYFILE_DISABLE=1 LC_ALL=C
cd "$(dirname "$0")/../.."; V=$(node -p 'require("./package.json").version'); O=release; mkdir -p $O; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
[ -f "$O/scuba-os-$V-source.tar" ] || { echo "run tools/scripts/source-bundle.ts first" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "commit your changes first: a release is one commit" >&2; exit 1; }
mkdir "$T/a" "$T/b"; tar -xf "$O/scuba-os-$V-source.tar" -C "$T/a" --strip-components 1 "scuba-os-$V-source/guest" "scuba-os-$V-source/tools"; git archive HEAD guest tools | tar -xf - -C "$T/b"
diff -r "$T/a" "$T/b" || { echo "the source bundle is for another commit: run source-bundle.ts again" >&2; exit 1; }
[ -d dist-site/app ] && [ -f dist-site/images/manifest.json ] && [ -d dist-site/computer ] && cmp dist-site/licenses.txt guest/NOTICES.txt || { echo "dist-site is not complete: run npm run images, npm run build and npm run site" >&2; exit 1; }
file -b "$1" | grep -q 'Mach-O 64-bit.*arm64' && file -b "$2" | grep -q 'ELF 64-bit.*x86-64' || { echo "wrong programs: the first must be for macOS on arm64, the second for Linux on x86-64" >&2; exit 1; }
tools/scripts/guest-lock.sh
pack() { # <name> <folder>: the same bytes for the same content
  find "$2" -exec touch -h -t 202601010000 {} +; (cd "$2" && find . -mindepth 1 -type f | sort | sed 's|^\./||' > "$T/list" && tar --format ustar --uid 0 --gid 0 --uname root --gname root -cf - -T "$T/list" | gzip -n9 > "$OLDPWD/$O/$1"); }
for x in "Darwin-arm64:$1" "Linux-x86_64:$2"; do
  b=${x#*:}; d="$T/${x%%:*}"; mkdir "$d"; install -m755 "$b" "$d/scuba"; cp LICENSE NOTICE THIRD_PARTY.md "$d/"; cp guest/NOTICES.txt "$d/GUEST-NOTICES.txt"
  LC_ALL=C grep -aq 'images/manifest.json' "$b" && [ "$(wc -c < "$b")" -gt 10000000 ] || { echo "$b does not carry the guest" >&2; exit 1; }
  ! LC_ALL=C grep -aq '/Users/' "$b" || [ "$(LC_ALL=C grep -ao '/Users/[a-z]*' "$b" | sort -u)" = /Users/runner ] || { echo "$b has a personal path in it" >&2; exit 1; }
  pack "scuba-${x%%:*}.tar.gz" "$d"
done
mkdir "$T/site"; cp -R dist-site/. "$T/site/"; cp LICENSE "$T/site/LICENSE.txt"; cp NOTICE "$T/site/NOTICE.txt"; cp THIRD_PARTY.md "$T/site/THIRD_PARTY.txt"; pack "scuba-os-$V-site.tar.gz" "$T/site"
for f in $O/scuba-Darwin-arm64.tar.gz $O/scuba-Linux-x86_64.tar.gz $O/scuba-os-$V-site.tar.gz $O/scuba-os-$V-source.tar; do [ "$(tar -tvf "$f" | awk '{print $3, $4}' | sort -u)" = "root root" ] || { echo "$f has the name of a user in it" >&2; exit 1; }; done
(cd $O && shasum -a 256 scuba-Darwin-arm64.tar.gz scuba-Linux-x86_64.tar.gz "scuba-os-$V-site.tar.gz" "scuba-os-$V-source.tar" > SHA256SUMS && cat SHA256SUMS && du -h ./*)

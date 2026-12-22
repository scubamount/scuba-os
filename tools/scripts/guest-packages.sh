#!/usr/bin/env bash
# Runs inside the toolchain image, after build-rootfs.sh. Writes guest/packages.lock: the Alpine packages that have files in the guest image.
# It compares the content of files, so a package counts only when something from it ships.
set -euo pipefail; export LC_ALL=C
R=/b/rootfs; find $R -type f -size +0 -print0 | xargs -0 sha256sum | awk '{print $1}' | sort -u > /tmp/have
one() {
  d=$(mktemp -d); tar -C "$d" -xzf "/w/build/dl/apk/$1" 2>/dev/null || true; [ -f "$d/.PKGINFO" ] || { echo "missing or damaged: $1" >&2; exit 255; }
  n=$(find "$d" -type f -size +0 ! -name '.*' -print0 | xargs -0 -r sha256sum | awk '{print $1}' | sort -u | comm -12 - /tmp/have | wc -l)
  [ "$n" -eq 0 ] || awk -F' = ' '$1=="pkgname"{a=$2} $1=="pkgver"{v=$2} $1=="origin"{o=$2} $1=="commit"{c=$2} $1=="license"{l=$2} END{print a"\t"v"\t"o"\t"c"\t"l}' "$d/.PKGINFO"
  rm -rf "$d"
}
export -f one
{ echo "# package	version	recipe	commit in aports	license"; grep -v '^#' /w/guest/apk.lock | awk -F'\t' '$3 ~ /root/ {print $2}' | xargs -P 8 -I{} bash -c 'one {}' | sort; } > /w/guest/packages.lock
grep -vc '^#' /w/guest/packages.lock

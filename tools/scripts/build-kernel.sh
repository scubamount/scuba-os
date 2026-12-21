#!/usr/bin/env bash
# Runs inside the toolchain image. /w = repo, /b = build volume (case-sensitive).
set -euo pipefail
V=$(awk '$1=="linux"{print $2}' /w/guest/sources.lock); S=$(awk '$1=="linux"{print $3}' /w/guest/sources.lock)
SRC=/b/linux-$V; OUT=/b/kernel-out
PATCHES=$(cat /w/guest/patches/linux/*.patch | sha256sum)
if [ "$(cat "$SRC/.ok" 2>/dev/null)" != "$PATCHES" ]; then
  echo "$S  /w/build/dl/linux-$V.tar.xz" | sha256sum -c -
  rm -rf "$SRC"; tar -C /b -xf "/w/build/dl/linux-$V.tar.xz"
  for p in /w/guest/patches/linux/*.patch; do patch -d "$SRC" -p1 < "$p"; done
  echo "$PATCHES" > "$SRC/.ok"
fi
mkdir -p "$OUT" /w/guest/out
export KBUILD_BUILD_TIMESTAMP='2026-01-01 00:00:00 UTC' KBUILD_BUILD_USER=scuba KBUILD_BUILD_HOST=scuba KBUILD_BUILD_VERSION=1
M="make -C $SRC O=$OUT ARCH=riscv LLVM=1 -s"
$M KCONFIG_ALLCONFIG=/w/guest/kernel/scuba.config allnoconfig
# Fail when Kconfig silently dropped an option that the fragment asks for.
bad=0; while IFS= read -r l; do case "$l" in CONFIG_*=n) k=${l%%=*}; grep -q "^$k=" "$OUT/.config" && { echo "still set: $k"; bad=1; };; CONFIG_*) grep -qxF -- "$l" "$OUT/.config" || { echo "dropped: $l"; bad=1; };; esac; done < /w/guest/kernel/scuba.config
[ "${CONFIG_ONLY:-0}" = 1 ] && exit $bad; [ $bad = 0 ]
$M -j"$(nproc)" Image
cp "$OUT/arch/riscv/boot/Image" /w/guest/out/Image; cp "$OUT/.config" /w/guest/out/kernel.config; cp "$OUT/System.map" /b/System.map
ls -l /w/guest/out/Image; sha256sum /w/guest/out/Image

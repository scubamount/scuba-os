#!/usr/bin/env bash
# Runs inside the toolchain image. Fetches pinned Alpine riscv64 packages into build/dl/apk and unpacks two trees:
#   /b/sysroot  headers and libraries for cross builds     /b/rootpkgs  runtime packages for the desktop image
# guest/apk.lock pins every package by SHA-256. LOCK=write regenerates it.
set -euo pipefail
DEV="musl-dev gcc g++ libstdc++-dev linux-headers libx11-dev libxext-dev libxrender-dev libxft-dev libxpm-dev libxinerama-dev libxmu-dev libxdmcp-dev libfontenc-dev freetype-dev fontconfig-dev zlib-dev bzip2-dev libpng-dev xtrans xorgproto libxcursor-dev libxrandr-dev libxfixes-dev libxi-dev libxtst-dev"
RUN="musl busybox busybox-static st xfe xfe-xfw xclip font-liberation libstdc++ libgcc libxext libxft libxpm libxinerama libxmu libxrender libxcursor libxrandr libxfixes libxi libfontenc freetype fontconfig zlib libbz2 libpng"
export APK=/w/build/dl/apk; A="apk --root /b/apkdb --arch riscv64 --allow-untrusted --no-interactive"; mkdir -p /b/apkdb/etc/apk $APK
printf 'https://dl-cdn.alpinelinux.org/alpine/v3.25/main\nhttps://dl-cdn.alpinelinux.org/alpine/v3.25/community\n' > /b/apkdb/etc/apk/repositories
if [ "${LOCK:-}" = write ]; then
  $A --initdb add >/dev/null; $A update >/dev/null
  # Our own FOX replaces Alpine's, so its OpenGL dependencies never enter the image.
  plan() { $A add --simulate "$@" 2>/dev/null | sed -n 's/^( *[0-9]*\/[0-9]*) Installing \([^ ]*\) (\([^)]*\)).*/\1-\2/p' | grep -vE '^(fox|mesa|llvm|libclc|spirv|glu|libdrm|libpciaccess|libxshmfence|glycin|gdk-pixbuf|wayland-libs|elfutils|libelf|libsensors|lm-sensors|libxml2|hwdata)' || true; }
  plan $DEV | sort -u > /tmp/dev; plan $RUN | grep -vE '^(linux-headers|[a-z0-9]+-dev|gcc|g\+\+|binutils)-' | sort -u > /tmp/run
  cd $APK; for p in $(sort -u /tmp/dev /tmp/run); do [ -f "$p.apk" ] || echo "$p"; done | sed -E 's/-[0-9][^-]*-r[0-9]+$//' | xargs -r -n 12 -P 6 $A fetch >/dev/null
  { echo "# sha256	file	tree"; for p in $(sort -u /tmp/dev /tmp/run); do t=; grep -qxF "$p" /tmp/dev && t=sysroot; grep -qxF "$p" /tmp/run && t=${t:+$t,}root; printf '%s\t%s\t%s\n' "$(sha256sum "$p.apk" | cut -d' ' -f1)" "$p.apk" "$t"; done; } > /w/guest/apk.lock
fi
get() { local s=$1 f=$2; [ -f "$APK/$f" ] && echo "$s  $APK/$f" | sha256sum -c --quiet - 2>/dev/null && return; for r in main community; do curl -fsSL --retry 3 -o "$APK/$f.part" "https://dl-cdn.alpinelinux.org/alpine/v3.25/$r/riscv64/$f" 2>/dev/null && break; done; echo "$s  $APK/$f.part" | sha256sum -c --quiet - && mv "$APK/$f.part" "$APK/$f"; }
export -f get; grep -v '^#' /w/guest/apk.lock | xargs -P 8 -L1 bash -c 'get "$0" "$1" || { echo "missing or changed: $1" >&2; exit 255; }'
rm -rf /b/sysroot /b/rootpkgs; mkdir -p /b/sysroot /b/rootpkgs
grep -v '^#' /w/guest/apk.lock | while IFS=$'\t' read -r _ f t; do for d in ${t//,/ }; do D=/b/rootpkgs; [ "$d" = sysroot ] && D=/b/sysroot; tar -C $D -xzf "$APK/$f" --exclude='.PKGINFO' --exclude='.SIGN*' --exclude='.pre-*' --exclude='.post-*' --exclude='.trigger' 2>/dev/null; done; done
echo "packages: $(grep -vc '^#' /w/guest/apk.lock)  sysroot: $(du -sm /b/sysroot | cut -f1) MB  root: $(du -sm /b/rootpkgs | cut -f1) MB"

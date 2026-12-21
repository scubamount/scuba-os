#!/usr/bin/env bash
set -euo pipefail; . /w/tools/scripts/guest-env.sh
D=$(fetch jwm); cd "$D"; for p in /w/guest/patches/jwm-*.patch; do patch -s -p1 < "$p"; done
./configure --host=$HOST --build=$(uname -m)-linux-musl --prefix=/usr --sysconfdir=/etc --disable-cairo --disable-rsvg --disable-pango --enable-xft --disable-jpeg --disable-nls --disable-rpath --disable-xinerama > conf.log 2>&1 || { tail -20 conf.log; exit 1; }
make -C src -j"$J" jwm > make.log 2>&1 || { grep -E 'error' make.log | head -20; tail -5 make.log; exit 1; }
mkdir -p /b/out/jwm/usr/bin; llvm-strip -o /b/out/jwm/usr/bin/jwm src/jwm; ls -l /b/out/jwm/usr/bin

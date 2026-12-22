#!/usr/bin/env bash
# libXfont (built-in fonts only, static) and the TinyX framebuffer server with our evdev layer.
set -euo pipefail; . /w/tools/scripts/guest-env.sh
P=/b/out/xfont-stage; rm -rf $P; mkdir -p $P
D=$(fetch libXfont); cd "$D"; cp /usr/share/automake-*/config.{sub,guess} .
./configure --host=$HOST --build=$(uname -m)-linux-musl --prefix=/usr --disable-shared --enable-static --disable-freetype --disable-fc --disable-devel-docs --enable-builtins --disable-bdfformat --disable-snfformat --disable-type1 --disable-speedo > conf.log 2>&1 || { tail -20 conf.log; exit 1; }
make -j"$J" > make.log 2>&1 || { grep error make.log | head; exit 1; }; make DESTDIR=$P install > /dev/null 2>&1
REV=$(awk '$1=="tinyx"{print $2}' /w/guest/git.lock); T=/b/src/tinyx; rm -rf $T; mkdir -p /b/src
[ -d /w/build/dl/tinyx.git ] || git clone -q --bare https://github.com/tinycorelinux/tinyx /w/build/dl/tinyx.git
git config --global --add safe.directory '*'; mkdir -p $T; git -C /w/build/dl/tinyx.git archive "$REV" | tar -C $T -xf -; cd $T
for p in /w/guest/patches/tinyx-*.patch; do patch -s -p1 < "$p"; done
cp /w/guest/xserver/scuba.c kdrive/linux/linux.c; : > kdrive/linux/keyboard.c; : > kdrive/linux/mouse.c
# the server names its build computer and has a build date: use constants, so that each computer builds the same file
sed -i -e 's|^OSNAME=.*|OSNAME=Linux|' -e "s|^BUILD_DATE=.*|BUILD_DATE=$(date -u -d @$SOURCE_DATE_EPOCH +%Y%m%d)|" configure.ac
autoreconf -fi > auto.log 2>&1 || { tail -20 auto.log; exit 1; }
sed -i "s|^prefix=.*|prefix=$P/usr|" $P/usr/lib/pkgconfig/xfont.pc
export PKG_CONFIG_LIBDIR=$P/usr/lib/pkgconfig:$PKG_CONFIG_LIBDIR
./configure --host=$HOST --build=$(uname -m)-linux-musl --prefix=/usr --disable-xvesa --disable-xdmcp --disable-xdm-auth-1 --disable-screensaver --disable-dpms --disable-xf86bigfont --disable-install-setuid \
  XSERVERCFLAGS_CFLAGS="-D_GNU_SOURCE -DKDRIVESERVER -I$P/usr/include -I$S/usr/include" XSERVERLIBS_LIBS="$P/usr/lib/libXfont.a -lfontenc -lz" > conf.log 2>&1 || { tail -20 conf.log; exit 1; }
make -j"$J" > make.log 2>&1 || { grep -E 'error|undefined' make.log | head -20; tail -5 make.log; exit 1; }
mkdir -p /b/out/tinyx/usr/bin; llvm-strip -o /b/out/tinyx/usr/bin/Xfbdev kdrive/fbdev/Xfbdev; ls -l /b/out/tinyx/usr/bin; llvm-readelf -d kdrive/fbdev/Xfbdev | grep NEEDED

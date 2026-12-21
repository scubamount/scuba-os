#!/usr/bin/env bash
# FOX toolkit without OpenGL, as the shared library that Alpine's xfe and xfw link to.
set -euo pipefail; . /w/tools/scripts/guest-env.sh
D=$(fetch fox); cd "$D"
CFLAGS= CXXFLAGS="-std=gnu++98" ./configure --host=$HOST --build=$(uname -m)-linux-musl --prefix=/usr --enable-release --disable-static --with-opengl=no --with-xft=yes --disable-jpeg --disable-tiff --disable-bz2lib --with-xim=no --with-xinput=no CPPFLAGS="-I$S/usr/include/freetype2" > conf.log 2>&1 || { tail -20 conf.log; exit 1; }
make -C src -j"$J" libFOX-1.6.la > make.log 2>&1 || { grep -E 'error' make.log | head -20; tail -5 make.log; exit 1; }
mkdir -p /b/out/fox/usr/lib; cp -L src/.libs/libFOX-1.6.so.0 /b/out/fox/usr/lib/; ls -l /b/out/fox/usr/lib

#!/usr/bin/env bash
# Runs inside the toolchain image. Assembles the desktop root from a whitelist and packs both disk images.
set -euo pipefail; . /w/tools/scripts/guest-env.sh
P=/b/rootpkgs R=/b/rootfs O=/w/guest/out ID=5c0ba000-0000-4000-8000-000000000001; rm -rf $R; mkdir -p $R/{bin,sbin,etc,lib,proc,sys,dev,run,tmp,root,mnt,usr/{bin,lib,sbin,share/fonts,share/X11/locale,share/xfe/icons,local/bin},var/{cache/fontconfig,log,tmp}} $O
$CC -D_GNU_SOURCE $LDFLAGS -static -o $O/scuba-agentd /w/guest/agent/scuba-agentd.c; $CC $LDFLAGS -o $R/usr/bin/scuba-windows /w/guest/desktop/scuba-windows.c -lX11
install -m755 $O/scuba-agentd $R/sbin/
install -m755 $P/bin/busybox $R/bin/busybox; for a in $(qemu-riscv64 -L $P $P/bin/busybox --list-full); do [ -e "$R/$a" ] || ln -s /bin/busybox "$R/$a"; done
install -m755 $P/usr/bin/{st,xfe,xfw,xclip} /b/out/jwm/usr/bin/jwm /b/out/tinyx/usr/bin/Xfbdev $R/usr/bin/
cp -a $P/usr/share/xfe/icons/default-theme $R/usr/share/xfe/icons/; cp $P/usr/share/xfe/xferc $R/usr/share/xfe/
for f in Sans-Regular Sans-Bold Mono-Regular Mono-Bold; do cp $P/usr/share/fonts/liberation/Liberation$f.ttf $R/usr/share/fonts/; done
cp -a $P/usr/share/X11/locale/{C,en_US.UTF-8,compose.dir,locale.alias,locale.dir} $R/usr/share/X11/locale/; cp $P/usr/share/X11/rgb.txt $R/usr/share/X11/ 2>/dev/null || true
mkdir -p $R/etc/terminfo/s; cp $P/etc/terminfo/s/st-256color $R/etc/terminfo/s/
declare -A seen; need() { local l f; for l in $(llvm-readelf -d "$1" 2>/dev/null | sed -n 's/.*NEEDED.*\[\(.*\)\]/\1/p'); do [ -n "${seen[$l]:-}" ] && continue; seen[$l]=1; f=$(ls /b/out/fox/usr/lib/$l $P/usr/lib/$l $P/lib/$l 2>/dev/null | head -1 || true); [ -n "$f" ] || { echo "missing library $l for $1" >&2; exit 1; }; install -m755 "$(readlink -f "$f")" "$R/usr/lib/$l"; need "$f"; done; }
for b in $R/usr/bin/* $R/bin/busybox; do [ -L "$b" ] || need "$b"; done
install -m755 $P/lib/ld-musl-riscv64.so.1 $R/lib/; rm -f $R/usr/lib/libc.musl-riscv64.so.1; ln -s ld-musl-riscv64.so.1 $R/lib/libc.musl-riscv64.so.1
cp -a --remove-destination /w/guest/desktop/files/. $R/; chmod 755 $R/sbin/init; chmod 1777 $R/tmp $R/var/tmp; ln -sf /proc/mounts $R/etc/mtab
find $R -exec touch -h -d @$SOURCE_DATE_EPOCH {} +
qemu-riscv64 -L $R $P/usr/bin/fc-cache -y $R -f; ls $R/var/cache/fontconfig
find $R -exec touch -h -d @$SOURCE_DATE_EPOCH {} +
rm -f $O/root.erofs $O/data.ext4; mkfs.erofs --quiet -T$SOURCE_DATE_EPOCH --ignore-mtime -U$ID --all-root -x-1 $O/root.erofs $R
export E2FSPROGS_FAKE_TIME=$SOURCE_DATE_EPOCH; truncate -s 512M $O/data.ext4
mke2fs -q -F -t ext4 -b 4096 -m 0 -N 32768 -U $ID -E hash_seed=$ID,lazy_itable_init=0,root_owner=0:0 -O ^has_journal,^resize_inode $O/data.ext4
python3 /w/tools/scripts/ext4-same-hash.py $O/data.ext4
echo "rootfs $(du -sk $R | cut -f1) KiB"; du -k $R/usr/bin/* $R/usr/lib/* | sort -rn | sed -n 1,14p; sha256sum $O/root.erofs $O/data.ext4

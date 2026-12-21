#!/usr/bin/env bash
# Runs inside the toolchain image. Deterministic cpio: sorted names, fixed owner and mtime.
# BusyBox comes from the packages in guest/apk.lock, so run guest-sysroot.sh first.
set -euo pipefail
mkdir -p /w/guest/out
R=$(mktemp -d); mkdir -p "$R"/{bin,sbin,etc,proc,sys,dev,tmp,run,root,mnt,usr/bin,usr/sbin}
cp /b/rootpkgs/bin/busybox.static "$R/bin/busybox"; chmod 755 "$R/bin/busybox"
for a in $(qemu-riscv64 "$R/bin/busybox" --list); do [ "$a" = busybox ] || ln -s busybox "$R/bin/$a"; done
install -m755 /w/guest/initramfs/init "$R/init"
for f in /w/guest/initramfs/sbin/*; do [ -e "$f" ] && install -m755 "$f" "$R/sbin/"; done
[ -f /w/guest/out/scuba-agentd ] && install -m755 /w/guest/out/scuba-agentd "$R/sbin/scuba-agentd"
echo 'root:x:0:0:root:/root:/bin/sh' > "$R/etc/passwd"; echo 'root:x:0:' > "$R/etc/group"; echo scuba > "$R/etc/hostname"
echo "export PS1='scuba:\\w# '" > "$R/etc/profile"
find "$R" -exec touch -h -d @1767225600 {} +
(cd "$R" && find . -mindepth 1 | LC_ALL=C sort | cpio -o -H newc --owner=0:0 --reproducible 2>/dev/null) > /w/guest/out/initramfs.cpio
ls -l /w/guest/out/initramfs.cpio; sha256sum /w/guest/out/initramfs.cpio

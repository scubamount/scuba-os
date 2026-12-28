#!/usr/bin/env bash
# Only the builder boots with this extra archive. A cold boot needs no gate.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=$1
mkdir -p "$out"/{sbin,sysroot}
if [[ $(uname) == Darwin ]] && command -v brew >/dev/null; then
  PATH="$(brew --prefix llvm)/bin:$PATH"
fi
if ! command -v ld.lld >/dev/null && command -v rustup >/dev/null; then
  host=$(rustup run stable rustc -vV | awk '/^host:/ {print $2}')
  ln -s "$(rustup run stable rustc --print sysroot)/lib/rustlib/$host/bin/rust-lld" "$out/ld.lld"
  PATH="$out:$PATH"
fi
for package in musl-dev linux-headers; do
  read -r sum file _ < <(awk -v name="$package" '$2 ~ "^" name "-[0-9]" {print; exit}' guest/apk.lock)
  src=build/dl/apk/$file
  if [[ ! -f $src ]]; then
    src=$out/$file
    curl -fsSL "https://dl-cdn.alpinelinux.org/alpine/v3.25/main/riscv64/$file" -o "$src"
  fi
  if command -v sha256sum >/dev/null; then echo "$sum  $src" | sha256sum -c -; else echo "$sum  $src" | shasum -a 256 -c -; fi
  tar -xzf "$src" -C "$out/sysroot" usr/
done
lib=$out/sysroot/usr/lib
clang --target=riscv64-alpine-linux-musl --sysroot="$out/sysroot" -march=rv64gc -mabi=lp64d \
  -Os -static -fuse-ld=lld -nostdlib -Wl,--gc-sections,-s,--build-id=none "$lib/crt1.o" "$lib/crti.o" \
  native/start.c -lc "$lib/crtn.o" -o "$out/sbin/scuba-start"
install -m755 guest/initramfs/init "$out/init"
(cd "$out" && printf '%s\n' init sbin/scuba-start | cpio -o -H newc -R 0:0 > start.cpio)

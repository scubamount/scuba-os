#!/usr/bin/env bash
# Runs inside the toolchain image. Builds the official riscv-tests ISA suite with Clang. Fails when one test does not build.
set -euo pipefail
T=/w/build/dl/riscv-tests; O=/w/build/isa; mkdir -p "$O"
C="clang --target=riscv64-unknown-elf -march=rv64gc_zicboz_zicsr_zifencei_sstc -mabi=lp64 -mcmodel=medany -static -nostdlib -ffreestanding -fuse-ld=lld -Wno-unused-command-line-argument -I/w/tests/isa/shim -I$T/env -I$T/isa/macros/scalar"
one() { local s=$1 e=$2 n; n=$(basename "$s" .S); local suite; suite=$(basename "$(dirname "$s")")
  if [ "$e" = p ]; then $C -I$T/env/p -T$T/env/p/link.ld "$s" -o "$O/$suite-p-$n" 2>"$O/$suite-p-$n.log" || { echo "build failed: $suite-p-$n"; return 1; }
  else $C -O2 -fno-builtin -DENTROPY=0x5c0ba -std=gnu99 -I$T/env/v -T$T/env/v/link.ld $T/env/v/entry.S $T/env/v/*.c "$s" -o "$O/$suite-v-$n" 2>"$O/$suite-v-$n.log" || { echo "build failed: $suite-v-$n"; return 1; }; fi; }
export -f one; export T O C
{ for s in rv64ui rv64um rv64ua rv64uf rv64ud rv64uc; do for f in $T/isa/$s/*.S; do echo "$f p"; echo "$f v"; done; done
  for s in rv64mi rv64si rv64mzicbo; do for f in $T/isa/$s/*.S; do echo "$f p"; done; done; } | xargs -P "$(nproc)" -L1 bash -c 'one "$0" "$1"'
find "$O" -name '*.log' -empty -delete; find "$O" -type f ! -name '*.log' | wc -l

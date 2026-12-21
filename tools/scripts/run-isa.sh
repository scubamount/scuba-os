#!/usr/bin/env bash
# Runs inside the toolchain image: every ISA test on each given native build, in parallel shards.
set -uo pipefail
rc=0
for b in "$@"; do
  mapfile -t T < <(find /w/build/isa -type f ! -name '*.log' | grep -vxFf <(awk '!/^#/{print "/w/build/isa/"$1}' /w/tests/isa/skip.txt) | sort -u)
  printf '%s\0' "${T[@]}" | xargs -0 -P "$(nproc)" -n 24 timeout 60 "/w/build/core/$b" isa > "/tmp/$b.out" 2>&1 || rc=1
  grep -vE ' passed, ' "/tmp/$b.out" | sort | head -60
  awk -v b="$b" '/ passed, /{p+=$1; f+=$3} END{printf "%s: %d passed, %d failed\n", b, p, f}' "/tmp/$b.out"
done
exit $rc

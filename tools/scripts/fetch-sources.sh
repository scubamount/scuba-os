#!/usr/bin/env bash
# Downloads every pinned source into build/dl and checks it. Needs bash, curl and git. Usage: fetch-sources.sh [name ...]
# Without names it fetches all. `zstd` is also unpacked, because native/build.rs compiles it.
set -euo pipefail
cd "$(dirname "$0")/../.."; mkdir -p build/dl
want() { [ $# -eq 1 ] || case " ${*:2} " in *" $1 "*) ;; *) return 1;; esac; }
check() { echo "$1  $2" | { if command -v sha256sum >/dev/null; then sha256sum -c --quiet -; else shasum -a 256 -c -; fi; } >/dev/null; }
while read -r name _ sum rest; do
  case "$name" in ''|'#'*) continue;; esac; want "$name" "$@" || continue
  url=${rest##*[[:space:]]}; file=build/dl/${url##*/}
  if ! { [ -f "$file" ] && check "$sum" "$file" 2>/dev/null; }; then
    curl -fsSL --retry 3 -o "$file.part" "$url"; check "$sum" "$file.part" || { echo "$name: wrong checksum" >&2; exit 1; }; mv "$file.part" "$file"
  fi
  echo "ok $name"
done < guest/sources.lock
if want zstd "$@"; then rm -rf build/dl/zstd; mkdir -p build/dl/zstd; tar -xzf build/dl/zstd-1.5.7.tar.gz -C build/dl/zstd --strip-components=1 zstd-1.5.7/lib; fi
rev() { awk -F'\t' -v n="$1" '$1==n{print $2}' guest/git.lock; }; url() { awk -F'\t' -v n="$1" '$1==n{print $4}' guest/git.lock; }
if want tinyx "$@"; then
  [ -d build/dl/tinyx.git ] || git clone -q --bare "$(url tinyx)" build/dl/tinyx.git
  git -C build/dl/tinyx.git cat-file -e "$(rev tinyx)^{commit}" || git -C build/dl/tinyx.git fetch -q origin; git -C build/dl/tinyx.git cat-file -e "$(rev tinyx)^{commit}"; echo "ok tinyx"
fi
if want riscv-tests "$@"; then
  T=build/dl/riscv-tests; [ -d $T/.git ] || git clone -q "$(url riscv-tests)" $T
  [ "$(git -C $T rev-parse HEAD)" = "$(rev riscv-tests)" ] || { git -C $T fetch -q origin; git -C $T checkout -q "$(rev riscv-tests)"; }
  git -C $T submodule --quiet update --init env; echo "ok riscv-tests"
fi

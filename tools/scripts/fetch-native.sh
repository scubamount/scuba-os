#!/usr/bin/env bash
# Puts the pinned zstd source where native/build.rs expects it.
set -euo pipefail
cd "$(dirname "$0")/../.."; mkdir -p build/dl; T=build/dl/zstd-1.5.7.tar.gz
read -r url sum < <(awk '$1=="zstd"{print $5, $3}' guest/sources.lock)
[ -f $T ] || curl -fsSL --retry 3 -o $T "$url"
echo "$sum  $T" | { command -v sha256sum >/dev/null && sha256sum -c --quiet - || shasum -a 256 -c -; } >/dev/null
rm -rf build/dl/zstd; mkdir -p build/dl/zstd; tar -xzf $T -C build/dl/zstd --strip-components=1 zstd-1.5.7/lib

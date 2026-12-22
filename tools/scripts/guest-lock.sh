#!/usr/bin/env bash
# Compares the guest images with guest/images.lock. The same sources must give the same bytes. `--write` records new hashes.
set -euo pipefail; cd "$(dirname "$0")/../../guest/out"
H=sha256sum; command -v sha256sum >/dev/null || H='shasum -a 256'
F=(Image initramfs.cpio root.erofs data.ext4 scuba-agentd)
if [ "${1:-}" = --write ]; then $H "${F[@]}" > ../images.lock; cat ../images.lock; else $H "${F[@]}" | diff -u ../images.lock - && echo "guest images match images.lock"; fi

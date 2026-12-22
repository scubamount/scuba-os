#!/usr/bin/env bash
# Builds everything from pinned sources: toolchain image, core, guest images, web page. Needs Docker, Node 26, curl and git.
# Installs the npm packages of the lock file when they are missing.
# Usage: tools/build.sh [step ...]     Steps: toolchain sources core guest images web. Default: all, in this order.
# VOLUME names the Docker volume for guest builds. A new name gives a clean build.
set -euo pipefail
cd "$(dirname "$0")/.."; ROOT=$(pwd -P); IMAGE=${IMAGE:-scuba-os-toolchain:dev}; VOLUME=${VOLUME:-scubaos-build}; mkdir -p build/dl build/log build/core guest/out  # as this user: in the container, root would own them
in_box() { docker run --rm -v "$ROOT":/w -v "$VOLUME":/b "$IMAGE" bash -euo pipefail -c "$1"; }
toolchain() {
  docker build -q -t "$IMAGE" tools/docker >/dev/null
  # Alpine replaces packages inside a release. The build still works after a change, but the output hashes can differ.
  if ! docker run --rm "$IMAGE" cat /toolchain.lock | diff -u tools/docker/toolchain.lock - > build/toolchain.diff; then echo "warning: the toolchain differs from toolchain.lock, see build/toolchain.diff"; fi
}
sources() { tools/scripts/fetch-sources.sh; }
core() { in_box '/w/emulator/build.sh wasm zstd native'; }
guest() {
  in_box '/w/tools/scripts/guest-sysroot.sh'
  # The kernel and the three components do not depend on each other.
  in_box 'cd /w/tools/scripts; p=(); for s in kernel fox jwm tinyx; do ./build-$s.sh > /w/build/log/$s.log 2>&1 & p+=("$!:$s"); done; rc=0; for x in "${p[@]}"; do wait "${x%%:*}" && echo "built ${x#*:}" || { echo "failed: ${x#*:}"; tail -30 "/w/build/log/${x#*:}.log"; rc=1; }; done; exit $rc'
  in_box '/w/tools/scripts/build-rootfs.sh && /w/tools/scripts/build-initramfs.sh' > build/log/images.log || { tail -30 build/log/images.log; return 1; }
}
packages() { [ -d node_modules/esbuild ] || npm ci; }
images() { packages; npm run -s images; }
web() { packages; npm run -s build; }
for s in "${@:-toolchain sources core guest images web}"; do for t in $s; do echo "== $t"; "$t"; done; done

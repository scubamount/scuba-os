#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ ! -d build/dl/zstd/lib ]]; then tools/scripts/fetch-sources.sh zstd; fi
builder=$(mktemp -d)
trap 'rm -rf "$builder"' EXIT
build() { cargo build --release --locked --manifest-path native/Cargo.toml; }
SCUBA_EMBED='' SCUBA_PREPARE='' build
cp "${CARGO_TARGET_DIR:-native/target}/release/scuba" "$builder/scuba"
tools/scripts/build-start.sh "$builder"
SCUBA_EMBED="$PWD/dist" SCUBA_PREPARE="$builder" build

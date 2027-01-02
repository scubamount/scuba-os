#!/usr/bin/env bash
# Rebuilds emulator/webjit/writer.wasm from webjit.blood. Needs Blood 0.0.30 and wasm-ld. The result is committed, so no other build needs Blood.
set -euo pipefail
cd "$(dirname "$0")/../../emulator/webjit"
export BLOOD_WASM_LD=${BLOOD_WASM_LD:-$(command -v wasm-ld)}
blood build . --target wasm32-unknown-unknown --emit cdylib -o writer.wasm

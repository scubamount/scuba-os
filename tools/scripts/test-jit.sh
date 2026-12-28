#!/usr/bin/env bash
# Tests the block compiler on this computer: arm64, with clang and blood. Usage: test-jit.sh [seconds of random programs] [seed]
# Leaves in build/jit: cases, fuzz, isa and lockstep. The last one compares a whole guest, see its usage text.
set -euo pipefail
cd "$(dirname "$0")/../../emulator"; O=../build/jit; SF=third_party/softfloat/source; mkdir -p "$O/sf"
INC="-Isrc -I$SF/RISCV -I$SF/include -I$O"
CXX="-std=c++23 -O3 -g -fno-exceptions -fno-rtti -ffp-contract=off -fno-threadsafe-statics -Wall -Wextra -Wno-unused-parameter -Wno-unused-function -Wno-missing-field-initializers -DSC_TAIL=0 -DSC_JIT=1 $INC"
SFSRC=$(cd $SF; ls s_*.c f32_*.c f64_*.c i32_to_f*.c i64_to_f*.c ui32_to_f*.c ui64_to_f*.c softfloat_state.c RISCV/s_propagateNaNF{32,64}UI.c RISCV/s_commonNaNToF{32,64}UI.c RISCV/s_f{32,64}UIToCommonNaN.c RISCV/softfloat_raiseFlags.c | grep -viE 'f16|f80|extF|f128|_rem|r_minMag|roundToInt|256|128M|M\.c$')
[ -f "$O/libsf.a" ] || { for f in $SFSRC; do echo "$f"; done | xargs -P 8 -I{} sh -c "clang -O3 -w $INC -c $SF/{} -o $O/sf/\$(basename {} .c).o"; ar rcs "$O/libsf.a" "$O"/sf/*.o; }
(cd blood && blood build . --emit staticlib --emit-header "../$O/jit.h" -o "../$O/libjit.a")
clang++ $CXX -c src/core.cpp -o "$O/core.o"
clang++ $CXX "$O/core.o" tests/native.cpp "$O/libsf.a" "$O/libjit.a" -o "$O/isa" & A=$!
clang++ $CXX "$O/core.o" tests/lockstep.cpp "$O/libsf.a" "$O/libjit.a" -o "$O/lockstep" & B=$!
clang++ $CXX tests/fuzz.cpp "$O/libsf.a" "$O/libjit.a" -o "$O/fuzz" & C=$!
clang++ $CXX tests/jit.cpp "$O/libsf.a" "$O/libjit.a" -o "$O/cases" & D=$!
for p in $A $B $C $D; do wait $p; done
"$O/cases" | grep -v '^ok'
for index in 0 500; do "$O/fuzz" 1 11 "$index" | grep '^fuzz: 1 program,'; done
if [[ -f ../build/Image && -f ../build/initramfs.cpio ]]; then
  for n in 0 2; do
    if report=$(SLICES=$n "$O/lockstep" ../build/Image ../build/initramfs.cpio shell true 1 2>&1); then exit 1; else [ "$?" = 1 ]; fi
    grep "^no end after $n slices:" <<<"$report"
    [ "$(awk '/^slice /{n++} END{print n+0}' <<<"$report")" = "$n" ]
  done
fi
[ ! -d ../build/isa ] || find ../build/isa -type f ! -name '*.log' | grep -vxFf <(awk '!/^#/{print "../build/isa/"$1}' ../tests/isa/skip.txt) | sort | xargs "$O/isa" isa
"$O/fuzz" "${1:-10}" "${2:-1}"

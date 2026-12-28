#!/usr/bin/env bash
# Runs inside the toolchain image. Usage: build.sh [wasm] [wasm-random] [zstd] [native] [asan]
set -euo pipefail
cd "$(dirname "$0")"; OUT=${OUT:-/w/build/core}; mkdir -p "$OUT"; TMP=$(mktemp -d)  # objects stay in the container: the bind mount can list new files twice
SF=third_party/softfloat/source
SFSRC=$(cd $SF; ls s_*.c f32_*.c f64_*.c i32_to_f*.c i64_to_f*.c ui32_to_f*.c ui64_to_f*.c softfloat_state.c | grep -viE 'f16|f80|extF|f128|_rem|r_minMag|roundToInt|256|128M|M\.c$')
SFINC="-Isrc -I$SF/RISCV -I$SF/include"
WARN="-Wall -Wextra -Wno-unused-parameter -Wno-unused-function -Wno-missing-field-initializers"
CXX="-std=c++23 -fno-exceptions -fno-rtti -ffp-contract=off $WARN $SFINC"
sf() { local o=$1; shift; mkdir -p "$o"; ( cd "$o"; for f in $SFSRC; do echo "$OLDPWD/$SF/$f"; done; for f in s_propagateNaNF32UI s_propagateNaNF64UI s_commonNaNToF32UI s_commonNaNToF64UI s_f32UIToCommonNaN s_f64UIToCommonNaN softfloat_raiseFlags; do echo "$OLDPWD/$SF/RISCV/$f.c"; done ) | xargs -P "$(nproc)" -I{} sh -c 'clang "$@" -c "$0" -o '"$o"'/$(basename "$0" .c).o' {} "$@"; llvm-ar rcs "$o/libsf.a" "$o"/*.o; }
together() { local p rc=0; for p in "$@"; do wait "$p" || rc=1; done; return $rc; }  # a bare `wait` hides a failure
for t in "${@:-wasm}"; do P=(); case $t in
  wasm|wasm-random)
    F="--target=wasm32 -O3 -ffreestanding -nostdlib -matomics -mbulk-memory -msimd128 -mnontrapping-fptoint -msign-ext -mmutable-globals"
    sf "$TMP/sf-wasm" $F $(printf -- '-I%s ' "$PWD/src" "$PWD/$SF/RISCV" "$PWD/$SF/include")
    if [ "$t" = wasm ]; then modes="tail switch"; source=src/core.cpp
    else modes=random; source=tests/fuzz.cpp; fi
    for m in $modes; do
      if [ $m = tail ]; then X="-DSC_TAIL=1 -mtail-call"; TABLE=""
      else X="-DSC_TAIL=0 -DSC_WEB_JIT=1"; TABLE="--export-table --growable-table"; fi
      ( clang++ $F $CXX $X -fno-threadsafe-statics -c "$source" -o "$TMP/core-$m.o"
        wasm-ld --no-entry --gc-sections --strip-all --import-memory --shared-memory --max-memory=671088640 --stack-first -z stack-size=65536 --export=__heap_base $TABLE "$TMP/core-$m.o" "$TMP"/sf-wasm/libsf.a -o "$TMP/core-$m.raw.wasm"
        wasm-opt -O3 --enable-threads --enable-bulk-memory --enable-simd --enable-tail-call --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals "$TMP/core-$m.raw.wasm" -o "$OUT/core-$m.wasm"
        echo "core-$m.wasm raw=$(stat -c %s "$OUT/core-$m.wasm") br=$(brotli -q 11 -c "$OUT/core-$m.wasm" | wc -c)" ) & P+=($!); done; together "${P[@]}";;
  zstd)
    Z=/tmp/zstd-1.5.7; echo "$(awk '$1=="zstd"{print $3}' ../guest/sources.lock)  ../build/dl/zstd-1.5.7.tar.gz" | sha256sum -c --quiet - && tar -C /tmp -xzf ../build/dl/zstd-1.5.7.tar.gz
    mkdir -p "$TMP/inc"; printf '#include <stddef.h>\nvoid *memcpy(void*,const void*,size_t);void *memmove(void*,const void*,size_t);void *memset(void*,int,size_t);\n' > "$TMP/inc/string.h"; printf '#include <stddef.h>\nvoid *malloc(size_t);void *calloc(size_t,size_t);void free(void*);\n' > "$TMP/inc/stdlib.h"
    clang --target=wasm32 -O3 -flto -ffreestanding -nostdlib -mbulk-memory -msign-ext -DZSTD_DISABLE_ASM=1 -DZSTD_LEGACY_SUPPORT=0 -DZSTD_NO_TRACE=1 -DDEBUGLEVEL=0 -DZSTD_STRIP_ERROR_STRINGS -I"$TMP/inc" -I$Z/lib -I$Z/lib/common -Wl,--no-entry,--gc-sections,--strip-all,--export=__heap_base zstd/zstd_dec.c $Z/lib/common/{entropy_common,error_private,fse_decompress,xxhash,zstd_common}.c $Z/lib/decompress/*.c -o "$OUT/zstd.wasm"
    echo "zstd.wasm raw=$(stat -c %s "$OUT/zstd.wasm") br=$(brotli -q 11 -c "$OUT/zstd.wasm" | wc -c)";;
  native|asan)
    [ $t = asan ] && X="-O1 -g -fsanitize=address,undefined -fno-sanitize=alignment -fno-sanitize-recover=undefined" || X="-O3 -g"
    sf "$TMP/sf-$t" $X $(printf -- '-I%s ' "$PWD/src" "$PWD/$SF/RISCV" "$PWD/$SF/include")
    for m in tail switch; do [ $m = tail ] && D=1 || D=0; [ $t = asan ] && [ $m = tail ] && continue; clang++ $X $CXX -DSC_TAIL=$D src/core.cpp tests/native.cpp "$TMP"/sf-$t/libsf.a -o "$OUT/$t-$m" & P+=($!); done
    [ $t = asan ] && { clang++ $X $CXX -DSC_TAIL=0 tests/hostile.cpp "$TMP"/sf-$t/libsf.a -o "$OUT/asan-hostile" & P+=($!); }
    together "${P[@]}"; ls "$OUT" | grep "^$t-";;
esac; done

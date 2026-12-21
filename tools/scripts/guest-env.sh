# Sourced by the guest build scripts, inside the toolchain image.
export SOURCE_DATE_EPOCH=1767225600 TZ=UTC LC_ALL=C S=/b/sysroot HOST=riscv64-alpine-linux-musl
F="--target=$HOST --sysroot=$S -march=rv64gc -mabi=lp64d -Os -g0 -ffunction-sections -fdata-sections -fno-ident -fuse-ld=lld -ffile-prefix-map=/b=/src -Wno-everything"
export CC="clang $F" CXX="clang++ $F -stdlib=libstdc++" AR=llvm-ar RANLIB=llvm-ranlib NM=llvm-nm STRIP=llvm-strip OBJDUMP=llvm-objdump READELF=llvm-readelf
export ACLOCAL_PATH=$S/usr/share/aclocal LDFLAGS="-Wl,--gc-sections,-s,--build-id=none,-z,relro,-z,now" PKG_CONFIG_SYSROOT_DIR=$S PKG_CONFIG_LIBDIR=$S/usr/lib/pkgconfig:$S/usr/share/pkgconfig PKG_CONFIG_PATH=
J=$(( ($(nproc) + 2) / 3 ))   # three components build side by side
fetch() {  # name -> unpacked source directory in /b/src, checked against sources.lock
  local n=$1 v s u f; read -r v s u < <(awk -v n="$n" '$1==n{print $2, $3, $NF}' /w/guest/sources.lock); f=/w/build/dl/$(basename "$u"); mkdir -p /w/build/dl /b/src
  [ -f "$f" ] || curl -fsSL --retry 3 -o "$f" "$u"; echo "$s  $f" | sha256sum -c --quiet - || return 1
  rm -rf "/b/src/$n"; mkdir -p "/b/src/$n"; tar -C "/b/src/$n" --strip-components=1 -xf "$f"; echo "/b/src/$n"
}

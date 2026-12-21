# scuba-os build toolchain. One LLVM builds the Wasm core, the kernel and guest userspace.
# Base is pinned by digest. Package versions are recorded in /toolchain.lock at build time.
FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
RUN apk add --no-cache \
      bash curl coreutils findutils diffutils patch make bc flex bison perl python3 git rsync file \
      clang lld llvm compiler-rt musl-dev gcc g++ linux-headers elfutils-dev openssl-dev \
      autoconf automake libtool pkgconf util-macros \
      binaryen dtc cpio xz zstd brotli gzip \
      erofs-utils e2fsprogs qemu-riscv64 nodejs npm \
      rust rust-wasm zig \
 && apk info -v | sort > /toolchain.lock
WORKDIR /w

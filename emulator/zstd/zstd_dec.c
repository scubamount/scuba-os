// Zstandard decoder as its own small Wasm module (BSD-3-Clause upstream, decoder sources only).
#define ZSTD_STATIC_LINKING_ONLY
#include "zstd.h"
#include <stddef.h>
extern unsigned char __heap_base;
static _Alignas(16) unsigned char work[200 * 1024];
static ZSTD_DCtx *ctx;
__attribute__((export_name("reserve"))) unsigned char *reserve(size_t bytes) {  // one buffer, valid until the next call
  size_t base = ((size_t)&__heap_base + 15) & ~(size_t)15, need = base + bytes, have = __builtin_wasm_memory_size(0) << 16;
  if (need > have && __builtin_wasm_memory_grow(0, (need - have + 65535) >> 16) == (size_t)-1) return 0;
  return (unsigned char *)base;
}
__attribute__((export_name("decompress"))) int decompress(void *dst, size_t cap, const void *src, size_t len) {
  if (!ctx) ctx = ZSTD_initStaticDCtx(work, sizeof work);
  size_t r = ZSTD_decompressDCtx(ctx, dst, cap, src, len); return ZSTD_isError(r) ? -1 : (int)r;
}
void *memcpy(void *d, const void *s, size_t n) { return __builtin_memcpy(d, s, n); }
void *memmove(void *d, const void *s, size_t n) { return __builtin_memmove(d, s, n); }
void *memset(void *d, int c, size_t n) { return __builtin_memset(d, c, n); }
void *malloc(size_t n) { (void)n; return 0; }
void *calloc(size_t a, size_t b) { (void)a; (void)b; return 0; }
void free(void *p) { (void)p; }

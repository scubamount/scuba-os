// scuba-os core ABI. Plain C, 32-bit integers, doubles for time. See ARCHITECTURE.md section 4.
#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#ifdef __wasm__
#define SC_EXPORT(n) __attribute__((export_name(#n))) n
#define SC_IMPORT(n) __attribute__((import_module("host"), import_name(#n))) n
#else
#define SC_EXPORT(n) n
#define SC_IMPORT(n) n
#endif

#define SC_ABI_VERSION 1
enum { SC_RUN_BUDGET = 0, SC_RUN_IDLE = 1, SC_RUN_POWEROFF = 2, SC_RUN_REBOOT = 3, SC_RUN_PANIC = 4 };
enum { SC_FLAG_NET = 1, SC_FLAG_VIRTUAL_CLOCK = 2, SC_FLAG_BARE = 4 /* M-mode reset, no SBI: ISA tests */ };
enum { SC_PAGE_DIRTY_SNAP = 1, SC_PAGE_DIRTY_FB = 2, SC_PAGE_CODE = 4, SC_PAGE_WMAP = 8 };
enum { SC_BLK_READ = 0, SC_BLK_WRITE = 1, SC_BLK_FLUSH = 4 };
struct sc_seg { uint32_t ptr, len; };  // ptr is an offset from sc_ram()

uint32_t SC_EXPORT(sc_abi)(void);
int32_t SC_EXPORT(sc_init)(uint32_t ram_mib, uint32_t fb_w, uint32_t fb_h, uint32_t flags);
uint8_t *SC_EXPORT(sc_ram)(void);          // guest RAM base in linear memory
uint8_t *SC_EXPORT(sc_scratch)(void);      // 64 KiB transfer buffer
uint8_t *SC_EXPORT(sc_page_flags)(void);   // one byte per guest page
uint32_t SC_EXPORT(sc_heap_base)(void);    // first byte after static data: RAM starts here
void SC_EXPORT(sc_set_disk)(uint32_t dev, double bytes, uint32_t readonly);
void SC_EXPORT(sc_set_epoch_us)(double us);
int32_t SC_EXPORT(sc_boot)(uint32_t initrd_len, uint32_t cmdline_len, uint32_t seed_len); // initrd at sc_initrd_ptr, cmdline then seed in scratch
uint8_t *SC_EXPORT(sc_initrd_ptr)(uint32_t len);
int32_t SC_EXPORT(sc_run)(double max_insns, double now_us);
double SC_EXPORT(sc_idle_us)(void);        // time to next timer, -1 when none
void SC_EXPORT(sc_set_ipt)(uint32_t insns_per_tick); // wall clock interpolation inside a slice
uint32_t SC_EXPORT(sc_console_in)(uint32_t port, uint32_t len); // bytes in scratch, returns accepted
int32_t SC_EXPORT(sc_input)(uint32_t dev, uint32_t type, uint32_t code, int32_t value);
void SC_EXPORT(sc_blk_done)(uint32_t tag, uint32_t ok);
uint32_t SC_EXPORT(sc_blk_inflight)(void);
int32_t SC_EXPORT(sc_net_rx)(uint32_t len);
uint32_t SC_EXPORT(sc_fb_offset)(void);    // framebuffer offset from RAM base
uint32_t SC_EXPORT(sc_fb_collect)(void);   // dirty page bitmap into scratch, returns dirty page count
void SC_EXPORT(sc_dirty_clear)(void);      // clear snapshot dirty bits
void SC_EXPORT(sc_touch)(uint32_t page);   // host changed this page
int32_t SC_EXPORT(sc_page_zero)(uint32_t page); // 1 when the page is all zero
uint32_t SC_EXPORT(sc_state_size)(void);
uint8_t *SC_EXPORT(sc_state)(void);
int32_t SC_EXPORT(sc_state_loaded)(void);  // call after writing sc_state and RAM
// Compiles a block to machine code after it ran `visits` times, from the next sc_init on. 0 turns the compiler off. Reserves memory for code, so call it
// before the process gives up its rights. Returns 0, or -errno. Only in a build with SC_JIT.
int32_t sc_jit(uint32_t visits);
double SC_EXPORT(sc_counter)(uint32_t id); // 8 compiled blocks, 9 entries into them, 0 insns, 1 time ticks, 2 blocks decoded, 3 arena flushes, 4 traps, 5 irqs, 6 pc, 7 walks

void SC_IMPORT(host_console_out)(uint32_t port, const uint8_t *p, uint32_t len);
int32_t SC_IMPORT(host_blk)(uint32_t dev, uint32_t type, uint32_t sector, const struct sc_seg *segs, uint32_t nsegs, uint32_t tag); // 0 done, 1 pending, -1 error
void SC_IMPORT(host_net_tx)(const uint8_t *p, uint32_t len);
#ifdef __cplusplus
}
#endif

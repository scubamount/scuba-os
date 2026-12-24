# scuba-os architecture

`scuba-os` runs real Linux with a small desktop inside a browser tab. The CPU, the devices and the disks are emulated in WebAssembly on the client. A static file host is the only server.

Decisions and their reasons are in [docs/adr](docs/adr). Numbers in this file are targets unless a measurement is cited. Measured values are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## 1. Components

```
 Page (main thread)            VM worker                      Render worker
 ------------------            ---------                      -------------
 canvas, key and mouse  --->   run loop                       OffscreenCanvas
 capture, SDK proxy     SAB    core.wasm (CPU, MMU, devices)  WebGL2 or 2D
        ^                      CowDisk + OPFS        ------>  reads framebuffer
        |  postMessage         agent client           SAB     from guest RAM
        +----------------------+
 Test host: the same SDK and core.wasm in Node, with no page and no render worker
 Native host: `scuba`, one Rust binary with the same core in machine code, and the MCP server (ADR-008)
```

The main thread never executes guest code and never waits on a lock.

| Directory | Contents | License boundary |
|---|---|---|
| `emulator/` | C++23 core, SoftFloat glue | Host side |
| `web/` | TypeScript SDK, workers, page | Host side |
| `native/` | The `scuba` program: native host, MCP server, network gateway | Host side |
| `tools/` | Toolchain image, build scripts | Host side |
| `guest/` | Kernel config, userspace recipes, patches, guest daemon | Guest side, contains GPL recipes |
| `tests/` | ISA, boot, end-to-end, benchmarks | Host side |

Guest artifacts are separate files that the host loads at run time as data. No GPL code links into the core.

## 2. CPU

- One hart: RV64IMAFDC, M/S/U, Sv39, Zicsr, Zifencei, Sstc, Zicboz.
- **Decode.** Guest code becomes 16-byte ops: handler, rd, rs1, rs2, byte offset in the block, immediate, link. A block ends at a control transfer, a system instruction, a page end or 64 ops. An instruction that crosses a page is decoded again on each execution, because its two halves can be remapped independently.
- **Precise traps.** The block start PC travels as a handler argument. A faulting op adds its own offset, so no PC is stored on the fast path.
- **TLB.** 8 address-space slots. Each has read, write and jump tables for three modes: U, S, and S with SUM set. A context switch or a SUM toggle swaps a pointer instead of flushing.
- **Links.** A taken branch links to its target op only inside one physical page. Such a link stays right when a mapping changes.
- **Page walk.** Hardware A and D updates. Superpages are supported. Reserved bits fault.
- **Traps.** `medeleg` and `mideleg` are honoured. Interrupt priority follows the privileged specification: MEI, MSI, MTI, SEI, SSI, STI.
- **Timers.** 10 MHz timebase. `stimecmp` (Sstc), and `mtimecmp` in the CLINT for M-mode.
- **PLIC.** 31 sources, contexts M and S.
- **SBI.** Implemented in the core: BASE, TIME, IPI, RFENCE, HSM, SRST, DBCN. The kernel starts in S-mode with `a0 = 0` and `a1 = dtb`.

## 3. Memory

Guest physical map:

| Address | Device |
|---|---|
| `0x0010_1000` | Goldfish RTC |
| `0x0200_0000` | CLINT |
| `0x0C00_0000` | PLIC |
| `0x1000_1000 + n * 0x1000` | virtio-mmio slot n, IRQ n + 1 |
| `0x8000_0000` | RAM. Kernel at +2 MiB, initrd and device tree near the top |
| end of RAM | Framebuffer, not in the kernel's memory node |

virtio slots: 0 console (port 0 terminal, port 1 agent), 1 vda, 2 vdb, 3 keyboard, 4 pointer, 5 net (absent unless enabled).

Wasm linear memory holds core state, then the op arena, then guest RAM as one flat range. RAM is 128 MiB by default and at most 512 MiB, so a 32-bit address space is enough.

**Page flags.** One byte per guest page: `DIRTY_SNAP`, `DIRTY_FB`, `CODE`. A page enters the write TLB only after its dirty bits are set and only if `CODE` is clear. Clearing dirty bits flushes the write TLB. Device DMA sets the same bits. This gives dirty tracking without a cost on each store.

**virtio.** Modern virtio-mmio (version 2), split rings, no indirect descriptors in the offered features. Every descriptor address goes through one checked translation. A bad descriptor sets `DEVICE_NEEDS_RESET`; it never traps the core. The work that a guest can cause in the host is limited: one notify handles at most one ring of requests, and a run returns to the host after about 1 MiB of output.

## 4. Core ABI

Plain C functions with 32-bit integers and doubles. Full list in [`emulator/include/scuba.h`](emulator/include/scuba.h).

| Export | Purpose |
|---|---|
| `sc_init(ram_mib, fb_w, fb_h, flags)` | Set up the machine |
| `sc_boot(initrd_len, cmdline_len, seed_len)` | Build the device tree and set the entry state. The seed starts the kernel's random generator |
| `sc_run(max_insns, time_us)` | Execute. Returns budget, idle, poweroff, reboot or panic |
| `sc_idle_us()` | Time to the next timer |
| `sc_console_in`, `sc_input`, `sc_blk_done`, `sc_net_rx` | Host to guest events |
| `sc_fb_collect(ptr)` | Take and clear framebuffer dirty rows |
| `sc_state`, `sc_state_size`, `sc_state_loaded`, `sc_page_flags` | Snapshots. The host copies the state. `sc_state_loaded` checks it and refuses a damaged one |

Imports: `host_console_out`, `host_blk`, `host_net_tx`. There are no others. The host passes the time to `sc_run`.

## 5. Storage

See ADR-005. The run loop yields to the event loop between slices, so disk requests complete asynchronously while the guest keeps running.

```
guest read -> virtio-blk -> host_blk(segments) -> overlay hit? -> OPFS log
                                               -> chunk cache?  -> OPFS cache
                                               -> HTTP Range, verify, store
           <- sc_blk_done(tag) <- interrupt
```

## 6. Display and input

The framebuffer is linear XRGB8888 in guest RAM. At 1024 pixels wide, one page is one scanline, so page flags are exact dirty rows. The VM worker publishes dirty rows in shared memory. The render worker reads them once per animation frame and uploads only those rows: WebGL2 first, Canvas 2D as the fallback. The frame can tear during a guest draw. The next dirty pass repairs it.

Keyboard: `KeyboardEvent.code` maps to evdev codes. The keys of the keypad that Num Lock changes go by `KeyboardEvent.key`, because the guest has a Num Lock of its own. Capture mode uses the Keyboard Lock API where it exists. Focus loss releases all held keys. Pointer: absolute coordinates, 0 to 32767. Clipboard: text only, through the agent port, and only on a user gesture.

## 7. Control API

See ADR-007. `boot`, `reset`, `kill`, `exec`, `readFile`, `writeFile`, `screenshot`, `observe`, `click`, `type`, `key`, `snapshot`, `restore`, `fork`, `waitForIdle`, `streamSerial`.

## 8. Failure modes

| Failure | Detection | Result |
|---|---|---|
| Not cross-origin isolated | `crossOriginIsolated` is false | Clear error that names the headers |
| The guest agent stops | It sends a new greeting | Open calls fail with `agent-unavailable`. Init starts it again |
| A worker does not load | `error` event of the worker | Error with the reason |
| Not enough memory | `WebAssembly.Memory` throws | Error with the requested size |
| Kernel panic | SBI reset with failure reason | `exit` event with reason `panic` |
| Guest hang | Call timeout | Typed error, VM stays alive |
| Wasm trap | Exception in the worker | `exit` event with reason `fault`, VM is dead |

## 9. Budgets

| Item | Limit | Gate |
|---|---|---|
| Core Wasm, compressed | 500 KB, target 250 KB | `check-size.ts`, at the target |
| Kernel and initramfs, compressed | 15 MB | `check-size.ts` |
| Whole desktop, compressed | 40 MB | `check-size.ts` |
| Guest RAM | 128 MiB default, 512 MiB maximum | The core refuses more |
| Cold boot to shell | 2 s | Boot tests |
| Cold boot to desktop | 6 s | Boot tests |
| Snapshot restore | 200 ms | Boot tests |

Each limit fails a check. The measured times are about ten times below their limits, so a slow shared computer still passes.

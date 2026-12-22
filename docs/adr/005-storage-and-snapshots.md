# ADR-005: Range-loaded base image, block-level copy-on-write, page-level snapshots

Status: accepted, 2026-12-21

## Disks
Every disk is a `CowDisk`: a read-only base plus a write overlay, in 4 KiB blocks.

- **vda**: EROFS root image, read-only in the guest.
- **vdb**: preformatted ext4 scratch disk. The guest mounts overlayfs with vda below and vdb above.

**Compression belongs to the transport, not to the filesystem.** The image is cut into 128 KiB chunks. Each chunk is compressed with zstd on its own, and the chunks are concatenated into one file with an index. The host decompresses them at near-native speed. The guest sees a plain EROFS image and spends no emulated instructions on decompression. EROFS is chosen over squashfs because its uncompressed layout is page-aligned, so a file page maps to one disk block.

## Base loader
Chunks are fetched with HTTP `Range` on the single compressed file. The file name contains its SHA-256, so it is immutable and caches forever. Chunks are kept in an OPFS cache file. The hash check on each read shows whether a chunk is there.

| Failure | Behaviour |
|---|---|
| Server ignores `Range` (status 200) | Download the file once, and split it locally |
| Network error | Retry 3 times with backoff, then return `VIRTIO_BLK_S_IOERR` to the guest |
| Chunk hash mismatch | Discard it and fetch it again, at most 4 requests in all, then fail the read. Hashes come from the image index |
| OPFS unavailable | Continue in memory, and report `storage: "memory"` |
| OPFS full during a write | The guest gets an I/O error |

## Overlay
- Browser: OPFS through `FileSystemSyncAccessHandle` in the VM worker. Data is a log of blocks, and the block map lives in memory. Blocks have reference counts, so space that no snapshot uses is written again.
- Tests in Node: the same code over a memory store. The native host has its own store (ADR-008).
- Always ephemeral: there is no persistent mode. `kill()` deletes the overlay file. When a tab closes without it, the browser gives the page no time to delete a file. The file then stays in the private storage of the site until the next visit deletes it. Nothing reads it again.

## Snapshots
A snapshot is CPU state, device state, RAM pages and the overlay map.
- The core tracks dirty pages through the write TLB: the first store to a clean page takes the slow path and marks it.
- `restore()` to the last snapshot copies back only the pages dirtied since then.
- A snapshot holds the block map and a reference to each block. A block is reused only when no snapshot and no live map needs it.
- Zero pages take no space. Snapshots live in memory. `exportSnapshot()` gives one as bytes, for `launch({ from })` and for `fork`.
- A snapshot is not taken in the middle of a message to or from the guest agent, or while a disk request is open. The host lets both finish first.

## Consequences
- RAM and disk are always restored together, so the guest page cache cannot disagree with the disk.
- A restored clone has the same random state as its parent. The host reseeds the guest and corrects the clock after each restore (ADR-006).

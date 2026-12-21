# ADR-004: Linux 6.18 LTS, musl, BusyBox, TinyX, JWM, Xfe

Status: accepted, 2026-12-21

## Decision
| Layer | Choice | Source |
|---|---|---|
| Kernel | Linux 6.18.70 longterm, config built up from `allnoconfig` | kernel.org, built here |
| Firmware | None. The core implements the SBI calls and enters the kernel in S-mode. | this repo |
| libc, shell | musl and static BusyBox | Alpine 3.25 riscv64 packages |
| PID 1 | A shell script on BusyBox | this repo |
| Display server | TinyX `Xfbdev` on `/dev/fb0` | built here, with an added evdev driver |
| Window manager | JWM, without Cairo, Pango or rsvg | built here |
| Terminal | `st` | Alpine |
| File manager, text editor | Xfe and its editor Xfw, on FOX built without OpenGL | Xfe from Alpine, FOX built here |

## Why build FOX and JWM ourselves
Alpine's FOX links OpenGL, which pulls in Mesa and LLVM. Measured with `apk add --simulate` on Alpine 3.25:

| Set | Installed size |
|---|---|
| `xfe jwm st` from Alpine | 240 MiB (LLVM alone is 156 MiB) |
| `labwc foot` from Alpine | 239 MiB |
| `xorg-server` from Alpine | 212 MiB |

None of these fits the 40 MB compressed budget. Rebuilding two packages removes the whole OpenGL branch.

## Why X11 and not Wayland
- `Xfbdev` draws straight into linear memory. The host reads the same bytes, so there is no copy and no GPU protocol.
- It needs no udev, libinput, seat manager or keymap compiler at start, which means fewer instructions to a usable desktop.
- X11 lets the guest agent list windows, titles and geometry. AI agents need that (ADR-007).
- Cost: X11 does not isolate applications from each other. The VM is the security boundary, so that is acceptable here.

## Why no OpenSBI
A direct boot skips a firmware stage and its memory. The core still implements M-mode fully, because the official ISA tests run there, so OpenSBI stays possible.

## Input
TinyX has no evdev support. A relative PS/2 mouse would drift from the host pointer. We add a small absolute-pointer driver, so a click at (x, y) lands at (x, y).

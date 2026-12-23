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

## Our changes to upstream programs
Each change is one file in `guest/patches/`. Each fixes a problem that a test showed.

| Patch | Problem | Change |
|---|---|---|
| `linux/evdev-buffer.patch` | Linux keeps 64 input events for a reader. A fast agent, or a busy host, sends more, and keys were lost | 2048 events |
| `tinyx-riscv.patch` | TinyX does not know riscv64 | Adds the architecture |
| `tinyx-grab-motion.patch` | The server dropped a pointer motion that ended in another window, even during a grab. A dragged window stopped short of the pointer | Delivers every motion during a grab |
| `jwm-xft-without-pango.patch` | JWM draws smooth text only through Pango | Draws it with Xft alone |
| `jwm-clock.patch` | JWM drew the clock about three times a second. The desktop was never idle, so `waitForIdle` timed out | Draws it only when the text changes |
| `jwm-motion.patch` | JWM took motion events from behind a button press, and dropped the newest position during a grab | Keeps the order of events |

Two faults between BusyBox and the terminal have a workaround in `/etc/profile` and no patch.

- The BusyBox shell asks the terminal for the cursor position. With the cursor in column 2, 3 or 5 of row 1, it reads the answer as a key and drops the text that was typed after it. Our prompt is wider than that.
- `st` sends the usual codes for Delete and Insert only after a program turns on its keypad mode. BusyBox never does. It did not know the other codes, and dropped the text that was typed after them. Our prompt turns the mode on. Three limits remain. A BusyBox program that runs in `st` without a shell, such as `st -e vi`, does not get it. With a prompt of a person's own, the mode stays off after a program that turns it off, such as nano. After Ctrl+Shift+Num Lock, a switch of `st` itself, Enter on the keypad does not run a command. A rule in the compose file of X would also give `st` the right codes, but each program that takes text through the X input method would then get the code as text, and no Delete key.

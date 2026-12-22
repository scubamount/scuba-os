# Third-party code on the host side

These components are part of `core-*.wasm`, `zstd-*.wasm`, the web page or the `scuba` binary. The guest programs are separate files and are listed in [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md).

## Berkeley SoftFloat 3e

In `emulator/third_party/softfloat`, compiled into every build of the core.

```
Copyright 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018 The Regents of the
University of California.  All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

 1. Redistributions of source code must retain the above copyright notice,
    this list of conditions, and the following disclaimer.

 2. Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions, and the following disclaimer in the
    documentation and/or other materials provided with the distribution.

 3. Neither the name of the University nor the names of its contributors
    may be used to endorse or promote products derived from this software
    without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE REGENTS AND CONTRIBUTORS "AS IS", AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE, ARE
DISCLAIMED.  IN NO EVENT SHALL THE REGENTS OR CONTRIBUTORS BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

```

## Zstandard 1.5.7

The decoder is compiled into `zstd-*.wasm`. The library is compiled into the `scuba` binary.

```
BSD License

For Zstandard software

Copyright (c) Meta Platforms, Inc. and affiliates. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

 * Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

 * Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

 * Neither the name Facebook, nor Meta, nor the names of its contributors may
   be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Rust crates in the `scuba` binary

`native/Cargo.lock` pins the exact versions. `cargo metadata --locked` prints this list again.

| Crate | License |
|---|---|
| adler2 v2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| bitflags v1.3.2 | MIT/Apache-2.0 |
| bitflags v2.13.2 | MIT OR Apache-2.0 |
| block-buffer v0.12.3 | MIT OR Apache-2.0 |
| byteorder v1.5.1 | Unlicense OR MIT |
| bytes v1.12.2 | MIT |
| cfg-if v1.0.5 | MIT OR Apache-2.0 |
| chacha20 v0.10.2 | MIT OR Apache-2.0 |
| const-oid v0.10.3 | Apache-2.0 OR MIT |
| cpufeatures v0.3.2 | MIT OR Apache-2.0 |
| crc32fast v1.5.6 | MIT OR Apache-2.0 |
| crypto-common v0.2.2 | MIT OR Apache-2.0 |
| data-encoding v2.11.1 | MIT |
| digest v0.11.3 | MIT OR Apache-2.0 |
| equivalent v1.0.3 | Apache-2.0 OR MIT |
| fdeflate v0.3.7 | MIT OR Apache-2.0 |
| flate2 v1.1.11 | MIT OR Apache-2.0 |
| foldhash v0.2.0 | Zlib |
| getrandom v0.4.4 | MIT OR Apache-2.0 |
| hash32 v0.3.1 | MIT OR Apache-2.0 |
| hashbrown v0.17.2 | MIT OR Apache-2.0 |
| heapless v0.9.4 | MIT OR Apache-2.0 |
| http v1.6.0 | MIT OR Apache-2.0 |
| httparse v1.10.1 | MIT OR Apache-2.0 |
| hybrid-array v0.4.16 | MIT OR Apache-2.0 |
| indexmap v2.15.0 | Apache-2.0 OR MIT |
| itoa v1.0.19 | MIT OR Apache-2.0 |
| libc v0.2.192 | MIT OR Apache-2.0 |
| log v0.4.35 | MIT OR Apache-2.0 |
| managed v0.8.0 | 0BSD |
| memchr v2.8.4 | Unlicense OR MIT |
| miniz_oxide v0.8.9 | MIT OR Zlib OR Apache-2.0 |
| miniz_oxide v0.9.1 | MIT OR Zlib OR Apache-2.0 |
| png v0.18.1 | MIT OR Apache-2.0 |
| proc-macro2 v1.0.107 | MIT OR Apache-2.0 |
| quote v1.0.47 | MIT OR Apache-2.0 |
| rand v0.10.5 | MIT OR Apache-2.0 |
| rand_core v0.10.1 | MIT OR Apache-2.0 |
| seccompiler v0.5.0 | Apache-2.0 OR BSD-3-Clause |
| serde_core v1.0.230 | MIT OR Apache-2.0 |
| serde_json v1.0.157 | MIT OR Apache-2.0 |
| sha1 v0.11.0 | MIT OR Apache-2.0 |
| sha2 v0.11.3 | MIT OR Apache-2.0 |
| simd-adler32 v0.3.10 | MIT |
| smoltcp v0.14.0 | 0BSD |
| stable_deref_trait v1.2.1 | MIT OR Apache-2.0 |
| syn v3.0.10 | MIT OR Apache-2.0 |
| thiserror v2.0.21 | MIT OR Apache-2.0 |
| thiserror-impl v2.0.21 | MIT OR Apache-2.0 |
| tungstenite v0.30.0 | MIT OR Apache-2.0 |
| typenum v1.20.1 | MIT OR Apache-2.0 |
| unicode-ident v1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| zmij v1.0.23 | MIT |

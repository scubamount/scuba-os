# Contribute

1. Open an issue before a large change, so that nobody does work that cannot be merged.
2. [Build and test](#build-and-test) your change. `npm run typecheck && npm run test:unit` is the fast check. CI runs the rest.
3. Add a test that fails without your change.
4. Keep the size budgets. `node tools/scripts/check-size.ts` checks them.

**The guest image is reproducible.** If you change something in `guest/`, build the image and commit the new hashes in `guest/images.lock`. CI builds the image again and compares each byte.

**Numbers come from a measurement.** `npm run bench -- --write` writes `docs/BENCHMARKS.md`. The website and the README take their numbers from there.

**The desktop pictures come from the live machine.** To take new captures, run `npm run site:capture`, `npm run site` and `npm run site:pictures` in that order. They need `cwebp`, `img2webp`, `ffmpeg` and Chromium. You don't need to take pictures to build or test the site.

**The website uses the same browser SDK as the standalone computer.** Run `npm run build` after changing `web/`, then `npm run site`. The site build combines the current SDK, workers and guest with the finished presentation in `site/showcase/`. The earlier scene scripts and styles in `site/` do not drive this presentation. The two fonts come from npm.

The Scuba Labs signs, covers and presentation come ready to display. `site/brand/flame-carbon.json` records checksums of the finished files. `node --test tests/unit/mark.test.ts` checks those files and compares the computer page's mark and colours with the website.
Record a decision that others will ask about in `docs/adr/`.

Contributions are under the [Apache License 2.0](LICENSE), like the project. Changes in `guest/patches/` have the license of the program that they change.

## Build and test

You need Docker, Node 26, Rust 1.89 or later, a C++23 compiler (Clang), curl and git.

| Command | What it does |
|---|---|
| `npm ci` | Installs the build and test tools |
| `tools/build.sh` | Builds the toolchain image, core, kernel, guest images and page |
| `npm run build:native` | Builds the `scuba` program |
| `npm run dev` | Serves the page at http://localhost:8080 |
| `npm run site && npm run site:serve` | Builds the website in `site/` and serves it |
| `node tools/scripts/check-size.ts` | Compares every part with its size budget |
| `npm run typecheck && npm run test:unit` | Fast checks |
| `npm run test:boot` | Boots machines in Node: shell, desktop, snapshots |
| `npm run test:native` | Tests `scuba`, its OS sandbox and the MCP server with the official clients |
| `npm run test:e2e` | Drives the page in Chromium, Firefox and WebKit. Install them once: `PLAYWRIGHT_BROWSERS_PATH=build/browsers npx playwright install` |
| `docker run --rm -v "$PWD":/w scuba-os-toolchain:dev bash -c '/w/emulator/build.sh asan && /w/build/core/asan-hostile'` | Attacks the core from a hostile guest |
| `npm run bench` | Measures. Results are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md) |
| `node tools/scripts/climb.ts`, `node tools/scripts/score.ts` | A hill climb and a comparison of agents. They need `claude`, signed in, and it costs a little. Results are in [docs/experiments.md](docs/experiments.md) |

## Folders

| Folder | Contents |
|---|---|
| `emulator/` | The machine: CPU, MMU, devices. C++23, no dependencies except SoftFloat |
| `guest/` | Kernel configuration, patches, desktop files, guest daemon |
| `web/` | SDK, workers and page. TypeScript, no framework |
| `site/` | The website, with a live machine on it |
| `native/` | The `scuba` program. Rust |
| `tools/`, `tests/`, `docs/` | Build scripts, tests, design records |

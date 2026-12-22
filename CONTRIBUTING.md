# Contribute

1. Open an issue before a large change, so that nobody does work that cannot be merged.
2. Build and test as the [README](README.md#build-and-test) says. `npm run typecheck && npm run test:unit` is the fast check. CI runs the rest.
3. Add a test that fails without your change.
4. Keep the size budgets. `node tools/scripts/check-size.ts` checks them.

**The guest image is reproducible.** If you change something in `guest/`, build the image and commit the new hashes in `guest/images.lock`. CI builds the image again and compares each byte.

**Numbers come from a measurement.** `npm run bench -- --write` writes `docs/BENCHMARKS.md`. The website and the README take their numbers from there.

**Pictures come from the live machine.** `npm run site:capture`, `npm run site` and `npm run site:pictures` make all of them again. They need `cwebp`, `ffmpeg` and Chromium.

Record a decision that others will ask about in `docs/adr/`.

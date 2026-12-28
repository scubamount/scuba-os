# Deploy

`dist/` is a complete site of static files. It needs no server code. Any host works if it can send the headers below.

## What the host must do

1. **Send COOP and COEP.** The machine uses `SharedArrayBuffer`. A browser gives it only to a page with these two headers. Without them, the page shows an error that names them.
2. **Use HTTPS.** `localhost` is the only exception.
3. **Answer `Range` requests** for `images/*.scz`. Without them the page still works, but it downloads the whole root image once, about 8 MB, before the desktop starts.
4. **Not change the files.** The page checks the SHA-256 of each image chunk. `.scz` and `.zst` files are compressed already.
5. **Cache by name.** Files with a hash in the name never change. `index.html`, `app/scuba.js` and `images/manifest.json` must be checked on each visit.

`dist/_headers` holds the exact values. The local server, `scuba serve`, reads the same file, so tests run with the headers that you deploy.

| Header | Why |
|---|---|
| `Cross-Origin-Opener-Policy: same-origin` | Turns on `SharedArrayBuffer`, with the next one |
| `Cross-Origin-Embedder-Policy: require-corp` | Turns on `SharedArrayBuffer` |
| `Cross-Origin-Resource-Policy: same-origin` | Other sites cannot load the files |
| `Content-Security-Policy` | The page can load code only from its own origin, and connect only to its own origin |
| `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` | Hardening |

Use an origin that holds nothing else of value. `SharedArrayBuffer` gives precise timers, which help side-channel attacks between pages of one origin.

## Hosts

Only `scuba serve` and Cloudflare Pages were tested. The other settings follow the documentation of each host. After you deploy, run the check at the end of this page.

### Cloudflare Pages

The website, with the desktop at `/computer/`:

```bash
npx wrangler login
npx wrangler pages project create <project> --production-branch main --force
SITE_URL=https://<project>.pages.dev/ npm run site
npx wrangler pages deploy dist-site --project-name <project> --branch main
```

Create the project once. Without `--force`, `wrangler` 4.177 tries to make a Worker instead, and stops with an error. https://scubaos.pages.dev/ is made this way. On 2026-12-22 Cloudflare Pages ignored `Range` for the disk image, so the page downloads the whole image once, 7.7 MB.

Whoever serves the guest also gives its source. If the release is not public, put `scuba-os-<version>-source.tar` on the site too. A file on Cloudflare Pages can have 25 MiB at most, so split it.

For the desktop alone, upload `dist/`. Cloudflare reads the `_headers` file of the folder. `! Cache-Control` in it removes the value of an earlier rule before the new one is set.

Netlify also reads a file with this name, but `!` is Cloudflare syntax. Delete those lines there, and check the headers of each file type.

### nginx

```nginx
server {
  listen 443 ssl;
  root /srv/scuba-os/dist;
  include mime.types;
  types { application/wasm wasm; }

  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
  add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)" always;
  add_header Cache-Control $scuba_cache always;
}
# In the http block. A location with its own add_header would lose all headers above, so a map sets the one that changes.
map $uri $scuba_cache {
  default no-cache;
  "~^/(app|images)/[^/]*-[0-9a-f]+\." "public, max-age=31536000, immutable";
}
```

### Amazon S3 with CloudFront

Keep the bucket private and use origin access control. Set the headers in a response headers policy. Set `Cache-Control` as object metadata when you upload. S3 answers `Range`.

### GitHub Pages

It cannot send COOP and COEP, so the machine does not start there.

## Network for guests

A machine has no network device unless you ask for one. To allow some hosts, run the server that is built into `scuba`:

```bash
scuba serve --listen 127.0.0.1:8080 --allow example.com --allow '*.example.org:443'
```

Then open the page with `?proxy=/net`. Frames go over a WebSocket to the server, which opens the real connections.

- `--allow host` means ports 80 and 443. `*.example.com` means every name below it. `*` means every public host.
- Private and local addresses are blocked, even if an allowed name resolves to one. Only a rule with that exact host and port opens one.
- The server writes a line to stderr for each connection that it blocks. It does not log allowed connections.

**Before you put `/net` on the internet:**

- `/net` checks the `Origin` header. That stops other web pages. It does not stop a program, because a program can send any `Origin`. Put a login in front of the server.
- With `--allow '*'`, anyone who can reach `/net` can use your address for their traffic. Do not combine it with a public server.
- `scuba serve` speaks plain HTTP. Put a TLS proxy in front of it, and keep the default listen address, `127.0.0.1`.
- On any address other than localhost, start the server with `--origin https://page.example.com`, the origin of the page. Without it, `/net` refuses the page.
- If the page is on a different origin from `/net`, also add `wss://` and the server's host to `connect-src`.

## Check a deployment

```bash
curl -sI https://sandbox.example.com/ | grep -iE 'cross-origin|content-security|cache-control'
curl -s -o /dev/null -w '%{http_code}\n' -H 'Range: bytes=0-99' "https://sandbox.example.com/images/$(curl -s https://sandbox.example.com/images/manifest.json | grep -oE 'root-[0-9a-f]+\.json' | xargs -I{} curl -s https://sandbox.example.com/images/{} | grep -oE 'root-[0-9a-f]+\.scz')"
```

The first command must show the two COOP and COEP lines. The second prints `206` when the host answers `Range` requests. With `200`, the page works, and downloads the whole root image first. Then open the page. **Details** shows how much of the disk the page has asked for.

## The website

`npm run site` makes `dist-site/`: the website of the project, with the desktop at `/computer/`. It is also a folder of static files, and it needs the same headers. Use the `_headers` file in that folder, because the website also loads fonts and a web manifest from its own origin. `npm run site:serve` shows it at http://localhost:8080.

Upload the new hashed files first and the `index.html` files last. Keep the old hashed files for a day, because open pages still ask for them.

## Make a release

1. Set the version in `package.json` and `native/Cargo.toml`. Commit, push, and wait until all CI jobs pass.
2. Download the `scuba-macos-15` and `scuba-ubuntu-24.04` artifacts of that run. They are the files that CI tested, with the guest and the page inside. Do not release a binary from your own computer: it contains the paths of your home folder.
3. `node tools/scripts/source-bundle.ts` collects the source of the GPL and LGPL programs in the guest. A release without it breaks their licenses.
4. Download the `dist` artifact of the same run, put it in place of `dist/`, and run `npm run site`. A `dist/` that you build is not the same: the list of disk chunks to load early is measured in each build, and can differ by a chunk. If you know the address of the published site, put `SITE_URL=https://<address>/` before the last command. Without it both pages use relative preview URLs, which some services ignore.
5. `tools/scripts/package-release.sh <Darwin-arm64 binary> <Linux-x86_64 binary>` puts everything in `release/`, with `SHA256SUMS`. It stops when a file is for another system or another commit, is not complete, or has the name of a user in it.
6. Unpack each archive on its own system and run `./scuba run uname -a` in an empty folder.
7. Write what changed in `release/NOTES.md`. Then, with the version in `V`: `(cd release && gh release create v$V --notes-file NOTES.md SHA256SUMS scuba-Darwin-arm64.tar.gz scuba-Linux-x86_64.tar.gz scuba-os-$V-site.tar.gz scuba-os-$V-source.tar)`

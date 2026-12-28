/** node tests/bench/measure-web.ts node|chromium|firefox|webkit|lockstep [pairs] [shell|desktop|sha]. Run after packing images. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { crc32 } from 'node:zlib';
import { build } from 'esbuild';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { withWriter } from '../../tools/scripts/web-writer.ts';
import { prepare, type Sample, type Work } from './web-blocks.ts';
declare global { interface Window { measure: (work: Work, mode: number, block?: boolean) => Promise<Sample> } }
const host = process.argv[2] ?? 'node', proof = host === 'lockstep', pairs = proof ? 1 : Number(process.argv[3] ?? 7);
const workloads = (['shell', 'desktop', 'sha'] as const).filter(w => !process.argv[4] || w === process.argv[4]);
assert.ok(workloads.length && Number.isSafeInteger(pairs) && pairs > 0, 'expected a positive pair count and shell, desktop or sha');
const root = new URL('../../', import.meta.url), images = new URL('dist/images/', root);
const current = readFileSync(process.env.WASM_CORE ?? new URL('build/core/core-switch.wasm', root));
const old = process.env.WASM_BASE ? readFileSync(process.env.WASM_BASE) : current, jit = withWriter(current);
const asset = (n: string) => n === 'old.wasm' ? old : n === 'new.wasm' ? jit : readFileSync(new URL(n, images));
let browser: Browser | undefined;
try {
  let sample: Window['measure'];
  const engine = { chromium, firefox, webkit }[host];
  if (engine) {
    const script = await build({
      stdin: {
        contents: `
      import { prepare } from './tests/bench/web-blocks.ts';
      import { concat } from './web/src/agent.ts';
      const run = prepare(async name => new Uint8Array(await (await fetch('/' + name)).arrayBuffer()));
      // WebKit checks the page policy even when instantiating an already compiled core.
      function forbidCompilation() {
        const policy = document.createElement('meta');
        policy.httpEquiv = 'Content-Security-Policy';
        policy.content = "script-src 'self'";
        document.head.append(policy);
        try { new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); }
        catch (e) { if (e instanceof WebAssembly.CompileError || e instanceof EvalError) return; throw e; }
        throw Error('the page did not block new Wasm modules');
      }
      window.measure = async (work, mode, block) => (await run)(work, mode, async parts => {
        const hash = await crypto.subtle.digest('SHA-256', concat(parts));
        return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
      }, false, block ? forbidCompilation : undefined);`, resolveDir: process.cwd()
      }, bundle: true, write: false
    });
    browser = await engine.launch({
      executablePath: process.env.BROWSER,
      args: engine === chromium ? ['--mute-audio'] : [],
      firefoxUserPrefs: engine === firefox ? { 'media.volume_scale': '0.0' } : undefined,
    });
    const page = await browser.newPage();
    await page.route('http://localhost/**', route => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (!path) return route.fulfill({
        contentType: 'text/html', body: '<!doctype html>', headers: {
          'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
        }
      });
      if (!/^[a-z0-9.-]+$/.test(path)) return route.abort();
      return route.fulfill({ body: asset(path) });
    });
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: script.outputFiles[0]!.text });
    sample = (work, mode, block) => page.evaluate(([w, m, b]) => window.measure(w, m, b), [work, mode, block] as const);
  } else {
    assert.ok(host === 'node' || proof, 'expected node, chromium, firefox, webkit or lockstep');
    const run = await prepare(async name => asset(name));
    sample = (work, mode) => run(work, mode, async parts => {
      if (proof) {
        let sum = 0; for (const b of parts) sum = crc32(b, sum);
        return sum.toString(16);
      }
      const h = createHash('sha256'); for (const b of parts) h.update(b); return h.digest('hex');
    }, proof);
  }
  const report = { host, version: browser?.version() ?? process.version, load: [loadavg()[0]], workloads: {} as Record<string, unknown> };
  let shell: Sample['result'] | undefined;
  for (const work of workloads) {
    const rows: Omit<Sample, 'result'>[][] = [], warmup = []; let expected: Sample['result'] | undefined;
    for (let i = proof ? 0 : -1; i < pairs; i++) {
      const pair = [];
      for (const mode of proof ? [0, 1, 2, 3] : i % 2 ? [1, 0] : [0, 1]) {
        const { result, ...times } = await sample(work, mode);
        assert.equal(times.entered > 0, mode > (work === 'desktop' ? 1 : 0), `compiled entry in ${work}, mode ${mode}`);
        if (expected) assert.deepEqual(result, expected, `different guest in ${work}, pair ${i}`);
        expected = result; pair[mode] = times;
      }
      if (i < 0) warmup.push(...pair); else rows.push(pair);
    }
    const median = (key: 'boot' | 'work' | 'total') => rows[0]!.map((_, m) => rows.map(p => p[m]![key]).sort((a, b) => a - b)[Math.floor(pairs / 2)]);
    const medians = { boot: median('boot'), work: median('work'), total: median('total') };
    if (work === 'shell') shell = expected;
    report.workloads[work] = { expected, warmup, rows, medians }; report.load.push(loadavg()[0]);
    console.log(host, work, report.load.at(-1), medians, expected!.count, expected!.instructions, expected!.hash, rows[0]!.slice(1).map(r => [r.compiled, r.entered]));
    writeFileSync(new URL(`build/web-${host}.json`, root), JSON.stringify(report, null, 2) + '\n');
  }
  if (shell && browser) {
    const fallback = await sample('shell', 1, true);
    assert.equal(fallback.entered, 0);
    assert.deepEqual(fallback.result, shell, 'different guest when the page refused compilation');
    console.log(host, 'the shell matched with compilation forbidden');
  }
} finally { await browser?.close(); }

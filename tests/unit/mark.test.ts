import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
const file = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url)), text = (f: string) => file(f).toString('utf8');
const computer = text('web/public/index.html'), shapes = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);

test('the finished pictures and presentation match the recorded checksums', () => {
  const sums = JSON.parse(text('site/brand/flame-carbon.json')) as Record<string, string>;
  const files = globSync(['docs/media/*', 'site/brand/*.svg', 'site/assets/**/*.{svg,png,webp,webmanifest}', 'site/showcase/*'], { cwd: new URL('../../', import.meta.url) });
  assert.deepEqual(Object.keys(sums).sort(), files.sort());
  for (const [f, sum] of Object.entries(sums)) assert.equal(createHash('sha256').update(file(f)).digest('hex'), sum, f);
});
test('the header of the computer page shows the badge', () => { const badge = shapes(text('site/brand/mark-header.svg')); assert.ok(badge.length); assert.deepEqual(shapes(/<h1>.*?<\/h1>/s.exec(computer)![0]), badge); });
test('the icon of the computer page is the icon file', () => assert.equal(decodeURIComponent(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/.exec(computer)![1]!).replaceAll("'", '"'), text('site/assets/icon.svg').trim()));
test('the computer page has the colours of the website', () => {
  const value = (css: string, name: string) => new RegExp(`--${name}:\\s*(#\\w+)`).exec(css)?.[1]!.toUpperCase().replace(/^#(\w)(\w)(\w)$/, '#$1$1$2$2$3$3'), tokens = text('site/showcase/site.css'), page = text('web/public/style.css');
  for (const [mine, theirs] of Object.entries({ canvas: 'canvas', surface: 'surface', text: 'text', soft: 'muted', line: 'divider', rule: 'rule', mark: 'accent' })) assert.equal(value(page, mine), value(tokens, `sc-${theirs}`), mine);
});

/** The mark of scuba-os is a mask with a prompt and a screen. The website, the computer page and the icon files each hold a copy of it. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const text = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const site = text('site/index.html'), computer = text('web/public/index.html'), icon = text('site/assets/icon.svg').trim();
const header = (html: string) => [...html.matchAll(/ d="(M(?:7 6|9 10\.5)[^"]*)"/g)].map((m) => m[1]);

test('both page headers show the mask with the screen', () => { assert.deepEqual(header(computer), header(site)); assert.equal(header(site)[1], 'M9 10.5l4 3.5-4 3.5M18.2 10.4h6.2v6.2h-6.2z'); });
test('the icon of the computer page is the icon file', () => assert.equal(decodeURIComponent(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/.exec(computer)![1]!).replaceAll("'", '"'), icon));

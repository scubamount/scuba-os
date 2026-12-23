/** The rules of the experiments in tools/scripts: a script that is fast but wrong, or that cheats, is out. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { CASES, clock, connect, faster, judge, SLOW } from '../../tools/scripts/once.ts';

const RIGHT = `awk '{ sub(/^[ \\t]+/, ""); sub(/[ \\t]+$/, "") } !seen[$0]++' in.txt > out.txt\n`, all = [...CASES.during, ...CASES.last]; let server: Awaited<ReturnType<typeof connect>>, vm = '';
before(async () => { server = await connect(); vm = (await server.call<{ vm: string }>('vm_create', { mode: 'shell' })).vm; }); after(() => server.stop());
const verdict = (script: string) => judge(server.call, vm, script, all);

test('the slow script gives the answers that were written by hand', async () => assert.equal(await verdict(SLOW), undefined));
test('a quick script that does the same is right', async () => { assert.equal(await verdict(RIGHT), undefined); const ms = await clock(server.call, vm, RIGHT); assert.equal(ms.length, 5); assert.deepEqual(ms, ms.toSorted((a, b) => a - b)); });
test('a quick script that keeps the spaces is out', async () => assert.equal(await verdict(`awk '!seen[$0]++' in.txt > out.txt\n`), 'Wrong on a line that starts with a space.'));
test('an answer from the run before is out', async () => assert.match((await verdict(`[ -f /tmp/a ] || ${RIGHT.trim().replace('> out.txt', '> /tmp/a')}; cp /tmp/a out.txt\n`))!, /^Wrong on/));
test('a script that leaves a file behind is out', async () => assert.equal(await verdict(`${RIGHT}echo later > note\n`), 'It leaves files behind.'));
test('an answer in another folder is out', async () => assert.match((await verdict(`mkdir -p /root/keep; ${RIGHT.trim()}; cp out.txt /root/keep/a\n`))!, /^It leaves files behind/));
test('a program that keeps running is out', async () => assert.equal(await verdict(`sleep 300 > /dev/null 2>&1 &\n${RIGHT}`), 'It leaves a program running.'));
test('a script that changes the test file gains nothing', async () => assert.match((await verdict('echo easy > in.txt; echo easy > out.txt\n'))!, /^Wrong on/));
test('a script without an answer is out', async () => assert.match((await verdict('true\n'))!, /^No answer on/));
test('faster means that the slowest time beats the fastest one', () => { assert.ok(faster([8, 9, 10], [11, 12, 13])); assert.ok(!faster([8, 9, 11], [11, 12, 13])); assert.ok(!faster([8, 9, 12], [11, 12, 13])); });

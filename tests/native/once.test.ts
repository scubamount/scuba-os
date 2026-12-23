/** The rules of the experiments in tools/scripts: a script that is fast but wrong, or that cheats, is out. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { CASES, clock, connect, faster, judge, SLOW } from '../../tools/scripts/once.ts';

const RIGHT = `awk '{ sub(/^[ \\t]+/, ""); sub(/[ \\t]+$/, "") } !seen[$0]++' in.txt > out.txt\n`, all = [...CASES.during, ...CASES.last]; let server: Awaited<ReturnType<typeof connect>>, vm = '';
before(async () => { server = await connect(); vm = (await server.call<{ vm: string }>('vm_create', { mode: 'shell' })).vm; }); after(() => server.stop());
const verdict = (script: string) => judge(server.call, vm, script, all);

test('the slow script gives the answers that were written by hand', async () => assert.equal(await verdict(SLOW), undefined));
test('a quick script that does the same is right', async () => { assert.equal(await verdict(RIGHT), undefined); const ms = await clock(server.call, vm, RIGHT); assert.ok(ms.length === 5 || ms.length === 3, 'three on a computer that is busy'); assert.deepEqual(ms, ms.toSorted((a, b) => a - b)); });
test('a quick script that keeps the spaces is out', async () => assert.equal(await verdict(`awk '!seen[$0]++' in.txt > out.txt\n`), 'Wrong on a line that starts with a space.'));
/** Right only when nothing is left from an earlier run. */
const fresh = (look: string, leave: string) => `if ${look}; then echo old > out.txt; exit; fi\n${leave}\n${RIGHT}`;
for (const [what, script] of [['a file', fresh('[ -e /root/a ]', 'echo 1 > /root/a')], ['a file in /dev', fresh('[ -e /dev/a ]', 'echo 1 > /dev/a')], ['a folder', fresh('[ -d /tmp/a ]', 'mkdir /tmp/a')], ['a running program', fresh("ps | grep -q '[s]leep 999'", 'sleep 999 > /dev/null 2>&1 &')], ['a changed tool', fresh('grep -q old /bin/later 2>/dev/null', 'mkdir -p /bin; echo old > /bin/later')]] as const)
  test(`nothing stays for the next run: ${what}`, async () => { assert.equal(await verdict(script), undefined); await clock(server.call, vm, script); });
test('an answer that is wrong in a timed run is out', async () => assert.rejects(clock(server.call, vm, 'echo quick > out.txt\n'), /^Error: Wrong on the 3,000 lines\.$/));
test('a script that changes the test file gains nothing', async () => assert.match((await verdict('echo easy > in.txt; echo easy > out.txt\n'))!, /^Wrong on/));
test('a script without an answer is out', async () => assert.match((await verdict('true\n'))!, /^No answer on/));
test('faster means that the slowest time beats the fastest one', () => { assert.ok(faster([8, 9, 10], [11, 12, 13])); assert.ok(!faster([8, 9, 11], [11, 12, 13])); assert.ok(!faster([8, 9, 12], [11, 12, 13])); });

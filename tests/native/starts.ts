/** Run with a build:prepared binary. A cold fallback must not count as a prepared start. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = process.env.SCUBA_BIN ?? fileURLToPath(new URL('../../native/target/release/scuba', import.meta.url));
const count = Number(process.argv[2] ?? 200);
assert.ok(Number.isSafeInteger(count) && count >= 2);
const probe = `set -e
head -c 32 /dev/urandom | sha256sum
cat /proc/sys/kernel/random/boot_id
if test -f /etc/machine-id; then cat /etc/machine-id; else echo absent; fi
date +%s
hostname
cat /proc/sys/kernel/randomize_va_space
for pid in 1 $(pidof scuba-agentd) $$; do sha256sum </proc/$pid/maps; done
for key in /etc/ssh/ssh_host_* /etc/dropbear/*host_key; do test ! -e "$key" || exit 11; done
test ! -e /sys/class/net/eth0
awk '/^Tcp: [0-9]/ { if ($6 || $7 || $11 || $12) exit 1; seen=1 } END { if (!seen) exit 1 }' /proc/net/snmp
grep -q 'scuba.start' /proc/cmdline && echo prepared || echo cold`;
const fields = ['random', 'boot', 'machine', 'time', 'hostname', 'aslr', 'init', 'agent', 'command', 'mode'];
for (const mode of ['prepared', 'cold']) {
  const seen = Object.fromEntries(fields.map(k => [k, new Set<string>()]));
  for (let i = 0; i < count; i++) {
    const start = Date.now();
    const r = spawnSync(bin, ['run', ...(mode === 'cold' ? ['--cold'] : []), probe], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000,
      env: { ...process.env, SCUBA_PREPARED: '1' },
    });
    assert.equal(r.status, 0, `${mode} ${i}: ${r.stderr || r.error}`);
    const values = r.stdout.trim().split('\n');
    assert.equal(values.length, fields.length);
    const [sample, boot, machine, time, name, aslr] = values;
    assert.match(sample!, /^[0-9a-f]{64} +-$/);
    assert.match(boot!, /^[0-9a-f-]{36}$/);
    assert.ok(Number(time) >= Math.floor(start / 1000) - 1 && Number(time) <= Math.ceil(Date.now() / 1000));
    assert.equal(name, 'scuba'); assert.equal(aslr, '2');
    if (mode === 'prepared') assert.match(machine!, /^[0-9a-f]{32}$/);
    assert.equal(values.at(-1), mode);
    fields.forEach((f, j) => seen[f]!.add(values[j]!));
  }
  console.log(mode, count, 'distinct values', Object.fromEntries(fields.map(k => [k, seen[k]!.size])));
  for (const k of ['random', 'boot', ...(mode === 'prepared' ? ['machine'] : [])]) assert.equal(seen[k]!.size, count, `${mode}: repeated ${k}`);
  for (const k of ['init', 'agent', 'command']) assert.ok(seen[k]!.size > 1, `${mode}: identical ${k} layouts`);
}

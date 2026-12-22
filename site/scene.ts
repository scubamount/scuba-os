/** The desktop that the site shows. The capture script and the page both build it, so the picture and the live machine match. */
import type { WindowInfo } from '../web/src/machine.ts';
import type { Sandbox } from '../web/src/sandbox.ts';
export const SIZE = { width: 960, height: 640 };
const NOTE = `# A small sum
# Run it:  awk -f total.awk shop.txt

{ sum += $2 }
END { print "total", sum }
`;
const quiet = { quietMs: 120, timeoutMs: 4000 };
async function opened(vm: Sandbox, title: RegExp, start: () => Promise<unknown>): Promise<WindowInfo> {
  await start(); for (let i = 0; i < 80; i++) { const w = (await vm.windows()).find((x) => title.test(x.title)); if (w) { await vm.waitForIdle(quiet); return w; } await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`no window ${title}`);
}
/** Moves a window by its title bar. The bar is above the place that the window reports. */
const place = async (vm: Sandbox, w: WindowInfo, x: number, y: number) => { await vm.drag({ x: w.x + 160, y: w.y - 12 }, { x: x + 160, y: y - 12 }); await vm.waitForIdle(quiet); };
export async function line(vm: Sandbox, text: string): Promise<void> { await vm.type(`${text}\n`); await vm.waitForIdle(quiet); }
/** Files, an editor and a terminal, each where it can be read. The programs start one after the other, so the order on the screen is certain. */
export async function compose(vm: Sandbox): Promise<void> {
  const run = (program: string) => () => vm.exec(`DISPLAY=:0 setsid ${program} > /dev/null 2>&1 &`, { cwd: '/root' });
  await vm.exec(`mkdir -p Projects Pictures; printf 'tea 3\\nrice 4\\nfish 9\\n' > shop.txt; printf 'echo hello from riscv64\\n' > hello.sh; sed -i 's/^width=.*/width=610/; s/^height=.*/height=360/' .config/xfe/xferc; sed -i 's/^width=.*/width=500/; s/^height=.*/height=300/' .config/xfe/xfwrc`, { cwd: '/root' }); await vm.writeFile('/root/total.awk', NOTE);
  await place(vm, await opened(vm, /Xfe/, run('xfe')), 28, 46);
  await place(vm, await opened(vm, /total/, run('xfw /root/total.awk')), 432, 172);
  await place(vm, await opened(vm, /^st$/, run('st -g 58x12')), 64, 400);
  for (const t of ['uname -srm', 'awk -f total.awk shop.txt']) await line(vm, t);
}

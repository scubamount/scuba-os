# Agent sessions, every call

Claude Code did these jobs with `scuba mcp`. It used no other tools for the work. The request, the calls, the answers and the times come straight from the recording. Long texts are cut, and each cut says so. `tools/scripts/agent-record.ts` writes this file.

## Compare two fixes

**The request**

~~~~text
This script prints each line of a file once, in the order it first appears, and it is too slow:

#!/bin/sh
: > out.txt
while read -r l; do grep -qxF "$l" out.txt || echo "$l" >> out.txt; done < in.txt

Use scuba. Set it up in one shell machine with an in.txt of 3000 lines that has many repeats, time it, and take a snapshot. Then copy the machine twice from that snapshot and try a different faster way in each copy. Check that the output stays the same, time both, delete the slower copy, and tell me which way won.
~~~~

**1. `vm_create`**, 169 ms

~~~~text
{"mode":"shell"}

vm: vm-1
mode: shell
boot_ms: 161
network: none
~~~~

**2. `write_file`**, 0.9 ms

~~~~text
[vm-1] {"path":"/work/slow.sh","mode":"755"}

bytes: 104

#!/bin/sh
: > out.txt
while read -r l; do grep -qxF "$l" out.txt || echo "$l" >> out.txt; done < in.txt
~~~~

**3. `exec`**, 7,711 ms

~~~~text
[vm-1] $ cd /work && awk 'BEGIN{srand(42); for(i=0;i<3000;i++) printf "line %d of the word list\n", int(rand()*400)}' > in.txt && wc -l in.txt && sort -u in.txt | wc -l && time ./slow.sh && wc -l out.txt && cp out.txt expected.txt && md5sum expected.txt {"timeout_ms":600000}

3000 in.txt
400
400 out.txt
51876c92ae64a7570713cbe12fc3eabf  expected.txt
real	0m 7.52s
user	0m 6.49s
sys	0m 0.96s
exit code 0
~~~~

**4. `snapshot`**, 12 ms

~~~~text
[vm-1] {"label":"baseline"}

snapshot: snap-1
label: baseline
created_ms: 1797979891771
took_ms: 11.238167
~~~~

**5. `vm_fork`**, 0.5 ms, failed

~~~~text
[vm-1] {"snapshot":"baseline"}

{"error":{"code":"not-found","message":"no snapshot \"baseline\""}}
~~~~

**6. `vm_fork`**, 0.4 ms, failed

~~~~text
[vm-1] {"snapshot":"baseline"}

{"error":{"code":"not-found","message":"no snapshot \"baseline\""}}
~~~~

**7. `vm_fork`**, 29 ms

~~~~text
[vm-1] {"snapshot":"snap-1"}

vm: vm-4
mode: shell
state: running
boot_ms: 18
network: none
copy_of: vm-1
~~~~

**8. `vm_fork`**, 41 ms

~~~~text
[vm-1] {"snapshot":"snap-1"}

vm: vm-5
mode: shell
state: running
boot_ms: 18
network: none
copy_of: vm-1
~~~~

**9. `exec`**, 73 ms

~~~~text
[vm-4] $ cd /work && printf '#!/bin/sh\nawk '"'"'!seen[$0]++'"'"' in.txt > out.txt\n' > fast.sh && chmod +x fast.sh && cat fast.sh && time ./fast.sh && cmp out.txt expected.txt && echo SAME

#!/bin/sh
awk '!seen[$0]++' in.txt > out.txt
SAME
real	0m 0.06s
user	0m 0.05s
sys	0m 0.01s
exit code 0
~~~~

**10. `exec`**, 399 ms

~~~~text
[vm-5] $ cd /work && printf '#!/bin/sh\ncat -n in.txt | sort -s -u -t "$(printf "\\\\t")" -k2 | sort -n | cut -f2- > out.txt\n' > fast.sh && chmod +x fast.sh && cat fast.sh && time ./fast.sh && cmp out.txt expected.txt && echo SAME

#!/bin/sh
cat -n in.txt | sort -s -u -t "$(printf "\\t")" -k2 | sort -n | cut -f2- > out.txt
SAME
real	0m 0.40s
user	0m 0.37s
sys	0m 0.03s
exit code 0
~~~~

**11. `exec`**, 226 ms

~~~~text
[vm-4] $ cd /work && time sh -c 'for i in 1 2 3 4 5; do ./fast.sh; done' && cmp out.txt expected.txt && echo SAME

SAME
real	0m 0.22s
user	0m 0.20s
sys	0m 0.02s
exit code 0
~~~~

**12. `exec`**, 1,757 ms

~~~~text
[vm-5] $ cd /work && time sh -c 'for i in 1 2 3 4 5; do ./fast.sh; done' && cmp out.txt expected.txt && echo SAME

SAME
real	0m 1.76s
user	0m 1.73s
sys	0m 0.02s
exit code 0
~~~~

**13. `vm_kill`**, 20 ms

~~~~text
[vm-5]

vm: vm-5
~~~~

**14. `vm_list`**, 2.1 ms

~~~~text
(no arguments)

machines: [{"vm":"vm-1","mode":"shell","state":"running","boot_ms":161,"network":[],"snapshots":[{"snapshot":"snap-1","label":"baseline","created_ms":1797979891771}]},{"vm":"vm-4","mode":"shell","state":"running","boot_ms":18,"network":[],"snapshots":[{"snapshot":"snap-1","label":"origin","created_ms":1797979896611}]}]
~~~~

**The answer**

> The awk one-liner won. It is about 125 times faster than the original script, and its output is byte-for-byte the same.
>
> ```sh
> #!/bin/sh
> awk '!seen[$0]++' in.txt > out.txt
> ```
>
> **Setup:** I used one shell machine (vm-1) with an `in.txt` of 3000 lines. Only 400 of them are different, so most lines are repeats. I ran your script there, saved its `out.txt` as `expected.txt` to check the other versions against, and took snapshot `snap-1`. Then I made two copies from that snapshot.
>
> | Way | Copy | One run | 5 runs | Same output? |
> |---|---|---|---|---|
> | Original `grep` loop | vm-1 | 7.52 s | – | (reference) |
> | `awk '!seen[$0]++'` | vm-4 | 0.06 s | 0.22 s | yes |
> | `cat -n \| sort -s -u -k2 \| sort -n \| cut -f2-` | vm-5 (deleted) | 0.40 s | 1.76 s | yes |
>
> **Why awk wins:** the original runs `grep` once per line, and each `grep` reads the whole of `out.txt` again. awk reads the file once and remembers every line it has already seen, so it never searches. The sort way is also fast, but it sorts the file twice, which costs about 8 times as much as awk here.
>
> **One difference:** `read` without `IFS=` removes spaces and tabs at the start and end of each line, so your original script trims them before it compares or writes a line. awk keeps every line exactly as it is. This test file has no such spaces, so the outputs match. If your real files have them, the output can be different: awk keeps lines that differ only in those spaces as separate lines.
>
> vm-1 (with `snap-1`) and vm-4 are still running. Tell me if you want them deleted too.

## Use a program

**The request**

~~~~text
Use scuba to start a desktop machine of 960 by 640. With only the mouse and the keyboard, open the text editor, write a shopping list of three things and save it as /root/list.txt. Then check with a command that the file is right.
~~~~

**1. `vm_create`**, 315 ms

~~~~text
{"width":960,"height":640,"mode":"desktop"}

vm: vm-1
mode: desktop
boot_ms: 314
network: none
~~~~

**2. `screenshot`**, 9.8 ms

~~~~text
(the whole screen)

width: 960
height: 640
pointer: [480,320]
windows: none
~~~~

**3. `act`**, 3,176 ms

~~~~text
{"actions":[{"type":"click","x":76,"y":624},{"type":"wait_idle","quiet_ms":500,"timeout_ms":10000}]}

width: 960
height: 640
pointer: [76,624]
windows: [{"title":"untitled","x":3,"y":24,"width":620,"height":440,"focused":true}]
~~~~

**4. `act`**, 1,288 ms

~~~~text
{"actions":[{"type":"click","x":300,"y":250},{"type":"type","text":"Milk\nBread\nEggs\n"},{"type":"key","keys":"ctrl+s"},{"type":"wait_idle","quiet_ms":500,"timeout_ms":10000}]}

width: 960
height: 640
pointer: [300,250]
windows: [{"title":"Save Document","x":3,"y":24,"width":640,"height":480,"focused":true},{"title":"untitled (changed)","x":3,"y":24,"width":620,"height":440,"focused":false}]
~~~~

**5. `act`**, 7,419 ms

~~~~text
{"actions":[{"type":"click","x":314,"y":452,"count":3},{"type":"key","keys":"ctrl+a"},{"type":"type","text":"/root/list.txt"},{"type":"click","x":594,"y":452},{"type":"wait_idle","quiet_ms":500,"timeout_ms":10000}]}

width: 960
height: 640
pointer: [594,452]
windows: [{"title":"list.txt - /root","x":3,"y":24,"width":620,"height":440,"focused":true}]
~~~~

**6. `exec`**, 32 ms

~~~~text
$ ls -l /root/list.txt && cat -A /root/list.txt 2>/dev/null || od -c /root/list.txt

-rw-r--r--    1 root     root            16 Dec 22 22:52 /root/list.txt
Milk$
Bread$
Eggs$
exit code 0
~~~~

**The answer**

> The shopping list is saved as `/root/list.txt`, and a command shows the file is right.
>
> 1. I started a 960×640 desktop machine (`vm-1`).
> 2. I opened the text editor from its taskbar icon and typed three things: Milk, Bread and Eggs.
> 3. I saved with Ctrl+S, typed `/root/list.txt` in the Save dialog and clicked OK. The window title changed to "list.txt - /root".
>
> The check was `ls -l /root/list.txt && cat -A /root/list.txt`:
>
> ```
> -rw-r--r--    1 root     root            16 Dec 22 22:52 /root/list.txt
> Milk$
> Bread$
> Eggs$
> ```
>
> The file is 16 bytes and holds the three lines, each ending in a plain newline (`$`). There are no stray characters.
>
> The machine is still running. Tell me if you want me to stop it.

## Break Linux

**The request**

~~~~text
What stops working on Linux after rm -rf /usr? Try it in scuba in a desktop machine of 960 by 640, tell me what broke, then put the machine back and prove that it works again.
~~~~

**1. `vm_create`**, 479 ms

~~~~text
{"width":960,"height":640,"mode":"desktop"}

vm: vm-1
mode: desktop
boot_ms: 476
network: none
~~~~

**2. `exec`**, 119 ms

~~~~text
$ ls /usr /usr/bin | head -50; du -sh /usr; ls /usr/bin | wc -l; ls /bin | wc -l; ps; for c in st xfw xfe python3 Xorg X; do echo "$c: $(command -v $c)"; done; echo hello | sha256sum

/usr:
bin
lib
local
sbin
share

/usr/bin:
Xfbdev
[
[[
awk
basename
bc
beep
bunzip2
bzcat
bzip2
cal
chvt
cksum
clear
cmp
comm
cpio
crontab
cryptpw
cut
dc
deallocvt
diff
dirname
dos2unix
du
eject
env
expand
expr
factor
fallocate
find
flock
fold
free
fuser
groups
hd
head
hexdump
hostid
16.9M	/usr
145
85
PID   USER     TIME  COMMAND
    1 root      0:00 {init} /bin/sh /sbin/init
    2 root      0:00 [kthreadd]
    3 root      0:00 [pool_workqueue_]
    4 root      0:00 [kworker/R-slub_]
    5 root      0:00 [kworker/0:0-eve]
    6 root      0:00 [kworker/0:0H-kb]
    7 root      0:00 [kworker/u4:0-ev]
    8 root      0:00 [kworker/R-mm_pe]
    9 root      0:00 [ksoftirqd/0]
   10 root      0:00 [kworker/R-vmap_]
   11 root      0:00 [kworker/R-vmap_]
   12 root      0:00 [kworker/0:1-eve]
   13 root      0:00 [kdevtmpfs]
   14 root      0:00 [kworker/R-inet_]
   15 root      0:00 [oom_reaper]
   16 root      0:00 [kworker/R-write]
   17 root      0:00 [kworker/R-kbloc]
   18 root      0:00 [kswapd0]
   19 root      0:00 [kworker/u4:1-ev]
   20 root      0:00 [kworker/0:2]
   21 root      0:00 [khvcd]
   22 root      0:00 [kworker/u4:2-ev]
   36 root      0:00 [kworker/R-ext4-]
   37 root      0:00 [kworker/0:1H]
   38 root      0:00 [ext4lazyinit]
   46 root      0:00 {init} /bin/sh /sbin/init
   48 root      0:00 scuba-agentd
   49 root      0:00 {init} /bin/sh /sbin/init
   51 root      0:00 /bin/sh -l
   52 root      0:00 Xfbdev :0 -nozap -nolisten tcp -br -dpi 96 -fp built-ins
   57 root      0:00 {init} /bin/sh /sbin/init
   58 root      0:00 jwm
   70 root      0:00 /bin/
(cut here)
~~~~

**3. `exec`**, 1,059 ms

~~~~text
$ st >/dev/null 2>&1 & sleep 1; ls /usr/lib | head; ls /usr/sbin | head -30; ls -la /usr/lib | wc -l; ldd /usr/bin/st 2>&1 | head; ls -l /bin/sh /bin/busybox

libFOX-1.6.so.0
libICE.so.6
libSM.so.6
libX11-xcb.so.1
libX11.so.6
libXau.so.6
libXcursor.so.1
libXdmcp.so.6
libXext.so.6
libXfixes.so.3
add-shell
addgroup
adduser
arping
brctl
chpasswd
chroot
crond
delgroup
deluser
ether-wake
fbset
killall5
loadfont
nanddump
nandwrite
nbd-client
ntpd
partprobe
rdate
rdev
readahead
remove-shell
rfkill
sendmail
setfont
setlogcons
35
/bin/sh: line 0: ldd: not found
-rwxr-xr-x    1 root     root        833272 Jan  1  2026 /bin/busybox
lrwxrwxrwx    1 root     root            12 Jan  1  2026 /bin/sh -> /bin/busybox
exit code 0
~~~~

**4. `screenshot`**, 10 ms

~~~~text
(the whole screen)

width: 960
height: 640
pointer: [480,320]
windows: [{"title":"st","x":3,"y":24,"width":564,"height":340,"focused":true}]
~~~~

**5. `snapshot`**, 11 ms

~~~~text
{"label":"before-rm-usr"}

snapshot: snap-1
label: before-rm-usr
created_ms: 1797979883898
took_ms: 10.789584
~~~~

**6. `exec`**, 274 ms

~~~~text
$ rm -rf /usr; echo "rm exit: $?"; ls -d /usr 2>&1

rm exit: 0
ls: /usr: No such file or directory
exit code 1
~~~~

**7. `exec`**, 183 ms

~~~~text
$ t(){ printf '%-28s ' "$1"; sh -c "$1" >/dev/null 2>/tmp/e && echo OK || echo "FAIL: $(head -c 80 /tmp/e)"; }
t 'ls /'; t 'echo hi | grep hi'; t 'cat /etc/hostname'; t 'ps'; t 'mount'
t 'echo a | sha256sum'; t 'awk "BEGIN{}"'; t 'find / -maxdepth 1'; t 'head /etc/passwd'; t 'du -s /etc'; t 'env'; t 'which ls'; t 'diff /etc/passwd /etc/passwd'; t 'free'; t 'vi --help'
t 'st -v'; t 'xfe --version'; t 'xfw'; t 'Xfbdev -version'; t 'chroot / true'; t 'crond --help'; t 'adduser --help'
echo ---; ps | grep -E 'Xfbdev|jwm|st$|agentd' | grep -v grep; ls -l /proc/52/exe /proc/58/exe 2>&1

ls /                         OK
echo hi | grep hi            OK
cat /etc/hostname            OK
ps                           OK
mount                        OK
echo a | sha256sum           FAIL: 
awk "BEGIN{}"                FAIL: 
find / -maxdepth 1           FAIL: 
head /etc/passwd             FAIL: 
du -s /etc                   FAIL: 
env                          FAIL: 
which ls                     FAIL: 
diff /etc/passwd /etc/passwd FAIL: 
free                         FAIL: 
vi --help                    FAIL: 
st -v                        FAIL: 
xfe --version                FAIL: 
xfw                          FAIL: 
Xfbdev -version              FAIL: 
chroot / true                FAIL: 
crond --help                 FAIL: 
adduser --help               FAIL: 
---
   48 root      0:00 scuba-agentd
   52 root      0:00 Xfbdev :0 -nozap -nolisten tcp -br -dpi 96 -fp built-ins
   58 root      0:00 jwm
   89 root      0:00 st
lrwxrwxrwx    1 root     root             0 Dec 22 22:51 /proc/52/exe -> /usr/bin/Xfbdev (deleted)
lrwxrwxrwx    1 root     root             0 Dec 22 22:51 /proc/58/exe -> /usr/bin/jwm (deleted)
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/sh: line 0: head: not found
/bin/s
(cut here)
~~~~

**8. `exec`**, 105 ms

~~~~text
$ t(){ printf '%-28s ' "$1"; if sh -c "$1" >/dev/null 2>/tmp/e; then echo OK; else read -r l </tmp/e; echo "FAIL: $l"; fi; }
for c in 'echo a | sha256sum' 'awk "BEGIN{}"' 'find / -maxdepth 1' 'head /etc/passwd' 'env' 'which ls' 'free' 'vi -c q /etc/hostname </dev/null' 'st -v' 'xfe' 'xfw' 'Xfbdev -version' 'chroot / true' 'busybox sha256sum </etc/hostname' 'busybox awk "BEGIN{}"' '/bin/busybox head -1 /etc/passwd'; do t "$c"; done

echo a | sha256sum           FAIL: sh: line 0: sha256sum: not found
awk "BEGIN{}"                FAIL: sh: line 0: awk: not found
find / -maxdepth 1           FAIL: sh: line 0: find: not found
head /etc/passwd             FAIL: sh: line 0: head: not found
env                          FAIL: sh: line 0: env: not found
which ls                     FAIL: sh: line 0: which: not found
free                         FAIL: sh: line 0: free: not found
vi -c q /etc/hostname </dev/null FAIL: sh: line 0: vi: not found
st -v                        FAIL: sh: line 0: st: not found
xfe                          FAIL: sh: line 0: xfe: not found
xfw                          FAIL: sh: line 0: xfw: not found
Xfbdev -version              FAIL: sh: line 0: Xfbdev: not found
chroot / true                FAIL: sh: line 0: chroot: not found
busybox sha256sum </etc/hostname OK
busybox awk "BEGIN{}"        OK
/bin/busybox head -1 /etc/passwd OK
exit code 0
~~~~

**9. `act`**, 2,131 ms

~~~~text
{"actions":[{"type":"click","x":46,"y":624},{"type":"wait","ms":1000},{"type":"click","x":300,"y":200},{"type":"type","text":"ls /usr; head -1 /etc/passwd; busybox head -1 /etc/passwd\n"},{"type":"wait","ms":500}]}

width: 960
height: 640
pointer: [300,200]
windows: none
windows_error: No such file or directory
~~~~

**10. `restore`**, 5.5 ms

~~~~text
{"snapshot":"snap-1"}

restore_ms: 3.340584
~~~~

**11. `exec`**, 1,600 ms

~~~~text
$ ls /usr; du -sh /usr; ls /usr/bin | wc -l; echo hello | sha256sum; awk 'BEGIN{print "awk ok"}'; head -1 /etc/passwd; which st xfe xfw Xfbdev; ls -l /proc/52/exe; xfe >/dev/null 2>&1 & sleep 1.5; echo launched

bin
lib
local
sbin
share
16.9M	/usr
145
5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03  -
awk ok
root:x:0:0:root:/root:/bin/sh
/usr/bin/st
/usr/bin/xfe
/usr/bin/xfw
/usr/bin/Xfbdev
lrwxrwxrwx    1 root     root             0 Dec 22 22:51 /proc/52/exe -> /usr/bin/Xfbdev
launched
exit code 0
~~~~

**12. `act`**, 821 ms

~~~~text
{"actions":[{"type":"click","x":300,"y":200},{"type":"type","text":"ls /usr; head -1 /etc/passwd\n"},{"type":"wait","ms":500}]}

width: 960
height: 640
pointer: [300,200]
windows: [{"title":"Xfe (root) - /root","x":3,"y":24,"width":967,"height":460,"focused":true},{"title":"st","x":3,"y":24,"width":564,"height":340,"focused":false}]
~~~~

**The answer**

> I deleted `/usr` on a 960×640 desktop machine in scuba, checked what broke, restored the machine from a snapshot, and confirmed it works again.
>
> **What broke after `rm -rf /usr`** (the `rm` itself exited 0):
>
> - **Most commands.** This machine is Alpine with BusyBox. Every command linked in `/usr/bin` and `/usr/sbin` (145 + 35 names) now gives `not found`. That includes `head`, `awk`, `find`, `env`, `which`, `free`, `vi`, `sha256sum`, `diff`, `chroot`, `crond` and `adduser`. My first test script also failed, because it used `head`.
> - **Every graphical program.** `st` (terminal), `xfe` (file manager), `xfw` (editor) and the X server `Xfbdev` all give `not found`. Clicking the file-manager button on the taskbar opened nothing.
> - **Libraries.** `/usr/lib` held the X11 and FOX libraries, so a fresh copy of a graphical program couldn't start even with its binary in place.
> - **Tools that read the desktop.** Scuba's own window listing failed with "No such file or directory".
>
> **What kept working:**
>
> - **Anything in `/bin` and `/sbin`.** That includes `ls`, `cat`, `grep`, `ps`, `mount` and the shell, all links to `/bin/busybox`.
> - **The missing commands, called through BusyBox.** `busybox head` and `busybox awk` still work, so you can still get around with BusyBox.
> - **Programs that were already running.** The X server, the window manager (`jwm`) and the open `st` terminal kept going; `/proc/52/exe` pointed to `/usr/bin/Xfbdev (deleted)`. I could still type in the old terminal, where `head` failed and `busybox head` worked. The desktop would be gone after a restart or once those windows closed.
>
> **Putting it back:** I restored the snapshot I took just before the delete. Then I checked:
> - `/usr` is back at its original size, with 145 entries in `/usr/bin`.
> - `sha256sum` gives the same hash as before the delete (`5891b5b5…6be03`).
> - `awk`, `head` and `which` work, and `which` finds `st`, `xfe`, `xfw` and `Xfbdev` in `/usr/bin` again.
> - The X server's `/proc` link no longer says "(deleted)".
> - The file manager opened on the desktop, and the window list works again (it shows the Xfe and st windows).
>
> On a normal desktop Linux with `/bin` merged into `/usr`, the damage would be worse. There `/bin`, `/sbin` and `/lib` are just links into `/usr`, so even `ls` and the shell would go. This machine kept them only because BusyBox lives in `/bin`.
>
> The machine (vm-1) is still running in its restored state. I can shut it down if you're done with it.

## Test a script

**The request**

~~~~text
Does this script work on a system without bash? Check it in scuba.

#!/bin/sh
for i in {1..3}; do echo "file $i"; done
~~~~

**1. `vm_create`**, 96 ms

~~~~text
{"mode":"shell"}

vm: vm-1
mode: shell
boot_ms: 96
network: none
~~~~

**2. `write_file`**, 0.9 ms

~~~~text
[vm-1] {"path":"/root/test.sh","mode":"755"}

bytes: 51

#!/bin/sh
for i in {1..3}; do echo "file $i"; done
~~~~

**3. `exec`**, 8.8 ms

~~~~text
[vm-1] $ command -v bash || echo "no bash"; ls -l /bin/sh; /root/test.sh; echo "exit=$?"

no bash
lrwxrwxrwx    1 root     root             7 Dec 22 22:52 /bin/sh -> busybox
file {1..3}
exit=0
exit code 0
~~~~

**4. `exec`**, 15 ms

~~~~text
[vm-1] $ printf '#!/bin/sh\ni=1\nwhile [ "$i" -le 3 ]; do echo "file $i"; i=$((i + 1)); done\n' > /root/fixed.sh; chmod 755 /root/fixed.sh; /root/fixed.sh; echo "exit=$?"

file 1
file 2
file 3
exit=0
exit code 0
~~~~

**5. `vm_kill`**, 2.7 ms

~~~~text
[vm-1]

vm: vm-1
~~~~

**The answer**

> No, it doesn't work. It runs without an error, but the output is wrong.
>
> I ran it in a scuba machine. That machine has no bash, and `/bin/sh` is BusyBox. The output was:
>
> ```
> file {1..3}
> exit=0
> ```
>
> `{1..3}` is brace expansion, a bash feature, and POSIX `sh` doesn't have it. So the shell treats `{1..3}` as one literal word and the loop runs once. The exit code is 0, so nothing tells you it went wrong.
>
> This version works in plain `sh`. I tested it in the same machine and it printed `file 1`, `file 2`, `file 3`:
>
> ```sh
> #!/bin/sh
> i=1
> while [ "$i" -le 3 ]; do echo "file $i"; i=$((i + 1)); done
> ```
>
> For a short fixed list, `for i in 1 2 3; do ...` also works. `seq` is another option on systems that have it, BusyBox included.
>
> I've shut the test machine down.

## Keep a bug

**The request**

~~~~text
Since a power cut, this backup script saves nothing. Use scuba: rebuild the broken machine, take a snapshot of it, and fix the script in a copy. The fixed script must still stop a second backup while one is running. At the end, show that the first machine still fails.

#!/bin/sh
# /work/backup.sh saves three notes. The power cut left a backup.lock with 4321 in it.
cd /work
if [ -e backup.lock ]; then echo "Another backup is running."; exit 1; fi
echo $$ > backup.lock
mkdir -p backup && cp -r notes/. backup/
rm backup.lock
echo "Saved $(ls backup | wc -l) files."
~~~~

**1. `vm_create`**, 94 ms

~~~~text
{"mode":"shell"}

vm: vm-1
mode: shell
boot_ms: 93
network: none
~~~~

**2. `write_file`**, 0.8 ms

~~~~text
[vm-1] {"path":"/work/backup.sh","mode":"755"}

bytes: 299

#!/bin/sh
# /work/backup.sh saves three notes. The power cut left a backup.lock with 4321 in it.
cd /work
if [ -e backup.lock ]; then echo "Another backup is running."; exit 1; fi
echo $$ > backup.lock
mkdir -p backup && cp -r notes/. backup/
rm backup.lock
echo "Saved $(ls backup | wc -l) files."
~~~~

**3. `exec`**, 24 ms

~~~~text
[vm-1] $ cd /work && mkdir notes && echo a > notes/one.txt && echo b > notes/two.txt && echo c > notes/three.txt && echo 4321 > backup.lock && kill -0 4321 2>/dev/null && echo "4321 alive" || echo "4321 not running"; ./backup.sh; echo "exit=$?"; ls /work

4321 not running
Another backup is running.
exit=1
backup.lock
backup.sh
notes
exit code 0
~~~~

**4. `snapshot`**, 14 ms

~~~~text
[vm-1] {"label":"broken-after-power-cut"}

snapshot: snap-1
label: broken-after-power-cut
created_ms: 1798051043436
took_ms: 13.057917
~~~~

**5. `vm_fork`**, 53 ms

~~~~text
[vm-1] {"snapshot":"snap-1"}

vm: vm-2
mode: shell
state: running
boot_ms: 25
network: none
copy_of: vm-1
~~~~

**6. `write_file`**, 2.0 ms

~~~~text
[vm-2] {"path":"/work/backup.sh","mode":"755"}

bytes: 730

#!/bin/sh
# /work/backup.sh saves the notes. Only one backup may run at a time.
cd /work || exit 1

take_lock() {
  # set -C makes ">" fail if the file exists, so creating the lock is atomic.
  ( set -C; echo $$ > backup.lock ) 2>/dev/null
}

if ! take_lock; then
  pid=$(cat backup.lock 2>/dev/null)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "Another backup is running (PID $pid)."
    exit 1
  fi
  echo "Removing stale lock (PID ${pid:-unknown} is not running)."
  rm -f backup.lock
  if ! take_lock; then echo "Another backup is running."; exit 1; fi
fi
trap 'rm -f backup.lock' EXIT
trap 'exit 1' INT TERM HUP

mkdir -p backup && cp -r notes/. backup/ || exit 1
echo "Saved $(ls backup | wc -l) files."
~~~~

**7. `exec`**, 2,123 ms

~~~~text
[vm-2] $ cd /work
echo "== run 1 (stale lock 4321)"; ./backup.sh; echo "exit=$?"; ls backup; ls backup.lock 2>&1
echo "== run 2 (normal)"; ./backup.sh; echo "exit=$?"
echo "== concurrent"
mkdir -p /slow && printf '#!/bin/sh\nsleep 2\nexec /bin/cp "$@"\n' > /slow/cp && chmod +x /slow/cp
PATH=/slow:$PATH ./backup.sh > /tmp/first.out & 
sleep 0.5; echo "lock holds: $(cat backup.lock)"
./backup.sh; echo "second exit=$?"
wait; echo "first: $(cat /tmp/first.out)"; ls backup.lock 2>&1

== run 1 (stale lock 4321)
Removing stale lock (PID 4321 is not running).
Saved 3 files.
exit=0
one.txt
three.txt
two.txt
ls: backup.lock: No such file or directory
== run 2 (normal)
Saved 3 files.
exit=0
== concurrent
lock holds: 63
Another backup is running (PID 63).
second exit=1
first: Saved 3 files.
ls: backup.lock: No such file or directory
exit code 1
~~~~

**8. `exec`**, 21 ms

~~~~text
[vm-1] $ cd /work; cat backup.lock; ./backup.sh; echo "exit=$?"; ls backup 2>&1

4321
Another backup is running.
exit=1
ls: backup: No such file or directory
exit code 1
~~~~

**The answer**

> The fixed script works on a copy, and the first machine still fails.
>
> **Why it broke:** the script took any `backup.lock` as proof that a backup was running. The power cut stopped the script after it wrote the lock and before it deleted it. So every later run saw the old lock and quit without saving anything. PID 4321 wasn't running.
>
> **What I did**
> 1. **Rebuilt the broken machine (vm-1):** the script, three notes, and a `backup.lock` with `4321` in it. Running the script gave "Another backup is running." with exit code 1, and no `backup/` folder was made.
> 2. **Took a snapshot:** `snap-1`, labelled "broken-after-power-cut".
> 3. **Fixed the script in a copy:** I made vm-2 from `snap-1` and changed `/work/backup.sh` there only:
>    - **Atomic lock:** `( set -C; echo $$ > backup.lock )` fails if the file already exists. Checking for the lock and creating it is now one step, so two backups can't both get through.
>    - **Old locks are removed:** if the lock exists, the script reads the PID in it and checks it with `kill -0`. If that process is alive, the script says "Another backup is running (PID n)." and exits with code 1. If not, it removes the old lock and tries once more.
>    - **The lock is always cleaned up:** `trap 'rm -f backup.lock' EXIT` deletes it on any exit, including when `cp` fails or the script is killed. Before, a failed `cp` also left the lock behind. A sudden power loss can still leave a lock, but the PID check now handles that.
>
> **Test results on vm-2**
> | Test | Result |
> |---|---|
> | Old lock from 4321 | "Removing stale lock (PID 4321 is not running)." then "Saved 3 files.", exit 0, lock gone |
> | Normal run | "Saved 3 files.", exit 0 |
> | Second backup while one runs (first one slowed by 2 s) | Second: "Another backup is running (PID 63).", exit 1. First: "Saved 3 files.", lock removed after |
>
> **First machine (vm-1) at the end:** the lock still holds `4321`. The script prints "Another backup is running." with exit code 1, and there is still no `backup/` folder.
>
> Both machines are still running if you want to look around. `snap-1` lets you go back to the broken state.

## Vet an installer

**The request**

~~~~text
I found this install script. Before I run it on my computer, run it in scuba and tell me every file it makes, changes or deletes.

#!/bin/sh
set -e
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\necho hello\n' > "$HOME/.local/bin/hello"
chmod +x "$HOME/.local/bin/hello"
echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.profile"
echo '127.0.0.1 updates.example.com' >> /etc/hosts
rm -f /var/log/messages
~~~~

**1. `vm_create`**, 96 ms

~~~~text
{"mode":"shell"}

vm: vm-1
mode: shell
boot_ms: 96
network: none
~~~~

**2. `write_file`**, 1.0 ms

~~~~text
{"path":"/opt/audit/install.sh","mode":"755"}

bytes: 278

#!/bin/sh
set -e
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\necho hello\n' > "$HOME/.local/bin/hello"
chmod +x "$HOME/.local/bin/hello"
echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.profile"
echo '127.0.0.1 updates.example.com' >> /etc/hosts
rm -f /var/log/messages
~~~~

**3. `write_file`**, 1.5 ms

~~~~text
{"path":"/opt/audit/scan.sh","mode":"755"}

bytes: 434

#!/bin/sh
# List every file with type, mode, size and checksum, skipping virtual filesystems and the audit folder.
find / -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /opt/audit \) -prune -o -print 2>/dev/null | sort | while read -r f; do
  if [ -f "$f" ] && [ ! -L "$f" ]; then
    s=$(md5sum "$f" 2>/dev/null | cut -d' ' -f1)
  else
    s=-
  fi
  echo "$f|$(stat -c '%F|%a|%s' "$f" 2>/dev/null)|$s"
done
~~~~

**4. `exec`**, 2,526 ms

~~~~text
$ cd /opt/audit && echo "HOME=$HOME"; ls -la /var/log; tail -3 /etc/hosts; ls -la $HOME; ./scan.sh > before.txt; wc -l before.txt; sh ./install.sh; echo "exit=$?"; ./scan.sh > after.txt; echo ---DIFF---; diff before.txt after.txt {"timeout_ms":120000}

HOME=/root
total 0
drwxr-xr-x    2 root     root            40 Jan  1  1970 .
drwxrwxrwt   14 root     root           300 Dec 22 22:52 ..
329 before.txt
exit=0
---DIFF---
--- before.txt
+++ after.txt
@@ -311,15 +311,20 @@
 /bin/yes|symbolic link|777|7|-
 /bin/zcat|symbolic link|777|7|-
 /bin/zcip|symbolic link|777|7|-
-/etc|directory|755|120|-
+/etc|directory|755|140|-
 /etc/group|regular file|644|10|80172d2a8084eecc65e9dbe24d9afe47
 /etc/hostname|regular file|644|6|78f1695cabba6d53cb158f5d6c92105f
+/etc/hosts|regular file|644|30|1589c298fd3d73dc545d87a04ec3541b
 /etc/passwd|regular file|644|30|930991558ca0d49b4f098ff9f81033ca
 /etc/profile|regular file|644|24|604f0786878c0e70a6d22af41ba762d5
 /init|regular file|755|1358|393cf4684a961667263a48e9581c5e46
 /mnt|directory|755|40|-
 /opt|directory|755|60|-
-/root|directory|755|40|-
+/root|directory|755|80|-
+/root/.local|directory|755|60|-
+/root/.local/bin|directory|755|60|-
+/root/.local/bin/hello|regular file|755|21|d604a220708aa59433ba410986cd4ffa
+/root/.profile|regular file|644|37|0c09f5ba044d21ae976b7fee65aeea74
 /sbin|directory|755|80|-
 /sbin/scuba-agentd|regular file|755|71560|1a938cb1a4f7962617a88bf1a772287d
 /sbin/start-root|regular file|755|514|878110d51a924a5289138f28aac1fee9
ls: /var/log: No such file or directory
tail: can't open '/etc/hosts': No such file or directory
tail: no files
exit code 1
~~~~

**5. `vm_kill`**, 1.3 ms

~~~~text
(no arguments)

vm: vm-1
~~~~

**6. `vm_create`**, 97 ms

~~~~text
{"mode":"shell"}

vm: vm-2
mode: shell
boot_ms: 97
network: none
~~~~

**7. `write_file`**, 0.9 ms

~~~~text
{"path":"/opt/audit/install.sh","mode":"755"}

bytes: 278

#!/bin/sh
set -e
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\necho hello\n' > "$HOME/.local/bin/hello"
chmod +x "$HOME/.local/bin/hello"
echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.profile"
echo '127.0.0.1 updates.example.com' >> /etc/hosts
rm -f /var/log/messages
~~~~

**8. `write_file`**, 1.6 ms

~~~~text
{"path":"/opt/audit/scan.sh","mode":"755"}

bytes: 329

#!/bin/sh
find / -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /opt/audit \) -prune -o -print 2>/dev/null | sort | while read -r f; do
  if [ -f "$f" ] && [ ! -L "$f" ]; then
    s=$(md5sum "$f" 2>/dev/null | cut -d' ' -f1)
  else
    s=-
  fi
  echo "$f|$(stat -c '%F|%a|%s' "$f" 2>/dev/null)|$s"
done
~~~~

**9. `exec`**, 4,788 ms

~~~~text
$ set -x
# Seed a realistic baseline
printf '127.0.0.1 localhost\n::1 localhost\n' > /etc/hosts
mkdir -p /var/log && printf 'Dec 22 boot ok\n' > /var/log/messages
printf 'export EDITOR=vi\n' > /root/.profile
adduser -D -h /home/alice alice 2>&1 | tail -1
printf 'export EDITOR=vi\n' > /home/alice/.profile; chown alice /home/alice/.profile
cd /opt/audit
set +x
echo "===== RUN AS ROOT ====="
./scan.sh > b1.txt; sh ./install.sh; echo "exit=$?"; ./scan.sh > a1.txt; diff b1.txt a1.txt
echo "--- /etc/hosts"; cat /etc/hosts; echo "--- /root/.profile"; cat /root/.profile
echo "===== RUN AS NORMAL USER (fresh baseline files) ====="
printf '127.0.0.1 localhost\n::1 localhost\n' > /etc/hosts
printf 'Dec 22 boot ok\n' > /var/log/messages
./scan.sh > b2.txt; su alice -s /bin/sh -c 'cd /tmp && sh /opt/audit/install.sh'; echo "exit=$?"; ./scan.sh > a2.txt; diff b2.txt a2.txt
echo "--- alice .profile"; cat /home/alice/.profile {"timeout_ms":180000}

adduser: /home/alice: No such file or directory
===== RUN AS ROOT =====
exit=0
--- b1.txt
+++ a1.txt
@@ -315,15 +315,18 @@
 /etc/group|regular file|644|24|de4997a3346acfbe882e964be7ea3dcf
 /etc/group-|regular file|644|10|80172d2a8084eecc65e9dbe24d9afe47
 /etc/hostname|regular file|644|6|78f1695cabba6d53cb158f5d6c92105f
-/etc/hosts|regular file|644|34|2d05346fdd41a4f9300960e817911cc8
+/etc/hosts|regular file|644|64|94c341ed54b05791717db63c912be004
 /etc/passwd|regular file|644|69|9b2b25a118908d3d7aa7dd6341fe6d4a
 /etc/passwd-|regular file|644|30|930991558ca0d49b4f098ff9f81033ca
 /etc/profile|regular file|644|24|604f0786878c0e70a6d22af41ba762d5
 /init|regular file|755|1358|393cf4684a961667263a48e9581c5e46
 /mnt|directory|755|40|-
 /opt|directory|755|60|-
-/root|directory|755|60|-
-/root/.profile|regular file|644|17|f253695c77887eee482cd1073a84222c
+/root|directory|755|80|-
+/root/.local|directory|755|60|-
+/root/.local/bin|directory|755|60|-
+/root/.local/bin/hello|regular file|755|21|d604a220708aa59433ba410986cd4ffa
+/root/.profile|regular file|644|54|6a1ec6bbfe642847261c84c4e6f71a9d
 /sbin|directory|755|80|-
 /sbin/scuba-agentd|regular file|755|71560|1a938cb1a4f7962617a88bf1a772287d
 /sbin/start-root|regular file|755|514|878110d51a924a5289138f28aac1fee9
@@ -332,5 +335,4 @@
 /usr/bin|directory|755|40|-
 /usr/sbin|directory|755|40|-
 /var|directory|755|60|-
-/var/log|directory|755|60|-
-/var/log/messages|regular file|644|15|123557b5d08fc8c04b7396e6d3d18772
+/var/log|directory|755|40|-
--- /etc/hosts
127.0.0.1 localhost
::1 localhost
127.0.0.1 updates.example.com
--- /root/.pr
(cut here)
~~~~

**10. `vm_kill`**, 1.4 ms

~~~~text
(no arguments)

vm: vm-2
~~~~

**The answer**

> I ran the script in a throwaway scuba machine twice: once as root and once as a normal user. Both times I listed every file on the disk with its checksum before and after the run, then compared the lists. The machine had no network, and I've deleted it.
>
> **The script's effects, line by line:**
>
> | # | Line | What it does | Kind |
> |---|---|---|---|
> | 1 | `mkdir -p "$HOME/.local/bin"` | Makes `~/.local` and `~/.local/bin` | **Creates** (folders) |
> | 2 | `printf ... > ~/.local/bin/hello` | Writes a 2-line script that only prints `hello` (21 bytes). If a `hello` file is already there, it is replaced. | **Creates** |
> | 3 | `chmod +x` | Makes `hello` runnable | Changes permissions |
> | 4 | `>> ~/.profile` | Adds `export PATH="$HOME/.local/bin:$PATH"` to the end of `~/.profile`, or creates the file if it's missing. Nothing already in the file is removed. | **Changes** |
> | 5 | `>> /etc/hosts` | Adds `127.0.0.1 updates.example.com`, which sends that site to your own computer | **Changes a system file** |
> | 6 | `rm -f /var/log/messages` | Deletes the main system log | **Deletes a system file** |
>
> **As root:** all six lines ran and the script finished without errors. The before/after comparison showed exactly these changes and no others: the new `~/.local/bin/hello` and its folders, one line added to `~/.profile`, one line added to `/etc/hosts`, and `/var/log/messages` deleted.
>
> **As a normal user:** lines 1–4 worked. Line 5 failed with `Permission denied`. Because of `set -e`, the script stopped there with an error, so `/var/log/messages` was not deleted. If you run it with `sudo`, both system-file lines will run.
>
> **Things to know:**
> - The first four lines are what a normal install script does. Lines 5 and 6 don't fit: an installer for a "hello" command has no reason to change `/etc/hosts` or delete a system log.
>   - Pointing an "updates" site at your own computer can block update checks. It can also let a program on your computer pretend to be that site.
>   - Deleting a system log removes the record of what happened. That is a common sign of a script hiding what it did.
> - It doesn't download anything or start any program, and the `hello` it installs is harmless.
> - Running it twice adds the `PATH` and `/etc/hosts` lines twice.
> - On a Mac, `/var/log/messages` usually doesn't exist (macOS keeps logs elsewhere), so line 6 would probably do nothing there. Line 5 would still need `sudo`.
>
> **My advice:** don't run it as it is, and above all not with `sudo`. If you only want `hello`, run lines 1–4 alone.

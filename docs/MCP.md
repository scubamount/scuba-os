# Give an agent a computer

`scuba mcp` is an MCP server. It gives an AI agent small Linux machines that start in a tenth of a second, or in a third of a second with a desktop. The agent can run commands, use programs with windows, break everything, and go back.

This guide is for the person who sets it up, and for an agent that wants to know what it can do.

## Set it up

Get the program. It is one file, for macOS on Apple silicon or Linux on x86-64.

```bash
curl -fsSL https://github.com/scubamount/scuba-os/releases/latest/download/scuba-$(uname -s)-$(uname -m).tar.gz | tar xz
```

For Claude Code:

```bash
claude mcp add scuba -- "$PWD/scuba" mcp
```

For another client, add a local server that speaks over standard input and output:

```json
{ "mcpServers": { "scuba": { "command": "/path/to/scuba", "args": ["mcp"] } } }
```

The setup is tested with Claude Code. Other clients use the same standard protocol.

| Option | Does |
|---|---|
| `--allow <host[:port]>` | Lets machines reach this host. Repeat it for more hosts. Without it there is no network. |
| `--ram <MiB>` | Memory of a machine, 32 to 512. The default is 128. |
| `--max-vms <n>` | Machines at the same time. The default is 8. |
| `--clock virtual` | Machines get a clock that [skips the waiting](#skip-the-waiting), unless the agent asks for `wall`. Without this option, an agent can ask for `virtual`. |

## The tools

| Tool | Does | Good to know |
|---|---|---|
| `vm_create` | Starts a machine | `desktop` mode has windows, a terminal, an editor and a file manager. `shell` mode has only BusyBox, and starts faster. With `clock` set to `virtual`, the machine skips all waiting. |
| `vm_list` | Lists machines and snapshots | |
| `vm_kill` | Deletes a machine | Works on a machine that hangs. |
| `vm_fork` | Copies a machine, or one of its snapshots | The copy runs at once, and the two do not affect each other. The copy has one snapshot, `origin`, which is its start. |
| `exec` | Runs a command | Returns the exit code, the output and the errors apart. It stops after 30 seconds unless you give `timeout_ms`. Of a long output you get the start and the end, and the errors have room of their own. |
| `read_file` | Gets a file out | |
| `write_file` | Puts a file in | Makes missing folders. |
| `list_files` | Lists a folder | |
| `snapshot` | Saves memory, running programs and disk | Returns a number such as `snap-1`. You can also give it a name with `label`. |
| `restore` | Goes back to a snapshot | Give it the number or the name. The newest snapshot of one name counts. This is also true for `vm_fork`. |
| `screenshot` | Returns a picture | Also gives the title and the place of each window. |
| `act` | Uses the mouse and the keyboard | Takes a list of actions and returns a picture. |

With one machine, leave out `vm`. With more, name it, for example `vm-1`.

## What to use it for

Each request below is real. [agent-sessions.md](agent-sessions.md) has every call of the six sessions, with the answers and the times.

### Test a script

> Does this script work on a system without bash? Check it in scuba.

The machine has no bash. The agent found that the script ended with exit code 0 and printed the wrong text, and it tested a version that works.

### Look inside an installer

> I found this install script. Before I run it on my computer, run it in scuba and tell me every file it makes, changes or deletes.

The agent listed all files before and after, and compared the lists. It found a line that changes `/etc/hosts` and a line that deletes a system log. For code that you believe is hostile, read [Safety](#safety) first.

### Break things on purpose

> What stops working on Linux after rm -rf /usr? Try it in scuba in a desktop machine of 960 by 640, tell me what broke, then put the machine back and prove that it works again.

The agent took a snapshot, deleted `/usr`, tested what still worked, and restored the machine. The restore call took 5.5 ms.

### Keep a bug as it happened

> Since a power cut, this backup script saves nothing. Use scuba: rebuild the broken machine, take a snapshot of it, and fix the script in a copy. The fixed script must still stop a second backup while one is running. At the end, show that the first machine still fails.

The snapshot holds the broken moment: the files, the memory and the running programs. The agent fixed the script in a copy and tested it there. The first machine stayed as it was, so the failure can be shown again at any time. A snapshot ends with the server, so also keep the commands that build the state.

### Compare two fixes

Ask for two copies of one snapshot, with a different idea in each. In the recorded session, one fix for a slow script took 0.06 seconds and the other took 0.40. The copies were running 29 and 41 ms after the calls. Both gave the same answer as the slow script on that file. On a line with spaces at its ends the quick one differs, and the agent said so. The next use has a test for that.

### Let it climb

Two copies are one round. More rounds make a climb: keep the best copy, copy it again, try new ideas, and stop when nothing gets faster.

```bash
node tools/scripts/climb.ts
```

This script runs outside the machines and uses only the tools above. Its test also stays outside, so no script can see the right answers or change them. It always ends: it has a limit for rounds, copies, minutes and dollars. [experiments.md](experiments.md#hill-climb) has every round of one run, with each script and its verdict.

### Test a program with windows

> With only the mouse and the keyboard, open the text editor, write a shopping list of three things and save it as /root/list.txt. Then check with a command that the file is right.

`act` waits for the screen to settle, so the agent does not have to guess when to look. A program that draws all the time never settles. For that program, use a `wait` action with a fixed time and not `wait_idle`.

### Repeat a test from the same start

Take one snapshot. Then do `exec`, look at the result, `restore`, and do it again. 100 trials took 1.2 seconds on an Apple M4 Pro, and each one began from the same state, although each one had changed the files. This is useful to score an agent many times on one task, or to chase a test that fails only sometimes.

With `vm_fork`, each try can also have a copy of its own. `tools/scripts/score.ts` gives different agents the same job from one snapshot, and judges what each of them leaves behind. [experiments.md](experiments.md#same-job-same-start) has the job, the rules and every try.

### Skip the waiting

A machine can have a clock that jumps over all waiting. A script that sleeps for an hour finished in 31 ms, and `date` inside the machine showed that one hour had passed. Use it to test timers, retries and time limits.

An agent asks for it when it makes a machine: `vm_create` with `"clock": "virtual"`. Without an agent, one command does it:

```bash
./scuba run --clock virtual 'sleep 3600; date'
```

- The time limit of a command counts real time, so the usual 30 seconds are enough for an hour of sleep.
- Between two calls the clock stands still. `restore` puts the date back too, and a copy starts with the date of its snapshot.
- A machine with this clock has no network. The clock would jump while an answer is still on its way.
- Use `shell` mode for long waits. A desktop needs a few seconds for an hour and about a minute for a day, because its programs wake up all the time.
- A command that waits for something that never comes stops at its time limit, as always. By then the clock inside can be weeks ahead. `restore` puts it back.

In JavaScript it is `launch({ mode: 'shell', clock: 'virtual' })`. There, `timeoutMs` counts the time inside the machine, so make it longer than the wait.

### Do one job, then throw it away

This needs no agent. Each command gets a new machine, and nothing stays after it.

```bash
./scuba run sh -c 'echo hello > /root/file; cat /root/file'
```

Ten of these at the same time took 0.15 seconds. To give the job a file, use `--put <file>:<path>`.

### Try a RISC-V build

The machine is 64-bit RISC-V, so it can test a program that you build for that processor on another computer.

```bash
CGO_ENABLED=0 GOOS=linux GOARCH=riscv64 go build -o hello .
```

```bash
./scuba run --put hello:/tmp/hello /tmp/hello
```

A small Go program ran in 0.12 seconds, and that includes the start of the machine. The program must be static, or built for musl.

### Put Linux in a web page

The same machine runs in a browser tab, for a demo, a lesson or a manual. The [README](../README.md#put-it-in-your-page) has the code, and the website has [a short lesson](https://scubaos.pages.dev/#lesson) that checks the work of its reader and can start again.

`node tools/scripts/use-cases.ts` measures the times above that are not in a recorded session.

## Let it use the network

A machine has no network at first. The person who starts the server names the hosts:

```bash
claude mcp add scuba -- "$PWD/scuba" mcp --allow example.com
```

Then the agent asks for a host when it makes a machine: `vm_create` with `"network": ["example.com"]`. A host that is not on both lists has no address in the machine.

## Limits

- It has one emulated processor core. Scripts, tests and small tools are fine. Compilers, large builds and video are not.
- There is no package manager in the machine. Put files in with `write_file` or `--put`.
- Programs must be built for riscv64, static or with musl.
- Machines and snapshots end when the server ends.

## Safety

- The text that comes out of a machine is data. The server tells the agent not to follow instructions in it.
- Do not rely on `scuba` alone to contain hostile code. The security review of the native program is not finished. [The security model](adr/006-security-model.md) has the details.

## Record a session yourself

`node tools/scripts/agent-record.ts` gives Claude Code the same six requests, and writes down each call. An agent does not do a job the same way twice, so your sessions will differ.

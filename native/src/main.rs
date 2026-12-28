//! `scuba`: runs scuba-os machines without a browser. See docs/adr/008-native-host.md.
#![allow(clippy::field_reassign_with_default)]
mod b64; mod core; mod disk; mod images; mod keys; mod lockdown; mod machine; mod mcp; mod net; mod serve; mod snapshot; mod vm; mod wire;
use serde_json::json;
use std::{io::{IsTerminal, Read, Write}, sync::{Arc, Mutex}, time::{SystemTime, UNIX_EPOCH}};

const HELP: &str = "scuba runs small, disposable Linux machines.

  scuba mcp                      MCP server on stdio, for AI agents
  scuba run <command> [args]     Start a machine, run one command, exit with its code
  scuba shell                    Start a machine and use its console. Ctrl+] leaves
  scuba serve                    Serve the web page on this computer

Machine options (mcp, run, shell):
  --allow <host[:port]>          Let machines reach this host. Repeat it for more hosts.
                                 *.example.com and * work too. Without it there is no network
  --ram <MiB>                    32 to 512. Default: 128
  --desktop                      run: start the desktop first
  --cold                         run: boot Linux even with a prepared build
  --clock virtual                run, mcp: skip all waiting. An hour of sleep takes a moment.
                                 Such a machine has no network
  --put <file>:<path>            run: copy a file into the machine first. Repeatable
  --stdin                        run: pass standard input to the command
  --timeout <seconds>            run: default 600
  --max-vms <n>                  mcp: machines at the same time. Default: 8
  --no-os-sandbox                Do not lock the machine process. Less safe
  --no-jit                       Do not compile guest code. Slower. SCUBA_JIT=0 does the same
Server options (serve):
  --listen <address:port>        Default: 127.0.0.1:8080
  --allow <host[:port]>          Turn on the network endpoint /net for these hosts
  --origin <url>                 Also accept network connections from a page at this origin
All commands:
  --dist <folder>                Folder with the built page and guest images";

pub fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
pub fn random<const N: usize>() -> [u8; N] { let mut b = [0u8; N]; if unsafe { libc::getentropy(b.as_mut_ptr().cast(), N) } != 0 { eprintln!("scuba: no random numbers"); std::process::abort(); } b }

fn main() { match cli() { Ok(c) => std::process::exit(c), Err(e) => { eprintln!("scuba: {e}"); std::process::exit(125) } } }
fn cli() -> Result<i32, String> {
    let mut args = std::env::args().skip(1); let cmd = args.next().unwrap_or_default(); if cmd == "vm" { return machine::main().map(|()| 0); }
    let (mut o, mut dist, mut put, mut rest) = (vm::Options { no_jit: std::env::var_os("SCUBA_JIT").is_some_and(|v| v == "0"), ..Default::default() }, None, vec![], vec![]); let (mut stdin, mut timeout, mut max_vms, mut listen, mut origins) = (false, 600u64, 8usize, "127.0.0.1:8080".to_owned(), vec![]);
    let mut cold = false;
    while let Some(a) = args.next() {
        let mut val = || args.next().ok_or(format!("{a} needs a value")); fn num<T: std::str::FromStr>(k: &str, v: String) -> Result<T, String> { v.parse().map_err(|_| format!("{k}: {v:?} is not a number")) }
        match a.as_str() {
            "--allow" => o.allow.push(net::Rule::parse(&val()?)?), "--ram" => o.ram_mib = Some(num("--ram", val()?)?), "--desktop" => o.desktop = true, "--no-os-sandbox" => o.no_os_sandbox = true, "--no-jit" => o.no_jit = true, "--dist" => dist = Some(val()?),
            "--put" => { let v = val()?; put.push(v.rsplit_once(':').filter(|p| p.1.starts_with('/')).map(|(a, b)| (a.to_owned(), b.to_owned())).ok_or(format!("--put {v:?}: write <file>:</path/in/machine>"))?); }
            "--clock" => o.virtual_clock = match val()?.as_str() { "wall" => false, "virtual" => true, c => return Err(format!("--clock {c:?}: write wall or virtual")) },
            "--cold" if cmd == "run" => cold = true,
            "--stdin" => stdin = true, "--timeout" => timeout = num("--timeout", val()?)?, "--max-vms" => max_vms = num("--max-vms", val()?)?, "--listen" => listen = val()?, "--origin" => origins.push(val()?),
            "--help" | "-h" => { println!("{HELP}"); return Ok(0); } "--" => { rest.extend(args); break; } _ if a.starts_with('-') => return Err(format!("unknown option {a}. See scuba --help")), _ => { rest.push(a); rest.extend(args); break; }
        }
    }
    if matches!(cmd.as_str(), "" | "help" | "--help" | "-h") { println!("{HELP}"); return Ok(i32::from(cmd.is_empty())); } if cmd == "--version" { println!("scuba {}", env!("CARGO_PKG_VERSION")); return Ok(0); }
    if !matches!(cmd.as_str(), "mcp" | "run" | "shell" | "serve") { return Err(format!("unknown command {cmd:?}. See scuba --help")); }
    if o.virtual_clock && matches!(cmd.as_str(), "shell" | "serve") { return Err("--clock virtual is for run and mcp".into()); } if o.virtual_clock && cmd == "run" && !o.allow.is_empty() { return Err(mcp::NO_NET.into()); }
    let site = images::Site::find(dist.as_deref())?; o.dist = site.arg().map(|p| p.to_string_lossy().into_owned()); let text = |e: vm::Error| e.to_string();
    match cmd.as_str() {
        "mcp" => mcp::run(mcp::Limits { base: o, max_vms })?,
        "serve" => serve::run(site, serve::Config { listen, allow: o.allow, origins })?,
        "run" => {
            if rest.is_empty() { return Err("say what to run: scuba run uname -a".into()); }
            let files: Vec<_> = put.into_iter().map(|(a, b)| std::fs::read(&a).map(|d| (d, b)).map_err(|e| format!("{a}: {e}"))).collect::<Result<_, _>>()?; let mut input = vec![]; if stdin { std::io::stdin().read_to_end(&mut input).map_err(|e| e.to_string())?; }
            o.prepared = images::SHELL.is_some()
                && !cold
                && o.dist.is_none()
                && !o.desktop
                && !o.virtual_clock
                && o.allow.is_empty()
                && o.ram_mib.unwrap_or(128) == 128
                && !std::env::var_os("SCUBA_PREPARED").is_some_and(|v| v == "0");
            let v = vm::Vm::boot(o).map_err(text)?; for (d, p) in files { v.call(json!({ "m": "write", "path": p, "mode": "755" }), &d, 70_000).map_err(text)?; }
            let command = if rest.len() == 1 { json!(rest[0]) } else { json!(rest) };
            let r = v.exec(json!({ "command": command, "timeout_ms": timeout * 1000 }), &input, Some(Box::new(|k, b| { let _ = if k == "stderr" { std::io::stderr().write_all(b) } else { std::io::stdout().write_all(b).and_then(|()| std::io::stdout().flush()) }; }))).map_err(text)?;
            if r.timed_out { eprintln!("scuba: stopped after {timeout} s"); return Ok(124); } return Ok(if r.signal > 0 { 128 + r.signal as i32 } else { r.exit_code as i32 });
        }
        _ => return shell(o).map_err(text),
    }
    Ok(0)
}
/// Connects the terminal to the serial console of a machine.
fn shell(o: vm::Options) -> Result<i32, vm::Error> {
    let held = Arc::new(Mutex::new(Some(vec![]))); let h = held.clone();  // output from before the terminal is ready
    let v = Arc::new(vm::Vm::boot_with_serial(o, Box::new(move |_, b| { if let Some(q) = h.lock().unwrap().as_mut() { q.extend_from_slice(b); } else { let _ = std::io::stdout().write_all(b).and_then(|()| std::io::stdout().flush()); } }))?);
    let tty = std::io::stdin().is_terminal(); let mut old: libc::termios = unsafe { std::mem::zeroed() };
    if tty { unsafe { libc::tcgetattr(0, &mut old); let mut raw = old; libc::cfmakeraw(&mut raw); libc::tcsetattr(0, libc::TCSANOW, &raw); } eprint!("The machine started in {} ms. Ctrl+] leaves.\r\n", v.boot["boot_ms"]); }
    if let Some(q) = held.lock().unwrap().take() { let _ = std::io::stdout().write_all(&q).and_then(|()| std::io::stdout().flush()); }
    let (w, done) = (v.clone(), Arc::new(std::sync::atomic::AtomicBool::new(false))); let d = done.clone();
    std::thread::spawn(move || { let mut b = [0u8; 4096]; loop { match std::io::stdin().read(&mut b) { Ok(n) if n > 0 && !(tty && b[..n].contains(&0x1d)) => { if !w.serial_in(&b[..n]) { break; } } Ok(0) if !tty => { std::thread::sleep(std::time::Duration::from_millis(500)); break; } _ => break } } d.store(true, std::sync::atomic::Ordering::Relaxed); });
    while v.exited().is_none() && !done.load(std::sync::atomic::Ordering::Relaxed) { std::thread::sleep(std::time::Duration::from_millis(20)); }
    if tty { unsafe { libc::tcsetattr(0, libc::TCSANOW, &old); } eprintln!(); } v.kill(); Ok(0)
}

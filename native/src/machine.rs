//! The machine process: `scuba vm`. It owns the core, reads requests from stdin and writes replies to stdout.
use crate::{core::{self, Core, flag, run}, disk::{Cow, Image, unzip}, images::Site, keys, lockdown, snapshot::{Snapshot, Snapshots}, wire};
use serde_json::{Map, Value, json};
use std::{collections::{HashMap, VecDeque}, io, rc::Rc, sync::mpsc::{self, Receiver, RecvTimeoutError}, time::{Duration, Instant}};

mod t { pub const EXEC: u8 = 1; pub const STDIN: u8 = 2; pub const STDIN_EOF: u8 = 3; pub const KILL: u8 = 4; pub const READ: u8 = 5; pub const WRITE: u8 = 6; pub const DATA_IN: u8 = 7; pub const LIST: u8 = 9; pub const SYNC: u8 = 10; pub const STDOUT: u8 = 64; pub const STDERR: u8 = 65; pub const EXITED: u8 = 66; pub const DATA: u8 = 67; pub const ERR: u8 = 69; pub const HELLO: u8 = 70; }
const MAX_FRAME: usize = 1 << 20;
/// Instructions in one slice while a message still waits for room. The next part must come before the guest has read the last one: a guest that has nothing to read lets a virtual clock jump.
const FED: f64 = 2e4;
type Req = (Value, Vec<u8>);
type Res<T> = Result<T, (&'static str, String)>;
fn invalid<T>(m: impl Into<String>) -> Res<T> { Err(("invalid", m.into())) }

#[derive(PartialEq)]
enum Kind { Exec { stream: bool }, Read, Write, List, Sync(Value) }
struct Op { req: Value, kind: Kind, out: Kept, err: Kept, cap: usize, deadline: Instant, late: bool }
/// What a command wrote: its first bytes, up to the limit, and after them only the last ones. The reason of a failure stands at the end.
#[derive(Default)]
struct Kept { head: Vec<u8>, tail: VecDeque<u8>, all: usize }
impl Kept {
    fn push(&mut self, b: &[u8], cap: usize) { self.all += b.len(); let (a, z) = b.split_at(b.len().min(cap.saturating_sub(self.head.len()))); self.head.extend_from_slice(a); self.tail.extend(z); let over = self.tail.len().saturating_sub(cap / 2 + 1); self.tail.drain(..over); }
    /// At most `n` bytes, and how many are missing. A line between the start and the end says so too. Lines stay whole where there are lines, and letters always.
    fn cut(self, n: usize) -> (Vec<u8>, usize) {
        if self.all <= n { return (self.head, 0); }
        let (a, z) = (n - n / 2, n / 2 + 1); let mut start = self.head[..a].to_vec(); let rest = z.saturating_sub(self.tail.len()); let end: Vec<u8> = self.head[self.head.len() - rest..].iter().copied().chain(self.tail.range(self.tail.len() - (z - rest)..).copied()).collect();  // with the byte before it, which says if a line begins there
        let to = match start.iter().rposition(|b| *b == b'\n') { Some(p) if p + 1 >= a - a / 4 => p + 1, _ => { let l = start.iter().rposition(|b| b & 0xc0 != 0x80).unwrap_or(0); let long = start.get(l).map_or(0, |b| match b { 0xc0..=0xdf => 2, 0xe0..=0xef => 3, 0xf0..=0xf7 => 4, _ => 1 }); if l + long > a { l } else { a } } }; start.truncate(to);
        let from = match end.iter().position(|b| *b == b'\n') { Some(p) if p <= z / 4 => p + 1, _ => 1 + end[1..].iter().take(3).take_while(|b| **b & 0xc0 == 0x80).count() };
        let gone = self.all - start.len() - (end.len() - from); if start.last().is_some_and(|b| *b != b'\n') { start.push(b'\n'); } start.extend_from_slice(format!("[scuba: {gone} bytes left out here]\n").as_bytes()); start.extend_from_slice(&end[from..]); (start, gone)
    }
}
struct Wait { req: Value, from: f64, quiet_us: f64, deadline: Instant }

struct Machine {
    core: Core, snaps: Snapshots, rx: Receiver<Req>, later: VecDeque<Req>, ops: HashMap<u32, Op>, next: u32, waits: Vec<Wait>, boot: Option<(Value, Instant)>,
    agent: Vec<u8>, ready: bool, to_guest: VecDeque<(u32, Vec<u8>)>,
    /// The guest has part of the first message in `to_guest`. While `draining` is set, no new message starts.
    partial: bool, draining: bool, net: VecDeque<Vec<u8>>, serial: Vec<u8>,
    t0: Instant, skew_us: f64, virt: bool, mips: f64, slice: f64, last_fb: Instant, fb_us: f64, busy_us: f64, busy: bool, still: u32, holds: u32, pointer: (u32, u32), meta: Value,
}

pub fn main() -> Result<(), String> {
    let mut input = io::stdin().lock();
    let (cfg, mut from) = wire::recv(&mut input).map_err(|e| e.to_string())?;
    let overlay = if cfg["prepare"] == true {
        std::mem::take(&mut from)
    } else {
        Vec::new()
    };
    drop(input);
    let (n, s) = (|k: &str, d: u64| cfg[k].as_u64().unwrap_or(d) as u32, |k: &str| cfg[k].as_str().unwrap_or(""));
    let (ram, w, h, virt, desktop) = (n("ram_mib", 128), n("width", 1024), n("height", 768), s("clock") == "virtual", s("mode") != "shell");
    if !(32..=512).contains(&ram) || w % 8 != 0 || !(320..=1920).contains(&w) || !(200..=1200).contains(&h) { return Err("ram_mib must be 32 to 512, and the screen 320x200 to 1920x1200 with a width in steps of 8".into()); }
    // Read every file now: the sandbox forbids it later.
    let site = Site::find(cfg["dist"].as_str())?; let m = site.image_json("manifest.json")?;
    let packed = |k: &str| -> Result<Vec<u8>, String> { unzip(&site.image(m[k]["file"].as_str().ok_or("bad manifest")?)?, m[k]["size"].as_u64().ok_or("bad manifest")? as usize) };
    let prepared = crate::images::SHELL.filter(|_| {
        cfg["prepared"] == true
            && from.is_empty()
            && site.arg().is_none()
            && !desktop
            && !virt
            && cfg["net"] != true
            && (ram, w, h) == (128, 1024, 768)
            && s("cmdline").is_empty()
    });
    let kernel = if from.is_empty() && prepared.is_none() {
        let mut init = packed("initramfs")?;
        init.extend_from_slice(&overlay);
        Some((packed("kernel")?, init))
    } else {
        None
    };
    let (mut disks, mut blocks): (Vec<(Box<dyn crate::core::Block>, u64, bool)>, _) = (vec![], vec![]);
    if desktop { for (i, k) in ["root", "data"].into_iter().enumerate() {
        let ix = site.image_json(m[k].as_str().ok_or("this build has no desktop image")?)?; let im = Image::new(&ix, site.image(ix["file"].as_str().ok_or("bad image index")?)?)?;
        let size = im.size; let cow = Cow::new(im, i == 0); blocks.push(cow.blocks.clone()); disks.push((Box::new(cow), size, i == 0));
    } }
    let (tx, rx) = mpsc::sync_channel(256);
    let (up, begun) = mpsc::channel();
    std::thread::spawn(move || { let _ = up.send(()); let mut r = io::stdin().lock(); while let Ok(m) = wire::recv(&mut r) { if tx.send(m).is_err() { return; } } std::process::exit(0) });  // the parent is gone
    let _ = begun.recv();  // glibc registers a new thread with the kernel, and the sandbox does not allow that: the thread must run first
    let _ = cfg["jit"] != false && core::compile_after(24);
    if cfg["os_sandbox"] != false { lockdown::apply().map_err(|e| format!("the operating system sandbox did not start: {e}"))?; }
    if cfg["probe"] == true { return wire::send(&mut io::stdout(), &json!({ "leaks": lockdown::leaks() }), &[]).map_err(|e| e.to_string()); }

    let mut core = Core::new(ram, w, h, if virt { flag::VIRTUAL } else { 0 } | if cfg["net"] == true { flag::NET } else { 0 }, disks)?;
    let mut snaps = Snapshots::default(); snaps.disks = blocks; let mut skew_us = 0.0;
    match &kernel {
        Some((k, i)) => core.boot(k, i, format!("quiet console=hvc0 panic=-1 scuba.mode={} {}", if desktop { "desktop" } else { "shell" }, s("cmdline")).trim(), &crate::random::<64>(), crate::now_ms() as f64 * 1000.0)?,
        None => {
            if let Some((meta, data)) = prepared {
                let meta =
                    serde_json::from_str(meta).map_err(|e| format!("bad shell image: {e}"))?;
                skew_us = snaps.load(&mut core, &meta, data)?;
                core.set_epoch(crate::now_ms() as f64 * 1000.0);
            } else {
                skew_us = snaps.load(&mut core, &cfg["from"], &from)?;
                snaps.take(&mut core, "origin");
            }
        }
    }
    let now = Instant::now();
    let mut v = Machine { core, snaps, rx, later: VecDeque::new(), ops: HashMap::new(), next: u32::from_le_bytes(crate::random::<4>()) >> 1, waits: vec![], boot: None, agent: vec![], ready: false, to_guest: VecDeque::new(), partial: false, draining: false, net: VecDeque::new(), serial: vec![], t0: now, skew_us, virt, mips: 300.0, slice: 1e6, last_fb: now, fb_us: skew_us, busy_us: skew_us, busy: true, still: 0, holds: 0, pointer: (w / 2, h / 2), meta: json!({ "ram_mib": ram, "width": w, "height": h, "clock": s("clock"), "mode": if desktop { "desktop" } else { "shell" } }) };
    drop(from);
    if prepared.is_some() {
        // Only PID 1 reads this port. The normal agent cannot send HELLO until PID 1
        // has reseeded Linux and exec'd /init. Do not service even pipelined requests yet.
        let mut msg = crate::random::<56>();
        msg[..8].copy_from_slice(&(crate::now_ms() * 1000).to_le_bytes());
        v.to_guest.push_back((1, msg.into()));
        let deadline = now + Duration::from_secs(5);
        while !v.ready {
            if Instant::now() > deadline {
                return Err("prepared guest did not start".into());
            }
            // The port can wake a CPU that just stopped at WFI. Check for work
            // before sleeping until the next timer tick.
            if !v.step()? && v.still > 1 {
                v.nap();
            }
        }
        v.reply(
            &json!(0),
            json!({ "guest_ms": v.core.guest_us() / 1000.0 }),
            &[],
        );
    } else if kernel.is_none() {
        v.ready = true;
        v.sync(json!(0), json!({ "guest_ms": skew_us / 1000.0 }));
    } else {
        v.boot = Some((
            json!(0),
            now + Duration::from_millis(cfg["boot_timeout_ms"].as_u64().unwrap_or(60_000)),
        ));
    }
    drop(kernel); v.main_loop()
}

impl Machine {
    fn say(&self, j: Value, blob: &[u8]) { if wire::send(&mut io::stdout().lock(), &j, blob).is_err() { std::process::exit(0); } }
    fn reply(&self, id: &Value, mut j: Value, blob: &[u8]) { j["id"] = id.clone(); self.say(j, blob); }
    fn fail(&self, id: &Value, code: &str, m: &str) { self.say(json!({ "id": id, "error": { "code": code, "message": m } }), &[]); }

    fn main_loop(&mut self) -> Result<(), String> {
        loop {
            while let Some(r) = self.later.pop_front().or_else(|| self.rx.try_recv().ok()) { self.handle(r); }
            let asleep = self.virt && self.ops.is_empty() && self.waits.is_empty() && self.boot.is_none() && self.to_guest.is_empty();
            if asleep { match self.rx.recv() { Ok(r) => self.later.push_back(r), Err(_) => return Ok(()) } continue; }  // guest time stands still between commands
            if !self.step()? { self.timeouts(); self.nap(); } else { self.timeouts(); }
        }
    }
    /// Sleep until the next guest timer or the next request.
    fn nap(&mut self) {
        if !self.to_guest.is_empty() || (self.virt && self.still < 20) { return; }
        let us = self.core.idle_us(); let ms = if self.virt { 2.0 } else if us < 0.0 { 250.0 } else { (us / 1000.0).min(250.0) };  // a virtual clock jumps over each timer, so a guest that stands still has none and waits for this computer
        let ms = if self.waits.is_empty() { ms } else { ms.min(4.0) };
        if ms < 0.05 { return; }
        match self.rx.recv_timeout(Duration::from_secs_f64(ms / 1000.0)) { Ok(r) => self.later.push_back(r), Err(RecvTimeoutError::Timeout) => {} Err(RecvTimeoutError::Disconnected) => std::process::exit(0) }
    }
    /// Gives the guest as much of the waiting messages as its port takes.
    fn feed(&mut self) {
        while (self.partial || !self.draining) && let Some((port, b)) = self.to_guest.front_mut() {
            let n = self.core.console_in(*port, b); if n == b.len() { self.partial = false; self.to_guest.pop_front(); continue; }
            if n == 0 { break; } self.partial = true; b.drain(..n);
        }
    }
    /// One slice of about 4 ms. Returns false when the guest is idle.
    fn step(&mut self) -> Result<bool, String> {
        self.feed();
        while let Some(f) = self.net.front() { if self.core.net_in(f) { self.net.pop_front(); } else { break; } }
        let slice = if self.virt && !self.to_guest.is_empty() { self.slice.min(FED) } else { self.slice };
        let (a, i0) = (Instant::now(), self.core.counter(0));
        let (r, out) = self.core.run(slice, a.duration_since(self.t0).as_secs_f64() * 1e6 + self.skew_us);
        let (ms, n, us) = (a.elapsed().as_secs_f64() * 1000.0, self.core.counter(0) - i0, self.core.guest_us());
        if n > 50_000.0 && ms > 0.05 { self.mips += 0.1 * (n / ms / 1000.0 - self.mips); self.slice = (self.mips * 4000.0).clamp(1e5, 8e6); if !self.virt { self.core.set_ipt((self.mips / 10.0).round().max(1.0) as u32); } }
        if n > slice / 2.0 { self.busy_us = us; } self.still = if r == run::IDLE && n < 1.0 && out.console.is_empty() { self.still + 1 } else { 0 };
        if self.last_fb.elapsed() > Duration::from_millis(8) || r == run::IDLE || (self.virt && !self.waits.is_empty()) { self.last_fb = a; if self.core.screen_changed() { self.fb_us = us; } }
        for f in out.net { self.say(json!({ "event": "net" }), &f); }
        for (port, b) in out.console {
            if port == 1 { self.agent.extend_from_slice(&b); } else { self.serial.extend_from_slice(&b); let cut = self.serial.len().saturating_sub(65536); self.serial.drain(..cut); self.say(json!({ "event": "serial" }), &b); }
        }
        self.frames()?;
        if r >= run::POWEROFF {
            let tail = String::from_utf8_lossy(&self.serial[self.serial.len().saturating_sub(800)..]).into_owned();
            self.say(json!({ "event": "exit", "reason": if r == run::PANIC || tail.contains("Kernel panic") { "panic" } else if r == run::POWEROFF { "poweroff" } else { "reboot" }, "message": tail }), &[]); std::process::exit(0);
        }
        self.busy = r != run::IDLE; Ok(self.busy)
    }
    /// Runs the guest for some guest time, and until it had the CPU for that long or went to sleep.
    /// A loaded host can let time pass without running the guest. A virtual clock cannot, and it jumps over idle time, so there the time alone counts.
    fn settle(&mut self, ms: f64) -> Res<()> {
        let (until, limit) = (self.core.guest_us() + ms * 1000.0, Instant::now() + Duration::from_secs_f64(5.0 + ms / 250.0));
        let (work, mut slept) = (self.core.counter(0) + ms * 2e5, self.virt);
        while self.core.guest_us() < until || !(slept || self.core.counter(0) >= work) {
            if Instant::now() > limit { return Err(("timeout", "the machine did not take the input".into())); }
            match self.step() { Err(e) => return Err(("io", e)), Ok(true) => {} Ok(false) if self.virt => if self.still > 20 { return Ok(()); }, Ok(false) => { slept = true; let left = (until - self.core.guest_us()).max(0.0).min(match self.core.idle_us() { t if t >= 0.0 => t, _ => 2000.0 }); std::thread::sleep(Duration::from_micros(left.min(2000.0) as u64)); } }
        }
        Ok(())
    }
    /// Runs the guest until no message to or from its agent is cut in two. A snapshot would lose the other part.
    fn whole_messages(&mut self) -> Res<()> {
        let limit = Instant::now() + Duration::from_secs(5); self.draining = true;
        let r = loop { if !self.partial && self.agent.is_empty() { break Ok(()); } if Instant::now() > limit { break Err(("busy", "the guest did not finish its messages".into())); } if let Err(e) = self.step() { break Err(("io", e)); } };
        self.draining = false; r
    }
    fn timeouts(&mut self) {
        let now = Instant::now(); let us = self.core.guest_us();
        if let Some((id, t)) = &self.boot && now > *t { self.fail(id, "timeout", "the machine did not start in time"); self.boot = None; }
        let late: Vec<u32> = self.ops.iter().filter(|(_, o)| now > o.deadline).map(|(k, _)| *k).collect();
        for k in late {
            if self.virt && let Some(o) = self.ops.get_mut(&k) && !o.late && matches!(o.kind, Kind::Exec { .. }) { o.late = true; o.deadline = now + Duration::from_secs(5); self.frame(t::KILL, k, &[]); continue; }  // the guest still says what the command wrote
            let o = self.ops.remove(&k).unwrap(); self.frame(t::KILL, k, &[]); self.fail(&o.req, "timeout", "the guest did not answer in time");
        }
        // A virtual clock jumps to the next timer in one go, and the guest does nothing until then: that time is quiet already.
        let ahead = if !self.virt || self.busy_us == us { 0.0 } else { match self.core.idle_us() { t if t >= 0.0 => t, _ if self.still > 20 => f64::INFINITY, _ => 0.0 } };
        let (base, idle) = (self.busy_us.max(self.fb_us), self.ops.is_empty()); let mut w = std::mem::take(&mut self.waits);
        w.retain(|w| { if idle && us + ahead - base.max(w.from) >= w.quiet_us { self.reply(&w.req, json!({ "guest_ms": (us - w.from) / 1000.0 }), &[]); false } else if now > w.deadline { self.fail(&w.req, "timeout", "the machine did not become idle in time"); false } else { true } });
        self.waits = w;
    }

    // ---- guest agent protocol ----
    fn frame(&mut self, kind: u8, id: u32, body: &[u8]) { let mut f = Vec::with_capacity(9 + body.len()); f.extend_from_slice(&(body.len() as u32).to_le_bytes()); f.push(kind); f.extend_from_slice(&id.to_le_bytes()); f.extend_from_slice(body); self.to_guest.push_back((1, f)); }
    fn start(&mut self, req: Value, kind: Kind, code: u8, body: &[u8], cap: usize, wall_ms: u64) -> u32 { let id = self.next; self.next += 1; self.ops.insert(id, Op { req, kind, out: Kept::default(), err: Kept::default(), cap, deadline: Instant::now() + Duration::from_millis(wall_ms), late: false }); self.frame(code, id, body); id }
    /// After a restore, and in a copy: fresh random numbers and the right time.
    fn sync(&mut self, req: Value, done: Value) {
        let hex: String = crate::random::<32>().iter().map(|b| format!("{b:02x}")).collect(); let mut a = vec![("entropy", hex)]; if !self.virt { a.push(("time_us", (crate::now_ms() * 1000).to_string())); }  // a virtual clock goes on from where it was
        let b = kv(&a).unwrap(); self.start(req, Kind::Sync(done), t::SYNC, &b, 0, 10_000);
    }
    fn frames(&mut self) -> Result<(), String> {
        let buf = std::mem::take(&mut self.agent); let mut at = 0;
        while let Some(h) = buf.get(at..at + 9) {
            let (len, id) = (u32::from_le_bytes(h[..4].try_into().unwrap()) as usize, u32::from_le_bytes(h[5..9].try_into().unwrap()));
            if len > MAX_FRAME { return Err("the guest agent sent a damaged message".into()); }
            let Some(body) = buf.get(at + 9..at + 9 + len) else {
                break;
            };
            // At resume only the newly exec'd agent may make the machine ready.
            if !self.ready
                && self.boot.is_none()
                && (h[4] != t::HELLO || id != 0 || body != b"version=1\0")
            {
                return Err("the prepared guest refused startup".into());
            }
            self.on_frame(h[4], id, body);
            at += 9 + len;
        }
        let rest = buf[at..].to_vec(); self.agent.splice(0..0, rest); Ok(())
    }
    fn on_frame(&mut self, kind: u8, id: u32, body: &[u8]) {
        if kind == t::HELLO {
            if self.ready { for (_, o) in std::mem::take(&mut self.ops) { self.fail(&o.req, "agent-unavailable", "the guest agent restarted"); } }
            self.ready = true;
            if let Some((req, _)) = self.boot.take() {
                let mut reply = json!({ "guest_ms": self.core.guest_us() / 1000.0, "instructions": self.core.counter(0) });
                if body == b"gate\0" {
                    reply["gate"] = json!(true);
                }
                self.reply(&req, reply, &[]);
            }
            return;
        }
        let Some(o) = self.ops.get_mut(&id) else { return };
        match (kind, &o.kind) {
            (t::ERR, _) => { let e = parse(body); let o = self.ops.remove(&id).unwrap(); self.fail(&o.req, if e.get("errno").is_some_and(|v| v == "2") { "not-found" } else { "io" }, e.get("message").map_or("guest error", |s| s)); }
            (t::STDOUT | t::STDERR, Kind::Exec { stream: true }) => { let j = json!({ "id": o.req, "stream": if kind == t::STDOUT { "stdout" } else { "stderr" } }); self.say(j, body); }
            (t::STDOUT, _) => o.out.push(body, o.cap),
            (t::STDERR, _) => o.err.push(body, o.cap),
            (t::DATA, Kind::List) => { let mut p = body.splitn(3, |b| *b == 0).map(|s| String::from_utf8_lossy(s).trim_end_matches('\0').to_owned()); let (a, b, c) = (p.next(), p.next(), p.next()); let j = json!({ "name": c, "type": a, "size": b.and_then(|s| s.parse::<u64>().ok()) }); o.out.head.extend_from_slice(j.to_string().as_bytes()); o.out.head.push(b'\n'); }
            (t::DATA, _) => { o.out.push(body, o.cap); if o.out.all > o.cap { let o = self.ops.remove(&id).unwrap(); self.frame(t::KILL, id, &[]); self.fail(&o.req, "invalid", "the file is larger than the limit"); } }
            _ => {
                let o = self.ops.remove(&id).unwrap();
                match o.kind {
                    Kind::Exec { .. } if kind == t::EXITED => {
                        let e = parse(body); let n = |k: &str| e.get(k).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
                        let errs = o.err.all.min((o.cap / 4).max(o.cap.saturating_sub(o.out.all))); let ((out, a), (err, b)) = (o.out.cut(o.cap - errs), o.err.cut(errs));  // the errors have a quarter of the room, and all that the output leaves free
                        self.reply(&o.req, json!({ "exit_code": n("code"), "signal": n("signal"), "timed_out": n("timedout") == 1 || o.late, "duration_ms": n("ms"), "left_out": a + b, "stdout_len": out.len() }), &[out, err].concat());
                    }
                    Kind::Sync(done) => self.reply(&o.req, done, &[]),
                    Kind::List => { let mut l: Vec<Value> = o.out.head.split(|b| *b == b'\n').filter_map(|l| serde_json::from_slice(l).ok()).collect(); l.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str())); self.reply(&o.req, json!({ "entries": l }), &[]); }
                    _ => self.reply(&o.req, json!({}), &o.out.head),
                }
            }
        }
    }

    // ---- requests ----
    fn handle(&mut self, (j, blob): Req) { if j["m"] == "net" { if self.net.len() < 512 { self.net.push_back(blob); } return; } let id = j["id"].clone(); if let Err((c, m)) = self.request(&id, &j, blob) { self.fail(&id, c, &m); } }
    fn request(&mut self, id: &Value, j: &Value, blob: Vec<u8>) -> Res<()> {
        let s = |k: &str| j[k].as_str(); let n = |k: &str, d: u64| j[k].as_u64().unwrap_or(d);
        if !self.ready && matches!(s("m"), Some("exec" | "read" | "write" | "list")) { return Err(("busy", "the machine is still starting".into())); }
        match s("m").unwrap_or("") {
            "exec" => {
                let mut a: Vec<(&str, String)> = match &j["command"] { Value::String(c) => vec![("cmd", c.clone())], Value::Array(v) if !v.is_empty() => v.iter().map(|x| x.as_str().map(|x| ("arg", x.to_owned()))).collect::<Option<_>>().ok_or(("invalid", "command must hold strings".to_owned()))?, _ => return invalid("command must be a string or a list") };
                let ms = n("timeout_ms", 30_000).clamp(1, 86_400_000); if !self.virt { a.push(("timeout", ms.to_string())); }  // a virtual clock jumps past any limit, so there the time of this computer counts
                if let Some(c) = s("cwd") { a.push(("cwd", c.into())); } if let Some(u) = j["uid"].as_u64() { a.push(("uid", u.to_string())); }
                if self.meta["mode"] == "desktop" { a.extend([("env", "DISPLAY=:0".into()), ("env", "HOME=/root".into())]); }
                for (k, v) in j["env"].as_object().unwrap_or(&Map::new()) { a.push(("env", format!("{k}={}", v.as_str().ok_or(("invalid", "env values must be strings".to_owned()))?))); }
                let op = self.start(id.clone(), Kind::Exec { stream: j["stream"] == true }, t::EXEC, &kv(&a)?, n("max_output_bytes", 1 << 20) as usize, if self.virt { ms } else { ms + 5000 });
                for c in blob.chunks(32768) { self.frame(t::STDIN, op, c); } self.frame(t::STDIN_EOF, op, &[]);
            }
            "cancel" => { if let Some(k) = self.ops.iter().find(|(_, o)| o.req == j["target"]).map(|(k, _)| *k) { self.ops.remove(&k); self.frame(t::KILL, k, &[]); } self.waits.retain(|w| w.req != j["target"]); self.reply(id, json!({}), &[]); }
            "read" => { let max = n("max_bytes", 64 << 20); let b = kv(&[("path", s("path").unwrap_or("").into()), ("max", max.to_string())])?; self.start(id.clone(), Kind::Read, t::READ, &b, max as usize, 60_000); }
            "list" => { let b = kv(&[("path", s("path").unwrap_or("").into())])?; self.start(id.clone(), Kind::List, t::LIST, &b, 0, 30_000); }
            "write" => {
                let mut a = vec![("path", s("path").unwrap_or("").to_owned()), ("size", blob.len().to_string()), ("mkdirs", "1".into())]; if let Some(m) = s("mode") { if m.is_empty() || !m.bytes().all(|b| (b'0'..=b'7').contains(&b)) { return invalid("mode must be octal, for example 755"); } a.push(("mode", m.into())); }
                let op = self.start(id.clone(), Kind::Write, t::WRITE, &kv(&a)?, 0, 60_000); for c in blob.chunks(32768) { self.frame(t::DATA_IN, op, c); }
            }
            "snapshot" => {
                if s("label").is_some_and(|l| l.chars().count() > 100) { return invalid("a name has at most 100 characters"); }
                if let Some(l) = s("label") && l.strip_prefix("snap-").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())) { return invalid(format!("{l:?} looks like the number of a snapshot. Take another name")); }
                self.whole_messages()?; let a = Instant::now(); let s = self.snaps.take(&mut self.core, s("label").unwrap_or("")); let mut r = info(&s); r["took_ms"] = json!(a.elapsed().as_secs_f64() * 1000.0); self.reply(id, r, &[]);
            }
            "snapshots" => { let l: Vec<_> = self.snaps.all.iter().map(|s| info(s)).collect(); self.reply(id, json!({ "snapshots": l }), &[]); }
            "delete_snapshot" => { let ok = self.snaps.delete(s("snapshot").unwrap_or("")); self.reply(id, json!({ "deleted": ok }), &[]); }
            "restore" => {
                let snap = self.find(j)?; let mut done = info(&snap); let a = Instant::now(); let pages = self.snaps.restore(&mut self.core, &snap).map_err(|e| ("io", e))?; let ms = a.elapsed().as_secs_f64() * 1000.0;
                for (_, o) in std::mem::take(&mut self.ops) { self.fail(&o.req, "restored", "the machine went back to a snapshot"); } for w in std::mem::take(&mut self.waits) { self.fail(&w.req, "restored", "the machine went back to a snapshot"); }
                self.to_guest.clear(); self.partial = false; self.net.clear(); self.agent.clear(); self.t0 = Instant::now(); self.skew_us = snap.guest_us; self.fb_us = snap.guest_us; self.busy_us = snap.guest_us;
                done["restore_ms"] = json!(ms); done["pages"] = json!(pages); self.sync(id.clone(), done);
            }
            "export" => { let snap = if j["snapshot"].is_null() { self.whole_messages()?; let s = self.snaps.take(&mut self.core, "export"); self.snaps.delete(&s.id); s } else { self.find(j)? }; let (mut meta, data) = Snapshots::dump(&snap); for (k, v) in self.meta.as_object().unwrap() { meta[k] = v.clone(); } let mut r = info(&snap); r["from"] = meta; self.reply(id, r, &data); }
            "screenshot" => {
                let (x, y) = (n("x", 0) as usize, n("y", 0) as usize); let (w, h) = (n("width", (self.core.width.saturating_sub(x)) as u64) as usize, n("height", (self.core.height.saturating_sub(y)) as u64) as usize);
                if w == 0 || h == 0 || x.checked_add(w).is_none_or(|v| v > self.core.width) || y.checked_add(h).is_none_or(|v| v > self.core.height) { return invalid("the region is outside the screen"); }
                let mut out = vec![]; { let mut e = png::Encoder::new(&mut out, w as u32, h as u32); e.set_color(png::ColorType::Rgb); e.set_depth(png::BitDepth::Eight); e.set_compression(png::Compression::Fast); let mut wr = e.write_header().map_err(|e| ("io", e.to_string()))?; wr.write_image_data(&self.core.rgb(x, y, w, h)).map_err(|e| ("io", e.to_string()))?; }
                self.reply(id, json!({ "width": w, "height": h, "pointer": [self.pointer.0, self.pointer.1] }), &out);
            }
            "input" => { self.holds += 1; let r = j["actions"].as_array().ok_or(("invalid", "actions must be a list".to_owned())).and_then(|l| { let steps = l.iter().map(|a| self.plan(a)).collect::<Res<Vec<_>>>()?; steps.into_iter().flatten().try_for_each(|s| self.play(s)) }); self.holds -= 1; r?; self.reply(id, json!({}), &[]); }
            "idle" => { let from = self.core.guest_us(); self.waits.push(Wait { req: id.clone(), from, quiet_us: n("quiet_ms", 100) as f64 * 1000.0, deadline: Instant::now() + Duration::from_millis(n("timeout_ms", 10_000)) }); }
            "serial_in" => { self.to_guest.push_back((0, blob)); }
            "serial" => { let b = self.serial.clone(); self.reply(id, json!({}), &b); }
            "stats" => { let c = |i| self.core.counter(i); self.reply(id, json!({ "instructions": c(0), "guest_ms": self.core.guest_us() / 1000.0, "mips": self.mips.round(), "idle": !self.busy, "traps": c(4), "interrupts": c(5), "snapshots": self.snaps.all.len(), "compiled_blocks": c(8), "machine": self.meta }), &[]); }
            m => return invalid(format!("unknown request {m:?}")),
        }
        Ok(())
    }
    fn find(&self, j: &Value) -> Res<Rc<Snapshot>> {
        let k = j["snapshot"].as_str().unwrap_or(""); let known = || self.snaps.all.iter().rev().take(20).rev().map(|s| if s.label.is_empty() { s.id.clone() } else { format!("{} {:?}", s.id, s.label) }).collect::<Vec<_>>().join(", ");
        self.snaps.get(k).ok_or_else(|| ("not-found", format!("no snapshot {k:?}. {}", if self.snaps.all.is_empty() { "This machine has none yet".into() } else { let n = self.snaps.all.len(); format!("{}: {}", if n > 20 { format!("The newest 20 of {n}") } else { "Snapshots".into() }, known()) })))
    }

    // ---- input ----
    /// Checks one action and turns it into steps, so that a bad action sends nothing.
    fn plan(&self, a: &Value) -> Res<Vec<Step>> {
        let pt = |x: &Value, y: &Value| -> Res<Step> { match (x.as_f64(), y.as_f64()) { (Some(x), Some(y)) if x >= 0.0 && y >= 0.0 && x < self.core.width as f64 && y < self.core.height as f64 => Ok(Step::Move(x as u32, y as u32)), _ => invalid(format!("({x}, {y}) is outside the {}x{} screen", self.core.width, self.core.height)) } };
        let button = || match a["button"].as_str() { None | Some("left") => Ok(0x110), Some("right") => Ok(0x111), Some("middle") => Ok(0x112), Some(b) => invalid(format!("unknown button {b:?}")) };
        Ok(match a["type"].as_str().unwrap_or("") {
            "move" => vec![pt(&a["x"], &a["y"])?, Step::Wait(10.0)],
            "click" => { let (b, mut v) = (button()?, vec![pt(&a["x"], &a["y"])?, Step::Wait(10.0)]); for _ in 0..a["count"].as_u64().unwrap_or(1).clamp(1, 3) { v.extend([Step::Pointer(b, 1), Step::Wait(20.0), Step::Pointer(b, 0), Step::Wait(30.0)]); } v }
            "drag" => {
                let b = button()?; let (from, to) = (pt(&a["x"], &a["y"])?, pt(&a["to_x"], &a["to_y"])?); let (Step::Move(x0, y0), Step::Move(x1, y1)) = (&from, &to) else { unreachable!() }; let (x0, y0, x1, y1) = (*x0 as i64, *y0 as i64, *x1 as i64, *y1 as i64);
                let mut v = vec![from, Step::Wait(10.0), Step::Pointer(b, 1), Step::Wait(30.0)]; for i in 1..=8 { v.extend([Step::Move((x0 + (x1 - x0) * i / 8) as u32, (y0 + (y1 - y0) * i / 8) as u32), Step::Wait(10.0)]); } v.extend([Step::Pointer(b, 0), Step::Wait(30.0)]); v
            }
            "scroll" => { let n = a["notches"].as_i64().unwrap_or(3).clamp(-50, 50); let mut v = vec![pt(&a["x"], &a["y"])?, Step::Wait(10.0)]; for _ in 0..n.abs() { v.extend([Step::Wheel(if n > 0 { -1 } else { 1 }), Step::Wait(15.0)]); } v }
            "type" => { let mut v = vec![]; for c in a["text"].as_str().ok_or(("invalid", "text is missing".to_owned()))?.replace("\r\n", "\n").chars() { let (k, shift) = keys::char_key(c).map_err(|e| ("unsupported", e))?; if shift { v.push(Step::Key(42, 1)); } v.extend([Step::Key(k, 1), Step::Key(k, 0)]); if shift { v.push(Step::Key(42, 0)); } v.push(Step::Wait(4.0)); } v }
            "key" => { let c = keys::chord(a["keys"].as_str().unwrap_or("")).map_err(|e| ("invalid", e))?; let mut v: Vec<_> = c.iter().map(|k| Step::Key(*k, 1)).collect(); v.push(Step::Wait(15.0)); v.extend(c.iter().rev().map(|k| Step::Key(*k, 0))); v.push(Step::Wait(15.0)); v }
            "wait" => vec![Step::Wait(a["ms"].as_f64().unwrap_or(100.0).clamp(0.0, 4000.0))],
            k => return invalid(format!("unknown action type {k:?}")),
        })
    }
    fn play(&mut self, s: Step) -> Res<()> {
        let c = &mut self.core; let scale = |v: u32, m: usize| ((v as f64 * 32767.0) / (m - 1) as f64).ceil().min(32767.0) as i32;
        match s {
            Step::Wait(ms) => return self.settle(ms),
            Step::Move(x, y) => { self.pointer = (x, y); let (w, h) = (c.width, c.height); c.input(1, 3, 0, scale(x, w)); c.input(1, 3, 1, scale(y, h)); c.input(1, 0, 0, 0); }
            Step::Pointer(b, v) => { c.input(1, 1, b, v); c.input(1, 0, 0, 0); }
            Step::Wheel(v) => { c.input(1, 2, 8, v); c.input(1, 0, 0, 0); }
            Step::Key(k, v) => { c.input(0, 1, k, v); c.input(0, 0, 0, 0); }
        }
        Ok(())
    }
}
enum Step { Move(u32, u32), Pointer(u32, i32), Wheel(i32), Key(u32, i32), Wait(f64) }
fn info(s: &Snapshot) -> Value { json!({ "snapshot": s.id, "label": s.label, "created_ms": s.created_ms }) }
fn kv(l: &[(&str, String)]) -> Res<Vec<u8>> { let mut v = vec![]; for (k, x) in l { if x.contains('\0') { return invalid(format!("{k} contains a NUL byte")); } v.extend_from_slice(format!("{k}={x}\0").as_bytes()); } if v.len() > MAX_FRAME { return invalid("the command, its arguments and its environment are larger than 1 MiB"); } Ok(v) }
fn parse(b: &[u8]) -> HashMap<String, String> { String::from_utf8_lossy(b).split('\0').filter_map(|s| s.split_once('=')).map(|(k, v)| (k.into(), v.into())).collect() }
#[cfg(test)]
mod tests {
    use super::*;
    /// Pieces of any size, limits of any size, and lines and letters of any length: nothing is lost without being counted.
    #[test] fn long_output() {
        let mut seed = 7u64; let mut rnd = |n: usize| { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (seed >> 33) as usize % n };
        for round in 0..20_000 {
            let (cap, width) = (1 + rnd(300), 1 + rnd(40)); let mut whole = String::new(); for i in 0..rnd(500) { whole.push(if i % width == width - 1 && round % 3 > 0 { '\n' } else { ['a', 'é', '✓', '🤿'][rnd(4)] }); }
            let mut k = Kept::default(); let mut rest = whole.as_bytes(); while !rest.is_empty() { let (a, b) = rest.split_at(1 + rnd(rest.len().min(64))); k.push(a, cap); rest = b; }
            let n = 1 + rnd(cap); let (out, gone) = k.cut(n); let out = String::from_utf8(out).expect("letters stay whole"); if whole.len() <= n { assert_eq!((out, gone), (whole, 0)); continue; }
            let mark = format!("[scuba: {gone} bytes left out here]\n"); let (a, z) = out.split_once(&mark).expect("it says what is missing"); assert!(whole.ends_with(z)); let a = if a.len() + z.len() + gone == whole.len() { a } else { a.strip_suffix('\n').unwrap() }; assert!(whole.starts_with(a));
            assert_eq!(a.len() + z.len() + gone, whole.len()); assert!(a.len() + z.len() <= n && a.len() + z.len() + 8 >= n / 2, "{} and {} of {n}", a.len(), z.len());
        }
    }
}

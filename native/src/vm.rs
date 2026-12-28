//! The parent's handle on a machine process.
use crate::{net, wire};
use serde_json::{Value, json};
use std::{collections::HashMap, io::Write, process::{Child, ChildStdin, Command, Stdio}, sync::{Arc, Mutex, atomic::{AtomicU64, Ordering}, mpsc}, time::Duration};

#[derive(Debug, Clone)]
pub struct Error { pub code: String, pub message: String }
impl std::fmt::Display for Error { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { write!(f, "{}: {}", self.code, self.message) } }
pub fn err<T>(code: &str, message: impl Into<String>) -> Result<T, Error> { Err(Error { code: code.into(), message: message.into() }) }

#[derive(Clone, Default)]
pub struct Options { pub desktop: bool, pub ram_mib: Option<u64>, pub width: Option<u64>, pub height: Option<u64>, pub virtual_clock: bool, pub cmdline: String, pub dist: Option<String>, pub allow: Vec<net::Rule>, pub no_os_sandbox: bool, pub no_jit: bool, pub prepared: bool }
type Reply = (Value, Vec<u8>);
type Sink = Box<dyn FnMut(&str, &[u8]) + Send>;
#[derive(Default)]
struct Shared { calls: HashMap<u64, mpsc::Sender<Reply>>, streams: HashMap<u64, Sink>, exit: Option<String>, serial: Option<Sink> }
pub struct Vm { shared: Arc<Mutex<Shared>>, stdin: Arc<Mutex<ChildStdin>>, child: Mutex<Child>, next: AtomicU64, pub options: Options, pub boot: Value }
pub struct Exec { pub exit_code: i64, pub signal: i64, pub timed_out: bool, pub left_out: u64, pub duration_ms: i64, pub stdout: Vec<u8>, pub stderr: Vec<u8> }

impl Vm {
    pub fn boot(mut o: Options) -> Result<Vm, Error> {
        // Never retry work. Only the boot handshake can fall back, in a new process.
        if o.prepared {
            if let Ok(vm) = Vm::start(o.clone(), &Value::Null, &[], None) {
                return Ok(vm);
            }
            o.prepared = false;
        }
        Vm::start(o, &Value::Null, &[], None)
    }
    pub fn boot_with_serial(o: Options, serial: Sink) -> Result<Vm, Error> { Vm::start(o, &json!(null), &[], Some(serial)) }
    /// A copy of a running machine, or of one of its snapshots, in a new process, and the snapshot that it was made from.
    pub fn fork(&self, snapshot: Option<&str>) -> Result<(Vm, Value), Error> { let (r, data) = self.call(json!({ "m": "export", "snapshot": snapshot }), &[], 30_000)?; let v = Vm::start(self.options.clone(), &r["from"], &data, None)?; Ok((v, json!({ "snapshot": r["snapshot"], "label": r["label"] }))) }
    fn start(o: Options, from: &Value, data: &[u8], serial: Option<Sink>) -> Result<Vm, Error> {
        let io = |e: std::io::Error| Error { code: "io".into(), message: e.to_string() };
        let mut cmd = Command::new(std::env::current_exe().map_err(io)?); cmd.arg("vm").env_clear().stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(io)?; let (mut stdin, mut stdout, mut stderr) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let cfg = json!({ "mode": if o.desktop { "desktop" } else { "shell" }, "ram_mib": o.ram_mib, "width": o.width, "height": o.height, "clock": if o.virtual_clock { "virtual" } else { "wall" }, "cmdline": o.cmdline, "dist": o.dist, "net": !o.allow.is_empty(), "os_sandbox": !o.no_os_sandbox, "jit": !o.no_jit, "prepared": o.prepared, "from": from });
        let _ = wire::send(&mut stdin, &cfg, data);  // a child that already failed explains itself on stderr
        let shared = Arc::new(Mutex::new(Shared { serial, ..Default::default() })); let stdin = Arc::new(Mutex::new(stdin)); let (tx, rx) = mpsc::channel(); shared.lock().unwrap().calls.insert(0, tx);
        let guest = stdin.clone(); let to_net = (!o.allow.is_empty()).then(|| net::start(o.allow.clone(), Box::new(move |f| wire::send(&mut *guest.lock().unwrap(), &json!({ "m": "net" }), f).is_ok())));
        let s = shared.clone();
        std::thread::spawn(move || {
            while let Ok((j, b)) = wire::recv(&mut stdout) {
                match j["event"].as_str() {
                    Some("net") => { if let Some(n) = &to_net { n.frame(b); } }
                    Some("serial") => { let mut s = s.lock().unwrap(); if let Some(f) = &mut s.serial { f("serial", &b); } }
                    Some("exit") => { s.lock().unwrap().exit = Some(format!("the machine stopped: {}. {}", j["reason"].as_str().unwrap_or(""), if j["reason"] == "poweroff" { "" } else { j["message"].as_str().unwrap_or("") })); }
                    _ => { let (id, mut s) = (j["id"].as_u64().unwrap_or(u64::MAX), s.lock().unwrap()); if let Some(k) = j["stream"].as_str() { if let Some(f) = s.streams.get_mut(&id) { f(k, &b); } } else if let Some(tx) = s.calls.remove(&id) { s.streams.remove(&id); let _ = tx.send((j, b)); } }
                }
            }
            let mut why = String::new(); let _ = std::io::Read::read_to_string(&mut stderr, &mut why); let mut s = s.lock().unwrap();
            if s.exit.is_none() { s.exit = Some(if why.trim().is_empty() { "the machine process ended".into() } else { why.trim().trim_start_matches("scuba: ").into() }); } s.calls.clear(); s.streams.clear();
        });
        let mut vm = Vm { shared, stdin, child: Mutex::new(child), next: AtomicU64::new(1), options: o, boot: json!({}) };
        let t = std::time::Instant::now(); let (mut b, _) = vm.wait(0, &rx, 65_000)?;
        if vm.options.desktop && from.is_null() { let r = vm.exec(json!({ "command": "i=0; while [ ! -e /run/desktop-ready ]; do i=$((i+1)); [ $i -gt 3000 ] && exit 1; sleep 0.01; done", "timeout_ms": 60_000 }), &[], None)?; if r.exit_code != 0 { return err("io", "the desktop did not start"); } }
        b["boot_ms"] = json!((t.elapsed().as_secs_f64() * 1000.0).round()); b.as_object_mut().unwrap().remove("id"); vm.boot = b; Ok(vm)
    }
    fn wait(&self, id: u64, rx: &mpsc::Receiver<Reply>, ms: u64) -> Result<Reply, Error> {
        match rx.recv_timeout(Duration::from_millis(ms)) {
            Ok((j, b)) => if let Some(e) = j.get("error") { err(e["code"].as_str().unwrap_or("io"), e["message"].as_str().unwrap_or("")) } else { Ok((j, b)) },
            Err(mpsc::RecvTimeoutError::Timeout) => { self.shared.lock().unwrap().calls.remove(&id); err("timeout", "the machine process did not answer in time") }
            Err(_) => err("exited", self.exited().unwrap_or_else(|| "the machine process ended".into())),
        }
    }
    pub fn exited(&self) -> Option<String> { self.shared.lock().unwrap().exit.clone() }
    /// Reserves an id, so that another thread can cancel the call.
    pub fn id(&self) -> u64 { self.next.fetch_add(1, Ordering::Relaxed) }
    pub fn call(&self, j: Value, blob: &[u8], ms: u64) -> Result<Reply, Error> { self.call_as(self.id(), j, blob, ms, None) }
    pub fn call_as(&self, id: u64, mut j: Value, blob: &[u8], ms: u64, stream: Option<Sink>) -> Result<Reply, Error> {
        let (tx, rx) = mpsc::channel(); j["id"] = json!(id);
        { let mut s = self.shared.lock().unwrap(); if let Some(e) = &s.exit { return err("exited", e.clone()); } s.calls.insert(id, tx); if let Some(f) = stream { s.streams.insert(id, f); } }
        if wire::send(&mut *self.stdin.lock().unwrap(), &j, blob).is_err() { std::thread::sleep(Duration::from_millis(50)); return err("exited", self.exited().unwrap_or_else(|| "the machine process ended".into())); }
        self.wait(id, &rx, ms)
    }
    pub fn exec(&self, j: Value, stdin: &[u8], stream: Option<Sink>) -> Result<Exec, Error> { self.exec_as(self.id(), j, stdin, stream) }
    pub fn exec_as(&self, id: u64, mut j: Value, stdin: &[u8], stream: Option<Sink>) -> Result<Exec, Error> {
        j["m"] = json!("exec"); j["stream"] = json!(stream.is_some()); let ms = j["timeout_ms"].as_u64().unwrap_or(30_000) + 10_000;
        let (r, mut out) = self.call_as(id, j, stdin, ms, stream)?; let e = out.split_off((r["stdout_len"].as_u64().unwrap_or(0) as usize).min(out.len())); let n = |k: &str| r[k].as_i64().unwrap_or(0);
        Ok(Exec { exit_code: n("exit_code"), signal: n("signal"), timed_out: r["timed_out"] == true, left_out: r["left_out"].as_u64().unwrap_or(0), duration_ms: n("duration_ms"), stdout: out, stderr: e })
    }
    pub fn cancel(&self, target: u64) { let _ = self.call(json!({ "m": "cancel", "target": target }), &[], 2000); self.shared.lock().unwrap().calls.remove(&target); }
    pub fn windows(&self) -> Result<Vec<Value>, Error> {
        if !self.options.desktop { return Ok(vec![]); }
        let r = self.exec(json!({ "command": ["scuba-windows"], "timeout_ms": 5000 }), &[], None)?;
        Ok(String::from_utf8_lossy(&r.stdout).lines().filter_map(|l| { let f: Vec<_> = l.splitn(7, '\t').collect(); let n = |i: usize| f[i].parse::<i64>().unwrap_or(0); (f.len() == 7).then(|| json!({ "title": f[6], "x": n(1), "y": n(2), "width": n(3), "height": n(4), "focused": f[5] == "1" })) }).collect())
    }
    pub fn serial_in(&self, b: &[u8]) -> bool { wire::send(&mut *self.stdin.lock().unwrap(), &json!({ "m": "serial_in" }), b).is_ok() }
    /// Always works, also when the guest hangs.
    pub fn kill(&self) { let mut c = self.child.lock().unwrap(); let _ = c.kill(); let _ = c.wait(); }
}
impl Drop for Vm { fn drop(&mut self) { let _ = self.stdin.lock().map(|mut s| s.flush()); self.kill(); } }

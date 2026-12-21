//! Opt-in network for a guest. The guest talks to a small TCP/IP stack here, never to the host's network.
//! DNS answers come from the allowlist: each allowed name gets a made-up address, and a connection to that address
//! goes to the name. The guest cannot reach an address that it did not get this way.
use smoltcp::{iface::{Config, Interface, SocketHandle, SocketSet}, phy::{Device, DeviceCapabilities, Medium, RxToken, TxToken}, socket::{tcp, udp}, time::Instant as Clock, wire::{EthernetAddress, IpAddress, IpCidr, IpListenEndpoint, Ipv4Address}};
use std::{collections::{HashMap, VecDeque}, io::{Read, Write}, net::{IpAddr, Ipv4Addr, Shutdown, TcpStream, ToSocketAddrs}, sync::mpsc::{self, Receiver, Sender, SyncSender, TrySendError}, time::{Duration, Instant}};

const GATEWAY: Ipv4Addr = Ipv4Addr::new(10, 0, 2, 2);
const DNS: Ipv4Addr = Ipv4Addr::new(10, 0, 2, 3);
const POOL: u32 = 0xc612_0001;  // 198.18.0.1, a range that is reserved for tests
const MAX_FLOWS: usize = 128;
const WINDOW: usize = 64 * 1024;

/// `example.com`, `*.example.com:8443`, `10.0.0.5:22` or `*`. Without a port: 80 and 443.
#[derive(Clone, Debug, PartialEq)]
pub struct Rule { host: String, port: Option<u16> }
impl Rule {
    pub fn parse(s: &str) -> Result<Rule, String> {
        let (h, p) = match s.rsplit_once(':') { Some((h, p)) => (h, Some(p.parse().ok().filter(|p| *p > 0).ok_or(format!("bad port in {s:?}"))?)), None => (s, None) };
        let host = if h.starts_with('*') { h } else { h.strip_suffix('.').unwrap_or(h) }.to_ascii_lowercase(); let name = host.strip_prefix("*.").unwrap_or(&host);
        if host != "*" && (name.is_empty() || !name.split('.').all(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))) { return Err(format!("bad host in {s:?}: write a host name, not a URL")); }
        Ok(Rule { host, port: p })
    }
    fn host_ok(&self, h: &str) -> bool { self.host == h || (self.host == "*" && h.parse::<IpAddr>().is_err()) || self.host.strip_prefix('*').is_some_and(|s| s.starts_with('.') && h.len() > s.len() && h.ends_with(s)) }
    fn ok(&self, h: &str, port: u16) -> bool { self.host_ok(h) && self.port.map_or(port == 80 || port == 443, |p| p == port) }
    /// True when this rule permits all that `other` permits.
    pub fn covers(&self, o: &Rule) -> bool { (self.host == o.host || (o.host != "*" && self.host_ok(o.host.trim_start_matches("*.")) ) || (o.host.starts_with("*.") && self.host_ok(&o.host[1..]))) && match (self.port, o.port) { (a, b) if a == b => true, (None, Some(p)) => p == 80 || p == 443, _ => false } && !(o.host.starts_with("*.") && !self.host.starts_with('*')) }
}
impl std::fmt::Display for Rule { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { match self.port { Some(p) => write!(f, "{}:{p}", self.host), None => write!(f, "{}", self.host) } } }

/// Addresses on the operator's own network. Only a rule with that exact address or name-and-port opts in.
fn private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => a.is_private() || a.is_loopback() || a.is_link_local() || a.is_unspecified() || a.is_broadcast() || a.is_multicast() || a.octets()[0] == 0 || (a.octets()[0] == 100 && a.octets()[1] & 0xc0 == 64) || (a.octets()[0] == 198 && a.octets()[1] & 0xfe == 18) || a.octets()[0] >= 240,
        IpAddr::V6(a) => a.to_ipv4().is_some_and(|v| private(v.into())) || a.is_loopback() || a.is_unspecified() || a.is_multicast() || a.segments()[0] & 0xfe00 == 0xfc00 || a.segments()[0] & 0xffc0 == 0xfe80 || a.segments()[0] == 0x64 || a.segments()[0] == 0x2002,
    }
}

enum Event { Stop, Frame(Vec<u8>), Up(u64, SyncSender<Vec<u8>>, TcpStream), Down(u64), Data(u64, Vec<u8>), Eof(u64), Room }
/// The network of one guest. It stops, and closes its connections, when this value is dropped.
pub struct Net(Sender<Event>);
impl Drop for Net { fn drop(&mut self) { let _ = self.0.send(Event::Stop); } }
/// macOS refuses to shut down both directions when the peer has closed one, so do them one at a time.
pub fn hang_up(s: &TcpStream) { let _ = s.shutdown(Shutdown::Write); let _ = s.shutdown(Shutdown::Read); }
impl Net { pub fn frame(&self, f: Vec<u8>) { let _ = self.0.send(Event::Frame(f)); } }
pub fn start(rules: Vec<Rule>, to_guest: Box<dyn Fn(&[u8]) -> bool + Send>) -> Net { let (tx, rx) = mpsc::channel(); let me = tx.clone(); std::thread::spawn(move || Stack::new(rules, me).run(&rx, &*to_guest)); Net(tx) }

#[derive(Default)]
struct Wire { rx: VecDeque<Vec<u8>>, tx: Vec<Vec<u8>> }
struct Rx(Vec<u8>); struct Tx<'a>(&'a mut Vec<Vec<u8>>);
impl RxToken for Rx { fn consume<R, F: FnOnce(&[u8]) -> R>(self, f: F) -> R { f(&self.0) } }
impl TxToken for Tx<'_> { fn consume<R, F: FnOnce(&mut [u8]) -> R>(self, n: usize, f: F) -> R { let mut b = vec![0; n]; let r = f(&mut b); self.0.push(b); r } }
impl Device for Wire {
    type RxToken<'a> = Rx; type TxToken<'a> = Tx<'a>;
    fn receive(&mut self, _: Clock) -> Option<(Rx, Tx<'_>)> { let f = self.rx.pop_front()?; Some((Rx(f), Tx(&mut self.tx))) }
    fn transmit(&mut self, _: Clock) -> Option<Tx<'_>> { (self.tx.len() < 256).then(|| Tx(&mut self.tx)) }
    fn capabilities(&self) -> DeviceCapabilities { let mut c = DeviceCapabilities::default(); c.medium = Medium::Ethernet; c.max_transmission_unit = 1514; c }
}

struct Flow { socket: SocketHandle, key: (u16, Ipv4Addr, u16), host: String, up: Option<(SyncSender<Vec<u8>>, TcpStream)>, connecting: bool, inbox: VecDeque<Vec<u8>>, remote_eof: bool, outbox: Option<Vec<u8>>, guest_eof: bool, born: Instant, credit: std::sync::Arc<std::sync::atomic::AtomicUsize> }
struct Stack { rules: Vec<Rule>, me: Sender<Event>, dev: Wire, iface: Interface, sockets: SocketSet<'static>, dns: SocketHandle, names: HashMap<String, Ipv4Addr>, addrs: HashMap<Ipv4Addr, String>, flows: HashMap<u64, Flow>, next: u64, t0: Instant }

impl Drop for Stack { fn drop(&mut self) { for f in self.flows.values() { if let Some((_, s)) = &f.up { hang_up(s); } } } }
impl Stack {
    fn new(rules: Vec<Rule>, me: Sender<Event>) -> Stack {
        let mut dev = Wire::default(); let mut cfg = Config::new(EthernetAddress([0x52, 0x55, 10, 0, 2, 2]).into()); cfg.random_seed = u64::from_le_bytes(crate::random());
        let mut iface = Interface::new(cfg, &mut dev, Clock::ZERO);
        iface.update_ip_addrs(|a| { for ip in [GATEWAY, DNS] { let _ = a.push(IpCidr::new(IpAddress::Ipv4(ip), 24)); } }); iface.set_any_ip(true); let _ = iface.routes_mut().add_default_ipv4_route(GATEWAY);
        let mut sockets = SocketSet::new(vec![]); let buf = || udp::PacketBuffer::new(vec![udp::PacketMetadata::EMPTY; 16], vec![0; 8192]); let mut s = udp::Socket::new(buf(), buf()); s.bind(IpListenEndpoint { addr: Some(IpAddress::Ipv4(DNS)), port: 53 }).unwrap(); let dns = sockets.add(s);
        Stack { rules, me, dev, iface, sockets, dns, names: HashMap::new(), addrs: HashMap::new(), flows: HashMap::new(), next: 1, t0: Instant::now() }
    }
    fn run(mut self, rx: &Receiver<Event>, to_guest: &dyn Fn(&[u8]) -> bool) {
        let mut wait = Duration::from_millis(500);
        loop {
            let mut next = rx.recv_timeout(wait).ok(); while let Some(e) = next { if matches!(e, Event::Stop) { return; } self.event(e); next = rx.try_recv().ok(); }
            for _ in 0..4 { let now = Clock::from_micros(self.t0.elapsed().as_micros() as i64); self.iface.poll(now, &mut self.dev, &mut self.sockets); self.lookup(); let more = self.pump(); for f in self.dev.tx.drain(..) { if !to_guest(&f) { return; } } if !more { break; } }
            let now = Clock::from_micros(self.t0.elapsed().as_micros() as i64); wait = self.iface.poll_delay(now, &self.sockets).map_or(Duration::from_millis(500), |d| Duration::from_micros(d.total_micros()).clamp(Duration::from_micros(200), Duration::from_millis(500)));
        }
    }
    fn event(&mut self, e: Event) {
        match e {
            Event::Frame(f) => { if self.dev.rx.len() < 1024 { self.syn(&f); self.dev.rx.push_back(f); } }
            Event::Up(id, tx, s) => match self.flows.get_mut(&id) { Some(f) => { f.up = Some((tx, s)); f.connecting = false; } None => hang_up(&s) },
            Event::Down(id) => { if let Some(f) = self.flows.remove(&id) { self.sockets.get_mut::<tcp::Socket>(f.socket).abort(); self.iface.poll(Clock::from_micros(self.t0.elapsed().as_micros() as i64), &mut self.dev, &mut self.sockets); self.sockets.remove(f.socket); } }
            Event::Data(id, b) => { if let Some(f) = self.flows.get_mut(&id) { f.inbox.push_back(b); } }
            Event::Eof(id) => { if let Some(f) = self.flows.get_mut(&id) { f.remote_eof = true; } }
            Event::Room | Event::Stop => {}
        }
    }
    /// Opens a listening socket for a new, permitted connection. Without one the stack answers with a reset.
    fn syn(&mut self, f: &[u8]) {
        if f.len() < 54 || f[12..14] != [8, 0] || f[14] >> 4 != 4 || f[23] != 6 { return; }
        let t = 14 + usize::from(f[14] & 15) * 4; let Some(h) = f.get(t..t + 14) else { return }; if h[13] & 0x12 != 2 { return; }
        let (dst, sport, dport) = (Ipv4Addr::new(f[30], f[31], f[32], f[33]), u16::from_be_bytes([h[0], h[1]]), u16::from_be_bytes([h[2], h[3]])); let key = (sport, dst, dport);
        if self.flows.values().any(|x| x.key == key) { return; }
        let host = self.addrs.get(&dst).cloned().unwrap_or_else(|| dst.to_string());
        if !self.rules.iter().any(|r| r.ok(&host, dport)) { eprintln!("scuba: network: blocked {host}:{dport}"); return; }
        if self.flows.len() >= MAX_FLOWS { eprintln!("scuba: network: too many connections"); return; }
        let mut s = tcp::Socket::new(tcp::SocketBuffer::new(vec![0; WINDOW]), tcp::SocketBuffer::new(vec![0; WINDOW])); s.set_nagle_enabled(false); s.set_timeout(Some(smoltcp::time::Duration::from_secs(120))); s.set_keep_alive(Some(smoltcp::time::Duration::from_secs(30)));
        if s.listen(IpListenEndpoint { addr: Some(IpAddress::Ipv4(Ipv4Address::from(dst))), port: dport }).is_err() { return; }
        let id = self.next; self.next += 1; self.flows.insert(id, Flow { socket: self.sockets.add(s), key, host, up: None, connecting: false, inbox: VecDeque::new(), remote_eof: false, outbox: None, guest_eof: false, born: Instant::now(), credit: Default::default() });
    }
    /// Moves bytes between guest sockets and host sockets. Returns true when the stack has new work.
    fn pump(&mut self) -> bool {
        let (mut more, mut dead) = (false, vec![]);
        for (id, f) in &mut self.flows {
            let s = self.sockets.get_mut::<tcp::Socket>(f.socket);
            if s.state() == tcp::State::Listen { if f.born.elapsed() > Duration::from_secs(10) { dead.push(*id); } continue; }
            if !s.is_open() || s.state() == tcp::State::TimeWait { dead.push(*id); continue; }
            if f.up.is_none() { if !f.connecting && s.may_send() { f.connecting = true; let exact = self.rules.iter().any(|r| r.host == f.host && (r.port == Some(f.key.2) || f.host.parse::<IpAddr>().is_ok())); connect(*id, f.host.clone(), f.key.2, exact, self.me.clone(), f.credit.clone()); } continue; }
            let (tx, host) = f.up.as_ref().unwrap();
            loop {  // guest to host. A full channel leaves the data in the socket, so its window closes
                if f.outbox.is_none() && s.can_recv() { let mut b = vec![0; 16384]; if let Ok(n) = s.recv_slice(&mut b) && n > 0 { b.truncate(n); f.outbox = Some(b); more = true; } }
                match f.outbox.take() { None => break, Some(b) => match tx.try_send(b) { Ok(()) => {} Err(TrySendError::Full(b)) => { f.outbox = Some(b); break; } Err(TrySendError::Disconnected(_)) => { s.abort(); break; } } }
            }
            if !s.may_recv() && !s.can_recv() && f.outbox.is_none() && !f.guest_eof { f.guest_eof = tx.try_send(vec![]).is_ok(); }  // an empty message means end of stream
            while let Some(b) = f.inbox.front_mut() { match s.send_slice(b) { Ok(0) | Err(_) => break, Ok(n) => { more = true; f.credit.fetch_sub(n, std::sync::atomic::Ordering::Release); if n == b.len() { f.inbox.pop_front(); } else { b.drain(..n); break; } } } }
            if f.remote_eof && f.inbox.is_empty() && s.may_send() { s.close(); more = true; let _ = host; }
        }
        for id in dead { if let Some(f) = self.flows.remove(&id) { self.sockets.remove(f.socket); if let Some((_, s)) = f.up { hang_up(&s); } } }
        more
    }
    fn lookup(&mut self) {
        loop {
            let s = self.sockets.get_mut::<udp::Socket>(self.dns); let Ok((q, meta)) = s.recv() else { return }; let q = q.to_vec();
            let Some((name, kind, end)) = question(&q) else { continue };
            let ok = self.rules.iter().any(|r| r.host_ok(&name)); let mut answer = None;
            if !ok { eprintln!("scuba: network: no address for {name}, it is not on the allowlist"); }
            else if kind == 1 { if let Some(a) = self.names.get(&name) { answer = Some(*a); } else if self.names.len() < 4096 { let a = Ipv4Addr::from(POOL + self.names.len() as u32); self.names.insert(name.clone(), a); self.addrs.insert(a, name); answer = Some(a); } }
            let mut r = q[..2].to_vec(); r.extend([0x81, if ok { 0x80 } else { 0x83 }, 0, 1, 0, u8::from(answer.is_some()), 0, 0, 0, 0]); r.extend_from_slice(&q[12..end]);
            if let Some(a) = answer { r.extend([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]); r.extend(a.octets()); }
            let mut out = udp::UdpMetadata::from(meta.endpoint); out.local_address = Some(IpAddress::Ipv4(DNS)); let _ = self.sockets.get_mut::<udp::Socket>(self.dns).send_slice(&r, out);
        }
    }
}
/// Name, type and end of the first question.
fn question(q: &[u8]) -> Option<(String, u16, usize)> {
    if q.len() < 17 || q[2] & 0x80 != 0 || q[4..6] != [0, 1] { return None; }
    let (mut at, mut name) = (12, String::new());
    loop { let n = usize::from(*q.get(at)?); at += 1; if n == 0 { break; } if n > 63 || name.len() > 253 { return None; } let l = q.get(at..at + n)?; if !l.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_') { return None; } if !name.is_empty() { name.push('.'); } name.push_str(&std::str::from_utf8(l).ok()?.to_ascii_lowercase()); at += n; }
    let t = q.get(at..at + 4)?; Some((name, u16::from_be_bytes([t[0], t[1]]), at + 4))
}
fn connect(id: u64, host: String, port: u16, exact: bool, me: Sender<Event>, credit: std::sync::Arc<std::sync::atomic::AtomicUsize>) {
    std::thread::spawn(move || {
        let found: Vec<_> = (host.as_str(), port).to_socket_addrs().map(Iterator::collect).unwrap_or_default();
        // The check uses the resolved address, so a public name that points at a private address is stopped.
        let open: Vec<_> = found.iter().filter(|a| exact || !private(a.ip())).collect();
        if open.is_empty() && !found.is_empty() { eprintln!("scuba: network: blocked {host}:{port}, it is a private address. Allow it with the exact host and port"); }
        let Some(s) = open.iter().find_map(|a| TcpStream::connect_timeout(a, Duration::from_secs(10)).ok()) else { let _ = me.send(Event::Down(id)); return };
        let _ = s.set_nodelay(true); let (Ok(mut r), Ok(mut w)) = (s.try_clone(), s.try_clone()) else { let _ = me.send(Event::Down(id)); return }; let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(8); if me.send(Event::Up(id, tx, s)).is_err() { return; }
        let m = me.clone(); std::thread::spawn(move || { for b in rx { if b.is_empty() { let _ = w.shutdown(Shutdown::Write); return; } if w.write_all(&b).is_err() { return; } let _ = m.send(Event::Room); } });
        let mut b = [0u8; 16384];
        loop {
            while credit.load(std::sync::atomic::Ordering::Acquire) > 256 * 1024 { std::thread::sleep(Duration::from_millis(1)); if me.send(Event::Room).is_err() || r.peer_addr().is_err() { return; } }  // the guest reads slowly
            match r.read(&mut b) { Ok(0) => { let _ = me.send(Event::Eof(id)); return; } Err(_) => { let _ = me.send(Event::Down(id)); return; } Ok(n) => { credit.fetch_add(n, std::sync::atomic::Ordering::AcqRel); if me.send(Event::Data(id, b[..n].to_vec())).is_err() { return; } } }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn r(s: &str) -> Rule { Rule::parse(s).unwrap() }
    #[test] fn rules() {
        assert!(r("example.com").ok("example.com", 443) && !r("example.com").ok("example.com", 22) && !r("example.com").ok("a.example.com", 443) && !r("example.com").ok("badexample.com", 443));
        assert!(r("*.example.com:22").ok("a.b.example.com", 22) && !r("*.example.com").ok("example.com", 443) && !r("*.example.com").ok("badexample.com", 443));
        assert!(r("*").ok("anything.org", 80) && !r("*").ok("8.8.8.8", 443)); assert!(r("127.0.0.1:81").ok("127.0.0.1", 81));
        for bad in ["", "https://x.com", "x.com:0", "x.com:99999", "a b", "*.", "x..y", "*foo.com"] { assert!(Rule::parse(bad).is_err(), "{bad}"); }
    }
    #[test] fn covers() {
        assert!(r("*").covers(&r("a.com")) && r("*").covers(&r("*.a.com")) && r("*").covers(&r("*")) && r("*.a.com").covers(&r("x.a.com")) && r("*.a.com").covers(&r("*.x.a.com")) && r("*.a.com").covers(&r("*.a.com")) && r("a.com").covers(&r("a.com:443")));
        assert!(!r("a.com").covers(&r("*.a.com")) && !r("a.com").covers(&r("a.com:22")) && !r("a.com:443").covers(&r("a.com")) && !r("*.a.com").covers(&r("*")) && !r("*.a.com").covers(&r("a.com")) && !r("*").covers(&r("10.0.0.1")));
    }
    #[test] fn private_addresses() { for a in ["127.0.0.1", "10.1.1.1", "169.254.169.254", "192.168.0.1", "100.64.0.1", "0.0.0.0", "::1", "::ffff:10.0.0.1", "fd00::1", "fe80::1", "64:ff9b::a00:1"] { assert!(private(a.parse().unwrap()), "{a}"); } for a in ["1.1.1.1", "2606:4700::1111"] { assert!(!private(a.parse().unwrap()), "{a}"); } }
}

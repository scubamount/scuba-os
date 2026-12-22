//! `scuba serve`: the web page with its security headers, and the opt-in network endpoint `/net`.
use crate::{images::Site, net};
use std::{io::{self, Read, Write}, net::{TcpListener, TcpStream}, sync::{Arc, Mutex}, time::Duration};
use tungstenite::{Message, WebSocket, handshake::server::{ErrorResponse, Request, Response}, protocol::{Role, WebSocketConfig}};

pub struct Config { pub listen: String, pub allow: Vec<net::Rule>, pub origins: Vec<String> }
type Rules = Vec<(String, Vec<(String, String)>, Vec<String>)>;
/// Reads the `_headers` file, so this server and a CDN send the same headers.
fn headers(text: &str) -> Rules {
    let mut out: Rules = vec![];
    for l in text.lines() { let t = l.trim(); if t.is_empty() || t.starts_with('#') { continue; } if !l.starts_with(' ') { out.push((t.into(), vec![], vec![])); } else if let Some(r) = out.last_mut() { if let Some(n) = t.strip_prefix("! ") { r.2.push(n.to_lowercase()); } else if let Some((k, v)) = t.split_once(": ") { r.1.push((k.into(), v.into())); } } }
    out
}
fn matches(rule: &str, path: &str) -> bool { let mut at = 0; let parts: Vec<_> = rule.split('*').collect(); for (i, p) in parts.iter().enumerate() { match path[at..].find(p) { Some(o) if i > 0 || o == 0 => at += o + p.len(), _ => return false } } parts.last() == Some(&"") || at == path.len() }

pub fn run(site: Site, c: Config) -> Result<(), String> {
    if site.get("index.html").is_none() { return Err("the page is not built: run `npm run build`".into()); }
    let rules = Arc::new(headers(&String::from_utf8_lossy(&site.get("_headers").ok_or("dist/_headers is missing")?))); let l = TcpListener::bind(&c.listen).map_err(|e| format!("{}: {e}", c.listen))?; let port = l.local_addr().map_err(|e| e.to_string())?.port();
    println!("http://localhost:{port}/"); if !c.allow.is_empty() { println!("network for guests at /net, open http://localhost:{port}/?proxy=/net\nallowed: {}", c.allow.iter().map(|r| r.to_string()).collect::<Vec<_>>().join(", ")); }
    let _ = io::stdout().flush(); let c = Arc::new(c);
    for s in l.incoming().flatten() { let (site, rules, c) = (site.clone(), rules.clone(), c.clone()); std::thread::spawn(move || { let _ = client(s, &site, &rules, &c); }); }
    Ok(())
}
fn client(mut s: TcpStream, site: &Site, rules: &Rules, c: &Config) -> io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(30)))?; s.set_nodelay(true)?; let mut peek = [0u8; 5];
    loop {
        if s.peek(&mut peek)? == 0 { return Ok(()); }
        if &peek == b"GET /" { let mut b = [0u8; 6]; while s.peek(&mut b)? < 6 {} let mut l = [0u8; 9]; if s.peek(&mut l)? == 9 && (&l == b"GET /net " || &l == b"GET /net?") { return socket(s, c); } }
        let mut head = vec![]; let mut b = [0u8; 1024];
        while !head.windows(4).any(|w| w == b"\r\n\r\n") { let n = s.read(&mut b)?; if n == 0 || head.len() > 16384 { return Ok(()); } head.extend_from_slice(&b[..n]); }
        let head = String::from_utf8_lossy(&head).into_owned(); let mut l = head.lines(); let mut first = l.next().unwrap_or("").split(' '); let (method, target) = (first.next().unwrap_or(""), first.next().unwrap_or("/"));
        let field = |k: &str| head.lines().filter_map(|l| l.split_once(':')).find(|h| h.0.eq_ignore_ascii_case(k)).map(|h| h.1.trim().to_owned());
        let path = target.split(['?', '#']).next().unwrap_or("/"); let folder; let name = if path.ends_with('/') { folder = format!("{path}index.html"); folder.trim_start_matches('/') } else { path.trim_start_matches('/') };
        let mut out: Vec<(String, String)> = vec![]; for (rule, set, unset) in rules { if matches(rule, path) { out.retain(|h| !unset.contains(&h.0.to_lowercase())); out.extend(set.iter().cloned()); } }
        let file = if method == "GET" || method == "HEAD" { site.get(name) } else { None };
        let (mut code, body) = match &file { Some(f) => ("200 OK", &f[..]), None if method == "GET" || method == "HEAD" => ("404 Not Found", &b"not found\n"[..]), None => ("405 Method Not Allowed", &b""[..]) }; let mut part = body;
        if file.is_some() && let Some((a, b)) = field("range").as_deref().and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-')) {
            let a = a.parse().unwrap_or(usize::MAX); let b = if b.is_empty() { body.len().saturating_sub(1) } else { b.parse::<usize>().unwrap_or(0).min(body.len().saturating_sub(1)) };
            if a <= b && a < body.len() { code = "206 Partial Content"; part = &body[a..=b]; out.push(("Content-Range".into(), format!("bytes {a}-{b}/{}", body.len()))); } else { code = "416 Range Not Satisfiable"; part = b""; out.push(("Content-Range".into(), format!("bytes */{}", body.len()))); }
        }
        let kind = match name.rsplit('.').next().unwrap_or("") { "html" => "text/html; charset=utf-8", "js" => "text/javascript", "css" => "text/css", "wasm" => "application/wasm", "json" => "application/json", "svg" => "image/svg+xml", "png" => "image/png", "webp" => "image/webp", "woff2" => "font/woff2", "txt" => "text/plain; charset=utf-8", "webmanifest" => "application/manifest+json", _ => "application/octet-stream" };
        let mut r = format!("HTTP/1.1 {code}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\n", part.len()); for (k, v) in out { r += &format!("{k}: {v}\r\n"); } r += "\r\n";
        s.write_all(r.as_bytes())?; if method != "HEAD" { s.write_all(part)?; } if field("connection").is_some_and(|c| c.eq_ignore_ascii_case("close")) { return Ok(()); }
    }
}

/// Lets a reader and a writer share one socket. Each write is one whole WebSocket message.
struct Half(TcpStream, Arc<Mutex<TcpStream>>);
impl Read for Half { fn read(&mut self, b: &mut [u8]) -> io::Result<usize> { self.0.read(b) } }
impl Write for Half { fn write(&mut self, b: &[u8]) -> io::Result<usize> { self.1.lock().unwrap().write_all(b)?; Ok(b.len()) } fn flush(&mut self) -> io::Result<()> { Ok(()) } }
#[allow(clippy::result_large_err)]
fn socket(s: TcpStream, c: &Config) -> io::Result<()> {
    let gate = |q: &Request, r: Response| -> Result<Response, ErrorResponse> {
        // Any web page can open a socket to localhost. Only the page that this server served, or a listed origin, may use the network.
        let (o, h) = (q.headers().get("origin").and_then(|v| v.to_str().ok()).unwrap_or(""), q.headers().get("host").and_then(|v| v.to_str().ok()).unwrap_or(""));
        let local = ["localhost", "127.0.0.1", "[::1]"].contains(&h.rsplit_once(':').map_or(h, |x| x.0)); let same = local && (o == format!("http://{h}") || o == format!("https://{h}"));
        if !c.allow.is_empty() && (same || c.origins.iter().any(|x| x == o)) { return Ok(r); } eprintln!("scuba: network: refused origin {o:?}"); let mut e = ErrorResponse::new(None); *e.status_mut() = tungstenite::http::StatusCode::FORBIDDEN; Err(e)
    };
    let cfg = WebSocketConfig::default().max_message_size(Some(65536)).max_frame_size(Some(65536)); let Ok(ws) = tungstenite::accept_hdr_with_config(s, gate, Some(cfg)) else { return Ok(()) }; let s = ws.into_inner(); s.set_read_timeout(None)?;
    let w = Arc::new(Mutex::new(s.try_clone()?)); let half = |s: &TcpStream| -> io::Result<_> { Ok(WebSocket::from_raw_socket(Half(s.try_clone()?, w.clone()), Role::Server, Some(cfg))) }; let (mut rd, wr) = (half(&s)?, Mutex::new(half(&s)?));
    let n = net::start(c.allow.clone(), Box::new(move |f| wr.lock().unwrap().send(Message::binary(f.to_vec())).is_ok()));
    while let Ok(m) = rd.read() { if let Message::Binary(b) = m { n.frame(b.to_vec()); } }
    drop(n); net::hang_up(&s); Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn header_rules() { assert!(matches("/*", "/x/y") && matches("/app/*-*", "/app/page-1.js") && !matches("/app/*-*", "/app/scuba.js") && !matches("/app/*-*", "/images/a-b")); let h = headers("# c\n/*\n  A: b\n  C: d: e\n/x/*\n  ! A\n"); assert_eq!(h[0].1, [("A".into(), "b".into()), ("C".into(), "d: e".into())]); assert_eq!(h[1].2, ["a"]); }
}

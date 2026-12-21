//! Messages between the parent and a machine process: a JSON part and a binary part, each with a length.
use serde_json::Value;
use std::io::{self, Read, Write};
const MAX: usize = 1 << 30;
pub fn send(w: &mut impl Write, j: &Value, blob: &[u8]) -> io::Result<()> {
    let j = j.to_string(); let mut h = Vec::with_capacity(8 + j.len());
    h.extend_from_slice(&(j.len() as u32).to_le_bytes()); h.extend_from_slice(&(blob.len() as u32).to_le_bytes()); h.extend_from_slice(j.as_bytes());
    w.write_all(&h)?; w.write_all(blob)?; w.flush()
}
pub fn recv(r: &mut impl Read) -> io::Result<(Value, Vec<u8>)> {
    let mut h = [0u8; 8]; r.read_exact(&mut h)?; let n = |i: usize| u32::from_le_bytes(h[i..i + 4].try_into().unwrap()) as usize; let bad = |m: &str| io::Error::new(io::ErrorKind::InvalidData, m.to_owned());
    if n(0) > MAX || n(4) > MAX { return Err(bad("message too large")); }
    let get = |r: &mut dyn Read, n: usize| -> io::Result<Vec<u8>> { let mut v = vec![]; r.take(n as u64).read_to_end(&mut v)?; if v.len() == n { Ok(v) } else { Err(io::ErrorKind::UnexpectedEof.into()) } };
    let j = get(r, n(0))?; let b = get(r, n(4))?; Ok((serde_json::from_slice(&j).map_err(|_| bad("not JSON"))?, b))
}

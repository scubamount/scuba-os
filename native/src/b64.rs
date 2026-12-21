//! Base64 with padding.
const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; // gitleaks:allow, the alphabet
pub fn encode(b: &[u8]) -> String {
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) { let v = u32::from(c[0]) << 16 | u32::from(*c.get(1).unwrap_or(&0)) << 8 | u32::from(*c.get(2).unwrap_or(&0)); for i in 0..4 { s.push(if i <= c.len() { A[(v >> (18 - 6 * i)) as usize & 63] as char } else { '=' }); } }
    s
}
pub fn decode(s: &str) -> Option<Vec<u8>> {
    let c: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect(); if c.len() % 4 != 0 { return None; }
    let mut out = Vec::with_capacity(c.len() / 4 * 3);
    for (i, q) in c.chunks(4).enumerate() { let pad = q.iter().rev().take_while(|b| **b == b'=').count(); if pad > 2 || (pad > 0 && (i + 1) * 4 != c.len()) { return None; } let mut v = 0u32; for b in &q[..4 - pad] { v = v << 6 | A.iter().position(|a| a == b)? as u32; } v <<= 6 * pad; out.extend_from_slice(&v.to_be_bytes()[1..4 - pad]); }
    Some(out)
}
#[cfg(test)]
mod tests { use super::*; #[test] fn round_trip() { for n in 0..70usize { let b: Vec<u8> = (0..n).map(|i| (i * 37 + n) as u8).collect(); assert_eq!(decode(&encode(&b)).unwrap(), b); } assert_eq!(encode(b"any carnal pleas"), "YW55IGNhcm5hbCBwbGVhcw=="); for bad in ["abc", "a===", "ab=c", "ab==abcd", "a!bc"] { assert!(decode(bad).is_none(), "{bad}"); } } }

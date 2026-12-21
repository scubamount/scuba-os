//! Block devices: a read-only chunked base and a copy-on-write overlay. Same image format as web/src/disk.ts.
use crate::{core::{Block, PAGE}, images::File};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{cell::RefCell, collections::HashMap, rc::Rc};

unsafe extern "C" { fn ZSTD_decompress(dst: *mut u8, cap: usize, src: *const u8, len: usize) -> usize; }
pub fn unzip(src: &[u8], size: usize) -> Result<Vec<u8>, String> {
    let mut v = vec![0u8; size];
    if unsafe { ZSTD_decompress(v.as_mut_ptr(), size, src.as_ptr(), src.len()) } == size { Ok(v) } else { Err("damaged zstd data".into()) }
}

/// zstd chunks that decompress on first use. Every chunk is checked against its SHA-256 prefix.
pub struct Image { data: File, chunks: Vec<(usize, usize, String)>, chunk: usize, pub size: u64, cache: HashMap<usize, Vec<u8>>, order: std::collections::VecDeque<usize> }
impl Image {
    pub fn new(index: &Value, data: File) -> Result<Image, String> {
        let (mut at, mut chunks) = (0usize, vec![]);
        for c in index["chunks"].as_array().ok_or("bad image index")? { let n = c[0].as_u64().ok_or("bad image index")? as usize; chunks.push((at, n, c[1].as_str().unwrap_or("").to_owned())); at += n; }
        if at > data.len() { return Err("the image file is shorter than its index says".into()); }
        Ok(Image { data, chunks, chunk: index["chunkSize"].as_u64().filter(|c| *c >= 4096).ok_or("bad image index")? as usize, size: index["size"].as_u64().ok_or("bad image index")?, cache: HashMap::new(), order: Default::default() })
    }
    fn read(&mut self, off: u64, dst: &mut [u8]) -> bool {
        let mut done = 0;
        while done < dst.len() {
            let p = off + done as u64;
            if p >= self.size { dst[done..].fill(0); return true; }
            let (c, o) = ((p / self.chunk as u64) as usize, (p % self.chunk as u64) as usize);
            let n = (self.chunk - o).min(dst.len() - done);
            let Some((at, len, sum)) = self.chunks.get(c) else { return false };
            if *len == 0 { dst[done..done + n].fill(0); done += n; continue; }
            if !self.cache.contains_key(&c) {
                let z = &self.data[*at..at + len];
                if !Sha256::digest(z).iter().map(|b| format!("{b:02x}")).collect::<String>().starts_with(sum.as_str()) || sum.len() < 32 { eprintln!("scuba: disk chunk {c} failed its hash check"); return false; }
                let Ok(b) = unzip(z, self.chunk.min((self.size - (c * self.chunk) as u64) as usize)) else { return false };
                if self.order.len() >= 512 && let Some(old) = self.order.pop_front() { self.cache.remove(&old); }  // 64 MiB
                self.cache.insert(c, b); self.order.push_back(c);
            }
            let b = &self.cache[&c]; let m = n.min(b.len().saturating_sub(o));
            dst[done..done + m].copy_from_slice(&b[o..o + m]); dst[done + m..done + n].fill(0); done += n;
        }
        true
    }
}

pub type Page = Rc<[u8; PAGE]>;
/// Blocks written by the guest. Snapshots share them, and the last owner frees them.
pub type Blocks = HashMap<u32, Page>;
pub struct Cow { image: Image, readonly: bool, pub blocks: Rc<RefCell<Blocks>> }
impl Cow { pub fn new(image: Image, readonly: bool) -> Cow { Cow { image, readonly, blocks: Rc::default() } } }
impl Block for Cow {
    fn read(&mut self, off: u64, dst: &mut [u8]) -> bool {
        let (blocks, mut i) = (self.blocks.borrow(), 0);
        while i < dst.len() {
            let p = off + i as u64; let (b, o) = ((p / PAGE as u64) as u32, (p % PAGE as u64) as usize); let n = (PAGE - o).min(dst.len() - i);
            match blocks.get(&b) { Some(d) => dst[i..i + n].copy_from_slice(&d[o..o + n]), None => if !self.image.read(p, &mut dst[i..i + n]) { return false; } }
            i += n;
        }
        true
    }
    fn write(&mut self, off: u64, src: &[u8]) -> bool {
        if self.readonly || off + src.len() as u64 > self.image.size { return false; }
        let mut i = 0;
        while i < src.len() {
            let p = off + i as u64; let (b, o) = ((p / PAGE as u64) as u32, (p % PAGE as u64) as usize); let n = (PAGE - o).min(src.len() - i);
            let mut map = self.blocks.borrow_mut();
            if !map.contains_key(&b) { let mut d = [0u8; PAGE]; if n < PAGE && !self.image.read(u64::from(b) * PAGE as u64, &mut d) { return false; } map.insert(b, Rc::new(d)); }
            Rc::make_mut(map.get_mut(&b).unwrap())[o..o + n].copy_from_slice(&src[i..i + n]);  // copies the block only while a snapshot also owns it
            i += n;
        }
        true
    }
}

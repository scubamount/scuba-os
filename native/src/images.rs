//! Finds the guest images: inside the binary, or in a folder.
use serde_json::Value;
use std::{path::PathBuf, sync::Arc};
include!(concat!(env!("OUT_DIR"), "/embedded.rs"));

/// Bytes of one file. Cheap to clone.
#[derive(Clone)]
pub enum File { Static(&'static [u8]), Heap(Arc<Vec<u8>>) }
impl std::ops::Deref for File { type Target = [u8]; fn deref(&self) -> &[u8] { match self { File::Static(b) => b, File::Heap(b) => b } } }

/// A tree like `dist/`: the page at the top, guest images in `images/`.
#[derive(Clone)]
pub struct Site { dir: Option<PathBuf> }
impl Site {
    /// Order: `--dist`, `SCUBA_DIST`, the files inside this binary, `dist/` near the binary or the current folder.
    pub fn find(arg: Option<&str>) -> Result<Site, String> {
        if let Some(d) = arg.map(PathBuf::from).or_else(|| std::env::var_os("SCUBA_DIST").map(PathBuf::from)) { let s = Site { dir: Some(d.clone()) }; return s.get("images/manifest.json").map(|_| s).ok_or(format!("no images/manifest.json in {}", d.display())); }
        if !FILES.is_empty() { return Ok(Site { dir: None }); }
        let exe = std::env::current_exe().ok().and_then(|p| p.canonicalize().ok());
        let near = exe.iter().flat_map(|p| p.ancestors().skip(1).take(5)).map(|p| p.join("dist"));
        near.chain([PathBuf::from("dist")]).map(|d| Site { dir: Some(d) }).find(|s| s.get("images/manifest.json").is_some()).ok_or("no guest images found: build them with `npm run images`, or pass --dist <folder>".into())
    }
    pub fn get(&self, name: &str) -> Option<File> {
        if name.split('/').any(|p| p.is_empty() || p.starts_with('.') || p.contains('\\')) { return None; }  // no way out of the folder
        match &self.dir { None => FILES.iter().find(|f| f.0 == name).map(|f| File::Static(f.1)), Some(d) => { let p = d.join(name); if !p.is_file() { return None; } std::fs::read(p).ok().map(|b| File::Heap(Arc::new(b))) } }
    }
    pub fn image(&self, name: &str) -> Result<File, String> { self.get(&format!("images/{name}")).ok_or_else(|| format!("missing image {name}")) }
    pub fn image_json(&self, name: &str) -> Result<Value, String> { serde_json::from_slice(&self.image(name)?).map_err(|e| format!("{name}: {e}")) }
    pub fn arg(&self) -> Option<&PathBuf> { self.dir.as_ref() }
}

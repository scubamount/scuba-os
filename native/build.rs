//! Compiles the C++ core, SoftFloat and the zstd decoder, and optionally embeds the guest images.
use std::{env, fs, path::{Path, PathBuf}};

fn main() {
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).parent().unwrap().to_path_buf();
    let (emu, out) = (root.join("emulator"), PathBuf::from(env::var("OUT_DIR").unwrap()));
    let sf = emu.join("third_party/softfloat/source");
    let inc = [emu.join("src"), sf.join("RISCV"), sf.join("include")];

    // The same SoftFloat subset as emulator/build.sh.
    let skip = ["f16", "f80", "extF", "f128", "_rem", "r_minMag", "roundToInt", "256", "128M"];
    let want = |n: &str| n == "softfloat_state.c" || ["s_", "f32_", "f64_", "i32_to_f", "i64_to_f", "ui32_to_f", "ui64_to_f"].iter().any(|p| n.starts_with(p));
    let mut c = cc::Build::new();
    c.includes(&inc).opt_level(3).warnings(false);
    for f in sources(&sf) {
        let n = f.file_name().unwrap().to_str().unwrap().to_owned();
        if want(&n) && !n.ends_with("M.c") && !skip.iter().any(|s| n.to_lowercase().contains(&s.to_lowercase())) { c.file(f); }
    }
    for f in ["s_propagateNaNF32UI", "s_propagateNaNF64UI", "s_commonNaNToF32UI", "s_commonNaNToF64UI", "s_f32UIToCommonNaN", "s_f64UIToCommonNaN", "softfloat_raiseFlags"] { c.file(sf.join("RISCV").join(format!("{f}.c"))); }

    let mut cpp = cc::Build::new();
    cpp.cpp(true).includes(&inc).opt_level(3).warnings(false).file(emu.join("src/core.cpp")).define("SC_TAIL", "0");
    for f in ["-std=c++23", "-fno-exceptions", "-fno-rtti", "-ffp-contract=off", "-fno-threadsafe-statics", "-fstack-protector-strong"] { cpp.flag(f); }
    cpp.cpp_link_stdlib(None).compile("scubacore");
    c.compile("softfloat");  // after the core, because linkers on Linux resolve archives in order

    let z = root.join("build/dl/zstd/lib");
    assert!(z.exists(), "zstd source is missing: run tools/scripts/fetch-sources.sh");
    let mut zc = cc::Build::new();
    zc.include(&z).include(z.join("common")).opt_level(3).warnings(false).define("ZSTD_DISABLE_ASM", "1").define("ZSTD_LEGACY_SUPPORT", "0").define("ZSTD_NO_TRACE", "1");
    for f in ["entropy_common", "error_private", "fse_decompress", "xxhash", "zstd_common"] { zc.file(z.join("common").join(format!("{f}.c"))); }
    for f in sources(&z.join("decompress")) { zc.file(f); }
    zc.compile("zstddec");

    // SCUBA_EMBED=<the dist folder> puts the page and the guest into the binary.
    println!("cargo:rerun-if-env-changed=SCUBA_EMBED");
    let mut table = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    if let Some(dir) = env::var_os("SCUBA_EMBED").filter(|d| !d.is_empty()) {
        let dir = fs::canonicalize(Path::new(&dir)).expect("SCUBA_EMBED folder");
        assert!(dir.join("images/manifest.json").exists(), "SCUBA_EMBED must name a built dist folder");
        println!("cargo:rerun-if-changed={}", dir.display());
        let (mut todo, mut files) = (vec![dir.clone()], vec![]);
        while let Some(d) = todo.pop() { for f in fs::read_dir(d).unwrap() { let p = f.unwrap().path(); if p.is_dir() { todo.push(p); } else { files.push(p); } } }
        files.sort();
        for p in files { table += &format!("    ({:?}, include_bytes!({:?})),\n", p.strip_prefix(&dir).unwrap().to_str().unwrap(), p.to_str().unwrap()); }
    }
    fs::write(out.join("embedded.rs"), table + "];\n").unwrap();
    for p in ["src", "include", "third_party"] { println!("cargo:rerun-if-changed={}", emu.join(p).display()); }
}

fn sources(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "c")).collect();
    v.sort();
    v
}

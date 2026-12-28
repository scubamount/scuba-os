//! Compiles the C++ core, SoftFloat and the zstd decoder, and optionally embeds the guest images.
use std::{env, fs, path::{Path, PathBuf}, process::{Command, Stdio}};
#[path = "src/wire.rs"]
mod wire;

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

    // The block compiler is written in Blood and makes arm64 code. Without it the binary interprets everything.
    let arm = env::var("CARGO_CFG_TARGET_ARCH").is_ok_and(|a| a == "aarch64") && env::var("TARGET") == env::var("HOST");
    let jit = arm && match Command::new("blood").current_dir(emu.join("blood")).args(["build", ".", "--emit", "staticlib", "--emit-header"]).arg(out.join("jit.h")).arg("-o").arg(out.join("libjit.a")).status() {
        Ok(s) => { assert!(s.success(), "the block compiler did not build"); true }
        Err(e) => { println!("cargo:warning=no block compiler in this build, so machines run slower: blood: {e}"); false }
    };

    let mut cpp = cc::Build::new();
    cpp.cpp(true).includes(&inc).opt_level(3).warnings(false).file(emu.join("src/core.cpp")).define("SC_TAIL", "0");
    for f in ["-std=c++23", "-fno-exceptions", "-fno-rtti", "-ffp-contract=off", "-fno-threadsafe-statics", "-fstack-protector-strong"] { cpp.flag(f); }
    if jit { cpp.include(&out).define("SC_JIT", "1"); println!("cargo:rustc-cfg=jit"); }
    cpp.cpp_link_stdlib(None).compile("scubacore");
    if jit { println!("cargo:rustc-link-lib=static=jit"); }
    println!("cargo:rustc-check-cfg=cfg(jit)");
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
    println!("cargo:rerun-if-env-changed=SCUBA_PREPARE");
    println!("cargo:rerun-if-changed=src/wire.rs");
    let mut shell = "None".to_string();
    let mut table = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    if let Some(dir) = env::var_os("SCUBA_EMBED").filter(|d| !d.is_empty()) {
        let dir = fs::canonicalize(Path::new(&dir)).expect("SCUBA_EMBED folder");
        assert!(dir.join("images/manifest.json").exists(), "SCUBA_EMBED must name a built dist folder");
        println!("cargo:rerun-if-changed={}", dir.display());
        if let Some(builder) = env::var_os("SCUBA_PREPARE").filter(|p| !p.is_empty()) {
            let image = out.join("shell.bin");
            let meta = prepare(Path::new(&builder), &dir, &image);
            shell = format!("Some(({meta:?}, include_bytes!({image:?})))");
        }
        let (mut todo, mut files) = (vec![dir.clone()], vec![]);
        while let Some(d) = todo.pop() { for f in fs::read_dir(d).unwrap() { let p = f.unwrap().path(); if p.is_dir() { todo.push(p); } else { files.push(p); } } }
        files.sort();
        for p in files { table += &format!("    ({:?}, include_bytes!({:?})),\n", p.strip_prefix(&dir).unwrap().to_str().unwrap(), p.to_str().unwrap()); }
    }
    table += &format!("];\npub static SHELL: Option<(&str, &[u8])> = {shell};\n");
    fs::write(out.join("embedded.rs"), table).unwrap();
    for p in ["src", "include", "blood", "third_party"] { println!("cargo:rerun-if-changed={}", emu.join(p).display()); }
}

// Use the same sandbox and images as a normal boot. No command or file from the user enters the image.
fn prepare(builder: &Path, dist: &Path, image: &Path) -> String {
    use serde_json::json;
    let overlay = fs::read(builder.join("start.cpio")).expect("prepared boot gate");
    let mut child = Command::new(builder.join("scuba"))
        .arg("vm")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start clean shell");
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let mut request = |msg, blob: &[u8]| {
        wire::send(&mut input, &msg, blob).unwrap();
        loop {
            let (reply, data) = wire::recv(&mut output).expect("read clean shell");
            if reply["event"] == "serial" {
                continue;
            }
            assert!(
                reply["error"].is_null() && reply["id"] == msg["id"],
                "{reply}"
            );
            return (reply, data);
        }
    };
    let (hello, _) = request(
        json!({ "id": 0, "mode": "shell", "clock": "wall", "dist": dist,
        "jit": false, "prepare": true, "cmdline": "scuba.start=prepared" }),
        &overlay,
    );
    assert_eq!(hello["gate"], true, "the guest skipped the boot gate");
    let (reply, data) = request(json!({ "id": 1, "m": "export" }), &[]);
    drop(input);
    assert!(child.wait().unwrap().success());
    fs::write(image, data).unwrap();
    reply["from"].to_string()
}

fn sources(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "c")).collect();
    v.sort();
    v
}

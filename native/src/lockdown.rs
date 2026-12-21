//! Takes away the rights of the machine process before guest code runs. The process keeps its open pipes and its memory.
#[cfg(target_os = "macos")]
pub fn apply() -> Result<(), String> {
    use std::ffi::{CStr, c_char, c_int};
    unsafe extern "C" { fn sandbox_init(profile: *const c_char, flags: u64, err: *mut *mut c_char) -> c_int; }
    let mut err = std::ptr::null_mut();
    if unsafe { sandbox_init(c"(version 1)(deny default)".as_ptr(), 0, &mut err) } == 0 { return Ok(()); }
    Err(if err.is_null() { "sandbox_init failed".into() } else { unsafe { CStr::from_ptr(err) }.to_string_lossy().into_owned() })
}
#[cfg(target_os = "linux")]
pub fn apply() -> Result<(), String> {
    use seccompiler::{BpfProgram, SeccompAction, SeccompFilter, apply_filter_all_threads};
    // Pipes, memory, clocks, locks and exit. No open, no socket, no exec, no new process.
    let ok = [libc::SYS_read, libc::SYS_write, libc::SYS_readv, libc::SYS_writev, libc::SYS_close, libc::SYS_mmap, libc::SYS_munmap, libc::SYS_mremap, libc::SYS_mprotect, libc::SYS_madvise, libc::SYS_brk, libc::SYS_futex, libc::SYS_clock_gettime, libc::SYS_clock_nanosleep, libc::SYS_nanosleep, libc::SYS_sched_yield, libc::SYS_restart_syscall, libc::SYS_getrandom, libc::SYS_ppoll, libc::SYS_sigaltstack, libc::SYS_rt_sigreturn, libc::SYS_rt_sigprocmask, libc::SYS_rt_sigaction, libc::SYS_exit, libc::SYS_exit_group];
    let arch = std::env::consts::ARCH.try_into().map_err(|e| format!("{e}"))?;
    let f: BpfProgram = SeccompFilter::new(ok.into_iter().map(|s| (s, vec![])).collect(), SeccompAction::Errno(libc::EPERM as u32), SeccompAction::Allow, arch).and_then(TryInto::try_into).map_err(|e| format!("{e}"))?;
    apply_filter_all_threads(&f).map_err(|e| format!("{e}"))
}
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn apply() -> Result<(), String> { Err("this system has no supported process sandbox".into()) }

/// Tries what the sandbox must stop. Returns what still worked. Tests call it through `scuba vm`.
pub fn leaks() -> Vec<&'static str> {
    let mut v = vec![];
    if std::fs::read("/etc/hosts").is_ok() { v.push("read a file"); }
    if std::fs::write(std::env::temp_dir().join("scuba-leak"), "x").is_ok() { v.push("write a file"); }
    if std::net::TcpListener::bind("127.0.0.1:0").is_ok() { v.push("open a server socket"); }
    if std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], 9).into(), std::time::Duration::from_millis(300)).is_err_and(|e| e.kind() == std::io::ErrorKind::ConnectionRefused) { v.push("reach the network"); }
    if std::process::Command::new("/bin/ls").output().is_ok() { v.push("start a program"); }
    v
}

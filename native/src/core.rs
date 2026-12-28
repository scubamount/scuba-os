//! Safe wrapper over the C++ core. The core keeps global state, so a process holds one machine.
use std::cell::RefCell;

pub const PAGE: usize = 4096;
pub mod run {
    pub const IDLE: i32 = 1;
    pub const POWEROFF: i32 = 2;
    pub const PANIC: i32 = 4;
}
pub mod flag {
    pub const NET: u32 = 1;
    pub const VIRTUAL: u32 = 2;
}
const DIRTY: u8 = 1;
const SCRATCH: usize = 65536;
const KERNEL_OFFSET: usize = 0x20_0000;

#[repr(C)]
struct Seg {
    ptr: u32,
    len: u32,
}
unsafe extern "C" {
    fn sc_abi() -> u32;
    fn sc_init(ram_mib: u32, w: u32, h: u32, flags: u32) -> i32;
    fn sc_ram() -> *mut u8;
    fn sc_scratch() -> *mut u8;
    fn sc_page_flags() -> *mut u8;
    fn sc_set_disk(dev: u32, bytes: f64, readonly: u32);
    fn sc_set_epoch_us(us: f64);
    fn sc_initrd_ptr(len: u32) -> *mut u8;
    fn sc_boot(initrd: u32, cmdline: u32, seed: u32) -> i32;
    fn sc_run(insns: f64, now_us: f64) -> i32;
    fn sc_idle_us() -> f64;
    fn sc_set_ipt(n: u32);
    fn sc_console_in(port: u32, len: u32) -> u32;
    fn sc_input(dev: u32, kind: u32, code: u32, value: i32) -> i32;
    fn sc_net_rx(len: u32) -> i32;
    fn sc_fb_offset() -> u32;
    fn sc_fb_collect() -> u32;
    fn sc_dirty_clear();
    fn sc_touch(page: u32);
    fn sc_page_zero(page: u32) -> i32;
    fn sc_state_size() -> u32;
    fn sc_state() -> *mut u8;
    fn sc_state_loaded() -> i32;
    fn sc_counter(id: u32) -> f64;
}

/// What the guest did during one `run` call.
#[derive(Default)]
pub struct Output {
    pub console: Vec<(u32, Vec<u8>)>,
    pub net: Vec<Vec<u8>>,
}
pub trait Block {
    fn read(&mut self, off: u64, dst: &mut [u8]) -> bool;
    fn write(&mut self, off: u64, src: &[u8]) -> bool;
}
struct Io {
    out: Output,
    disks: Vec<Box<dyn Block>>,
    ram: *mut u8,
    ram_bytes: usize,
}
thread_local! { static IO: RefCell<Io> = const { RefCell::new(Io { out: Output { console: Vec::new(), net: Vec::new() }, disks: Vec::new(), ram: std::ptr::null_mut(), ram_bytes: 0 }) }; }

// SAFETY for the callbacks: the core calls them only inside `sc_run`, with pointers that are valid for the call.
#[unsafe(no_mangle)]
extern "C" fn host_console_out(port: u32, p: *const u8, len: u32) {
    let b = unsafe { std::slice::from_raw_parts(p, len as usize) }.to_vec();
    IO.with_borrow_mut(|io| io.out.console.push((port, b)));
}
#[unsafe(no_mangle)]
extern "C" fn host_net_tx(p: *const u8, len: u32) {
    let b = unsafe { std::slice::from_raw_parts(p, len as usize) }.to_vec();
    IO.with_borrow_mut(|io| io.out.net.push(b));
}
#[unsafe(no_mangle)]
extern "C" fn host_blk(
    dev: u32,
    kind: u32,
    sector: u32,
    segs: *const Seg,
    n: u32,
    _tag: u32,
) -> i32 {
    let segs = unsafe { std::slice::from_raw_parts(segs, n as usize) };
    IO.with_borrow_mut(|io| {
        let (ram, size) = (io.ram, io.ram_bytes);
        let Some(d) = io.disks.get_mut(dev as usize) else {
            return -1;
        };
        let mut off = u64::from(sector) * 512;
        for s in segs {
            let (p, l) = (s.ptr as usize, s.len as usize);
            if p.checked_add(l).is_none_or(|e| e > size) {
                return -1;
            } // the core checks this too. The guest controls the values, so check again
            let m = unsafe { std::slice::from_raw_parts_mut(ram.add(p), l) };
            let ok = match kind {
                0 => d.read(off, m),
                1 => d.write(off, m),
                4 => true,
                _ => false,
            };
            if !ok {
                return -1;
            }
            off += l as u64;
        }
        0
    })
}

#[cfg(jit)]
unsafe extern "C" {
    fn sc_jit(visits: u32) -> i32;
}
/// Lets the core compile blocks that ran this often. Call it before the sandbox starts, because it reserves memory for code. False: everything is interpreted.
#[cfg(jit)]
pub fn compile_after(visits: u32) -> bool {
    unsafe { sc_jit(visits) == 0 }
}
#[cfg(not(jit))]
pub fn compile_after(_: u32) -> bool {
    false
}

pub struct Core {
    pub width: usize,
    pub height: usize,
    ram_bytes: usize,
}
impl Core {
    pub fn new(
        ram_mib: u32,
        width: u32,
        height: u32,
        flags: u32,
        disks: Vec<(Box<dyn Block>, u64, bool)>,
    ) -> Result<Core, String> {
        unsafe {
            if sc_abi() != 1 {
                return Err("core ABI mismatch".into());
            }
            let rc = sc_init(ram_mib, width, height, flags);
            if rc != 0 {
                return Err(format!("core init failed ({rc})"));
            }
            for (i, d) in disks.iter().enumerate() {
                sc_set_disk(i as u32, d.1 as f64, u32::from(d.2));
            }
        }
        let ram_bytes = (ram_mib as usize) << 20;
        IO.with_borrow_mut(|io| {
            io.ram = unsafe { sc_ram() };
            io.ram_bytes = ram_bytes;
            io.disks = disks.into_iter().map(|d| d.0).collect();
        });
        Ok(Core {
            width: width as usize,
            height: height as usize,
            ram_bytes,
        })
    }
    pub fn boot(
        &mut self,
        kernel: &[u8],
        initrd: &[u8],
        cmdline: &str,
        seed: &[u8],
        epoch_us: f64,
    ) -> Result<(), String> {
        if KERNEL_OFFSET + kernel.len() + initrd.len() > self.ram_bytes / 2
            || cmdline.len() + seed.len() > 4096
        {
            return Err("the kernel does not fit".into());
        }
        self.ram_mut()[KERNEL_OFFSET..KERNEL_OFFSET + kernel.len()].copy_from_slice(kernel);
        let c = [cmdline.as_bytes(), seed].concat();
        unsafe {
            sc_set_epoch_us(epoch_us);
            let image = sc_initrd_ptr(initrd.len() as u32);
            std::ptr::copy_nonoverlapping(initrd.as_ptr(), image, initrd.len());
            std::ptr::copy_nonoverlapping(c.as_ptr(), sc_scratch(), c.len());
            if sc_boot(initrd.len() as u32, cmdline.len() as u32, seed.len() as u32) != 0 {
                return Err("core boot failed".into());
            }

            // Native RAM starts zeroed. Only the kernel, initrd and device tree exist before the first instruction.
            sc_dirty_clear();
            for p in KERNEL_OFFSET / PAGE..(KERNEL_OFFSET + kernel.len()).div_ceil(PAGE) {
                self.touch(p);
            }
            for p in image.offset_from(sc_ram()) as usize / PAGE..sc_fb_offset() as usize / PAGE {
                self.touch(p);
            }
        }
        Ok(())
    }
    pub fn run(&mut self, insns: f64, now_us: f64) -> (i32, Output) {
        let r = unsafe { sc_run(insns, now_us) };
        (r, IO.with_borrow_mut(|io| std::mem::take(&mut io.out)))
    }
    pub fn idle_us(&self) -> f64 {
        unsafe { sc_idle_us() }
    }
    pub fn set_epoch(&mut self, us: f64) {
        unsafe { sc_set_epoch_us(us) }
    }
    pub fn set_ipt(&mut self, n: u32) {
        unsafe { sc_set_ipt(n) }
    }
    pub fn counter(&self, id: u32) -> f64 {
        unsafe { sc_counter(id) }
    }
    pub fn guest_us(&self) -> f64 {
        self.counter(1) / 10.0
    }
    /// Returns how many bytes the guest accepted.
    pub fn console_in(&mut self, port: u32, b: &[u8]) -> usize {
        let n = b.len().min(SCRATCH / 2);
        unsafe {
            std::ptr::copy_nonoverlapping(b.as_ptr(), sc_scratch(), n);
            sc_console_in(port, n as u32) as usize
        }
    }
    pub fn net_in(&mut self, f: &[u8]) -> bool {
        if f.len() > 1514 {
            return true;
        }
        unsafe {
            std::ptr::copy_nonoverlapping(f.as_ptr(), sc_scratch(), f.len());
            sc_net_rx(f.len() as u32) == 0
        }
    }
    pub fn input(&mut self, dev: u32, kind: u32, code: u32, value: i32) {
        unsafe {
            sc_input(dev, kind, code, value);
        }
    }
    /// True when the screen changed since the last call.
    pub fn screen_changed(&mut self) -> bool {
        unsafe { sc_fb_collect() != 0 }
    }
    pub fn ram(&self) -> &[u8] {
        unsafe { std::slice::from_raw_parts(sc_ram(), self.ram_bytes) }
    }
    pub fn ram_mut(&mut self) -> &mut [u8] {
        unsafe { std::slice::from_raw_parts_mut(sc_ram(), self.ram_bytes) }
    }
    pub fn pages(&self) -> usize {
        self.ram_bytes / PAGE
    }
    pub fn dirty(&self, page: usize) -> bool {
        assert!(page < self.pages());
        unsafe { *sc_page_flags().add(page) & DIRTY != 0 }
    }
    pub fn page_zero(&self, page: usize) -> bool {
        unsafe { sc_page_zero(page as u32) != 0 }
    }
    pub fn touch(&mut self, page: usize) {
        unsafe { sc_touch(page as u32) }
    }
    pub fn clear_dirty(&mut self) {
        unsafe { sc_dirty_clear() }
    }
    pub fn state(&self) -> Vec<u8> {
        unsafe { std::slice::from_raw_parts(sc_state(), sc_state_size() as usize) }.to_vec()
    }
    pub fn set_state(&mut self, s: &[u8]) -> Result<(), String> {
        unsafe {
            if s.len() != sc_state_size() as usize {
                return Err("the snapshot is from another core version".into());
            }
            std::ptr::copy_nonoverlapping(s.as_ptr(), sc_state(), s.len());
            if sc_state_loaded() != 0 {
                return Err("the snapshot does not match this machine".into());
            }
        }
        Ok(())
    }
    /// Screen region as RGB.
    pub fn rgb(&self, x: usize, y: usize, w: usize, h: usize) -> Vec<u8> {
        assert!(x + w <= self.width && y + h <= self.height);
        let (fb, mut out) = (
            &self.ram()[unsafe { sc_fb_offset() } as usize..],
            Vec::with_capacity(w * h * 3),
        );
        for r in y..y + h {
            for p in fb[(r * self.width + x) * 4..(r * self.width + x + w) * 4]
                .as_chunks::<4>()
                .0
            {
                out.extend_from_slice(&[p[2], p[1], p[0]]);
            }
        }
        out
    }
}

//! Whole-machine snapshots. Unchanged pages are shared between snapshots.
use crate::{
    core::{Core, PAGE},
    disk::{Blocks, Page},
};
use serde_json::{Value, json};
use std::{cell::RefCell, rc::Rc};

pub struct Snapshot {
    pub id: String,
    pub label: String,
    pub created_ms: u64,
    pub guest_us: f64,
    table: Vec<Option<Page>>,
    state: Vec<u8>,
    disks: Vec<Blocks>,
}
#[derive(Default)]
pub struct Snapshots {
    pub all: Vec<Rc<Snapshot>>,
    current: Option<Rc<Snapshot>>,
    next: u32,
    pub disks: Vec<Rc<RefCell<Blocks>>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_snapshot_keeps_boot_data_without_scanning_untouched_ram() {
        let mut core = Core::new(32, 1024, 768, 0, vec![]).unwrap();
        core.boot(
            &[0x5a; PAGE + 1],
            &[0xa5; PAGE + 1],
            "quiet",
            &[0x44; 64],
            0.0,
        )
        .unwrap();
        assert!(!core.dirty(0));
        let original = core.ram().to_vec();
        let mut snapshots = Snapshots::default();
        let first = snapshots.take(&mut core, "boot");
        for p in 0..core.pages() {
            if p == 0 || !core.page_zero(p) {
                core.touch(p);
                core.ram_mut()[p * PAGE..(p + 1) * PAGE].fill(0x77);
            }
        }
        snapshots.restore(&mut core, &first).unwrap();
        assert!(core.ram() == original);
        let (meta, data) = Snapshots::dump(&first);
        let mut copy = Core::new(32, 1024, 768, 0, vec![]).unwrap();
        let mut imported = Snapshots::default();
        imported.load(&mut copy, &meta, &data).unwrap();
        assert!(!copy.dirty(0));
        assert!(copy.ram() == original);
        let origin = imported.take(&mut copy, "origin");
        assert_eq!(Snapshots::dump(&origin).1, data);
    }
}

fn page(b: &[u8]) -> Page {
    Rc::new(b.try_into().unwrap())
}
impl Snapshots {
    pub fn take(&mut self, core: &mut Core, label: &str) -> Rc<Snapshot> {
        let table = (0..core.pages())
            .map(|p| {
                if !core.dirty(p) {
                    return self.current.as_ref().and_then(|c| c.table[p].clone());
                }
                if core.page_zero(p) {
                    None
                } else {
                    Some(page(&core.ram()[p * PAGE..(p + 1) * PAGE]))
                }
            })
            .collect();
        core.clear_dirty();
        self.next += 1;
        let s = Rc::new(Snapshot {
            id: format!("snap-{}", self.next),
            label: label.into(),
            created_ms: crate::now_ms(),
            guest_us: core.guest_us(),
            table,
            state: core.state(),
            disks: self.disks.iter().map(|d| d.borrow().clone()).collect(),
        });
        self.all.push(s.clone());
        self.current = Some(s.clone());
        s
    }
    /// Copies back only the pages that differ. Returns how many.
    pub fn restore(&mut self, core: &mut Core, s: &Rc<Snapshot>) -> Result<usize, String> {
        let mut changed = 0;
        for p in 0..core.pages() {
            let same = |a: &Option<Page>, b: &Option<Page>| match (a, b) {
                (Some(a), Some(b)) => Rc::ptr_eq(a, b),
                (None, None) => true,
                _ => false,
            };
            if let Some(c) = &self.current
                && !core.dirty(p)
                && same(&c.table[p], &s.table[p])
            {
                continue;
            }
            core.touch(p);
            let dst = &mut core.ram_mut()[p * PAGE..(p + 1) * PAGE];
            match &s.table[p] {
                Some(d) => dst.copy_from_slice(&d[..]),
                None => dst.fill(0),
            }
            changed += 1;
        }
        core.set_state(&s.state)?;
        core.clear_dirty();
        for (d, b) in self.disks.iter().zip(&s.disks) {
            *d.borrow_mut() = b.clone();
        }
        self.current = Some(s.clone());
        Ok(changed)
    }
    /// By its number, or by the name that it got. The newest of one name counts, and a number is never taken for a name.
    pub fn get(&self, key: &str) -> Option<Rc<Snapshot>> {
        self.all
            .iter()
            .find(|s| s.id == key)
            .or_else(|| {
                self.all
                    .iter()
                    .rev()
                    .find(|s| !key.is_empty() && s.label == key)
            })
            .cloned()
    }
    pub fn delete(&mut self, id: &str) -> bool {
        let n = self.all.len();
        self.all.retain(|s| s.id != id);
        n != self.all.len()
    }
    /// Only non-zero pages and written disk blocks. The JSON part gives the lengths.
    pub fn dump(s: &Snapshot) -> (Value, Vec<u8>) {
        let used: Vec<_> = s
            .table
            .iter()
            .enumerate()
            .filter_map(|(i, p)| p.as_ref().map(|p| (i as u32, p)))
            .collect();
        let mut out = s.state.clone();
        let mut put = |v: &[(u32, &Page)]| {
            for (i, _) in v {
                out.extend_from_slice(&i.to_le_bytes());
            }
            for (_, p) in v {
                out.extend_from_slice(&p[..]);
            }
        };
        put(&used);
        let disks: Vec<Vec<_>> = s
            .disks
            .iter()
            .map(|d| d.iter().map(|(b, p)| (*b, p)).collect())
            .collect();
        disks.iter().for_each(|d| put(d));
        (
            json!({ "guest_us": s.guest_us, "state": s.state.len(), "pages": used.len(), "disks": disks.iter().map(Vec::len).collect::<Vec<_>>() }),
            out,
        )
    }
    /// New machines start with zeroed RAM. Only imported pages need to enter the first snapshot.
    pub fn load(&mut self, core: &mut Core, meta: &Value, data: &[u8]) -> Result<f64, String> {
        let mut at = 0;
        let mut take = |n: usize| {
            let r = data.get(at..at + n).ok_or("the snapshot is cut short");
            at += n;
            r
        };
        let len = |v: &Value| v.as_u64().map(|n| n as usize).ok_or("bad snapshot");
        let state = take(len(&meta["state"])?)?;
        let mut pairs = |n: usize| -> Result<_, &str> {
            let ids = take(n.checked_mul(4).ok_or("bad snapshot")?)?;
            let body = take(n * PAGE)?;
            Ok(ids
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b))
                .zip(body.chunks_exact(PAGE)))
        };
        for (p, b) in pairs(len(&meta["pages"])?)? {
            let p = p as usize;
            if p >= core.pages() {
                return Err("the snapshot has more memory than this machine".into());
            }
            core.touch(p);
            core.ram_mut()[p * PAGE..(p + 1) * PAGE].copy_from_slice(b);
        }
        for (d, n) in self
            .disks
            .iter()
            .zip(meta["disks"].as_array().ok_or("bad snapshot")?)
        {
            *d.borrow_mut() = pairs(len(n)?)?.map(|(b, d)| (b, page(d))).collect();
        }
        core.set_state(state)?;
        meta["guest_us"].as_f64().ok_or("bad snapshot".into())
    }
}

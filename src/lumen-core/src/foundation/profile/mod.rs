//! Linux synthetic boundary. No path-taking API outside this module.
use super::{
    catalog::{History, APP},
    validate::structural,
    *,
};
use rusqlite::OpenFlags;
use rustix::fs::{renameat_with, statfs, statvfs, RenameFlags, CWD};
use std::{
    fs::{self, File, OpenOptions, Permissions},
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};
use tempfile::TempDir;
mod measurement;
mod tests;
mod upgrade;

const LOCK: &str = ".lumen-ledger.lock";
const STORE: &str = "rust-local";
const DB: &str = "ledger.sqlite";
const SIDES: [&str; 3] = [
    "ledger.sqlite-wal",
    "ledger.sqlite-shm",
    "ledger.sqlite-journal",
];
type Hook<'a> = &'a dyn Fn(&str) -> Result<()>;
fn pass(_: &str) -> Result<()> {
    Ok(())
}

struct Sandbox {
    root: TempDir,
}
impl Sandbox {
    fn new() -> Result<Self> {
        let root = tempfile::Builder::new()
            .prefix("synthetic-lumen-")
            .permissions(Permissions::from_mode(0o700))
            .tempdir()?;
        let mut file = create(&root.path().join(LOCK))?;
        let mut nonce = [0; 32];
        getrandom::fill(&mut nonce).map_err(|_| anyhow::anyhow!("entropy"))?;
        write!(file, "{nonce:02x?}")?;
        file.sync_all()?;
        Ok(Self { root })
    }
    fn path(&self) -> &Path {
        self.root.path()
    }
    fn db(&self) -> PathBuf {
        self.path().join(STORE).join(DB)
    }
    fn open(&self) -> Result<Guard> {
        open(self.path(), &History::shipped()?, &pass)
    }
}
// Field order keeps the profile reservation until SQLite closes.
struct Guard {
    db: Connection,
    _lock: File,
}
fn create(path: &Path) -> Result<File> {
    Ok(OpenOptions::new()
        .write(true)
        .read(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?)
}
fn private(p: &Path, dir: bool) -> Result<(u64, u64)> {
    let m = p.symlink_metadata()?;
    ensure!(
        m.uid() == rustix::process::geteuid().as_raw()
            && m.mode() & 0o7777 == if dir { 0o700 } else { 0o600 },
        "private ownership required"
    );
    ensure!(
        if dir {
            m.is_dir()
        } else {
            m.is_file() && m.nlink() == 1
        },
        "alias"
    );
    Ok((m.dev(), m.ino()))
}
fn sync(p: &Path) -> Result<()> {
    File::open(p)?.sync_all()?;
    Ok(())
}
fn rename(src: &Path, dst: &Path) -> Result<()> {
    renameat_with(CWD, src, CWD, dst, RenameFlags::NOREPLACE)?;
    Ok(())
}
fn exists(p: &Path) -> Result<bool> {
    match p.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}
fn connect(p: &Path, write: bool) -> Result<Connection> {
    private(p, false)?;
    let flags = if write {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    } else {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    };
    configure(Connection::open_with_flags(
        p,
        flags | OpenFlags::SQLITE_OPEN_NOFOLLOW | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?)
}
fn close(c: Connection) -> Result<()> {
    c.close().map_err(|(_, e)| e)?;
    Ok(())
}
fn check(c: &Connection, h: &History) -> Result<usize> {
    let v = h.recognize(c)?;
    timed("structural", || structural(c))?;
    Ok(v)
}
fn reserve(root: &Path) -> Result<File> {
    private(root, true)?;
    ensure!(root.canonicalize()? == root, "root alias");
    ensure!(
        matches!(
            statfs(root)?.f_type as u64,
            0xef53 | 0x794c7630 | 0x01021994 | 0x58465342 | 0x9123683e
        ),
        "unsupported filesystem"
    );
    let p = root.join(LOCK);
    let id = private(&p, false)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(rustix::fs::OFlags::NOFOLLOW.bits() as i32)
        .open(&p)?;
    lock.try_lock().context("profile busy")?;
    let m = lock.metadata()?;
    ensure!(
        id == (m.dev(), m.ino()) && private(&p, false)? == id,
        "lock changed"
    );
    Ok(lock)
}
fn clean_root(root: &Path) -> Result<()> {
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_str().context("unknown profile entry")?;
        if name.starts_with(".identity-") {
            private(&entry.path(), false)?;
        } else if name != LOCK && name != STORE && name != ".bound" {
            ensure!(
                name.starts_with(".init-") || name.starts_with(".before-"),
                "legacy or ambiguous profile"
            );
            private(&entry.path(), true)?;
        }
    }
    Ok(())
}
fn space(root: &Path, size: u64, hook: Hook) -> Result<()> {
    hook("space")?;
    let fs = statvfs(root)?;
    let need = 4 * u128::from(size) + 32 * 1024 * 1024;
    ensure!(
        u128::from(fs.f_bavail) * u128::from(fs.f_frsize) >= need,
        "insufficient recovery space"
    );
    Ok(())
}
fn stage(root: &Path, h: &History, hook: Hook) -> Result<()> {
    space(root, 0, hook)?;
    let dir = tempfile::Builder::new()
        .prefix(".init-")
        .permissions(Permissions::from_mode(0o700))
        .tempdir_in(root)?;
    let p = dir.path().join(DB);
    create(&p)?;
    hook("staged")?;
    let mut c = connect(&p, true)?;
    h.initialize(&mut c, &crate::clock::SystemClock)?;
    close(c)?;
    hook("seeded")?;
    let c = connect(&p, false)?;
    ensure!(check(&c, h)? == 1, "initial version");
    close(c)?;
    ensure!(fs::read_dir(dir.path())?.count() == 1, "staged sidecars");
    sync(&p)?;
    sync(dir.path())?;
    clean_root(root)?;
    ensure!(!exists(&root.join(".bound"))?, "prior profile");
    hook("publish")?;
    rename(dir.path(), &root.join(STORE))?;
    let _ = dir.keep();
    hook("published")?;
    sync(root)?;
    hook("directory synced")
}
fn header<const N: usize>(p: &Path) -> Result<[u8; N]> {
    let mut b = [0; N];
    File::open(p)?.read_exact(&mut b)?;
    Ok(b)
}
fn identity(c: &Connection) -> Result<String> {
    Ok(
        c.query_one("SELECT hex(ledger_id)||hex(epoch) FROM ledger", [], |r| {
            r.get(0)
        })?,
    )
}
fn preflight(c: Connection, h: &History, binding: &Path) -> Result<String> {
    timed("preflight_check", || check(&c, h))?;
    let id = identity(&c)?;
    if exists(binding)? {
        ensure!(fs::read_to_string(binding)? == id, "different lineage");
    }
    close(c)?;
    Ok(id)
}
fn inspect(folder: &Path, h: &History, binding: &Path, hook: Hook) -> Result<((u64, u64), String)> {
    private(folder, true)?;
    let p = folder.join(DB);
    let id = private(&p, false).context("prior ledger missing or unsafe")?;
    for item in fs::read_dir(folder)? {
        let path = item?.path();
        ensure!(
            path == p || SIDES.iter().any(|s| folder.join(s) == path),
            "unexpected sidecar"
        );
        private(&path, false)?;
    }
    ensure!(p.metadata()?.len() >= 512, "empty or truncated ledger");
    let head = header::<100>(&p)?;
    ensure!(&head[..16] == b"SQLite format 3\0", "foreign format");
    ensure!(
        head[68..72] == (APP as u32).to_be_bytes(),
        "Python or foreign application id"
    );
    let wal_mode = head[18..20] == [2, 2];
    ensure!(wal_mode || head[18..20] == [1, 1], "invalid journal mode");
    let page = match u16::from_be_bytes([head[16], head[17]]) {
        1 => 65536u32,
        n => u32::from(n),
    };
    ensure!(
        page.is_power_of_two() && (512..=65536).contains(&page),
        "page size"
    );
    let [wal, shm, journal] = SIDES.map(|s| folder.join(s));
    let (w, s, j) = (exists(&wal)?, exists(&shm)?, exists(&journal)?);
    ensure!(
        (!s || w) && (!w || wal_mode) && (!j || !wal_mode),
        "incoherent sidecars"
    );
    if w && wal.metadata()?.len() != 0 {
        let b = header::<32>(&wal)?;
        ensure!(
            matches!(&b[..4], b"\x37\x7f\x06\x82" | b"\x37\x7f\x06\x83"),
            "invalid WAL"
        );
        ensure!(
            b[4..8] == 3007000u32.to_be_bytes()
                && b[8..12] == page.to_be_bytes()
                && (wal.metadata()?.len() - 32) % (24 + u64::from(page)) == 0,
            "incomplete or inconsistent WAL"
        );
    }
    if s {
        let size = shm.metadata()?.len();
        ensure!(size > 0 && size % 32768 == 0, "incomplete shared index");
    }
    if j && journal.metadata()?.len() != 0 {
        let b = header::<8>(&journal)?;
        ensure!(journal.metadata()?.len() >= 512, "truncated journal");
        ensure!(
            b == [0; 8] || b == [0xd9, 0xd5, 5, 0xf9, 0x20, 0xa1, 0x63, 0xd7],
            "invalid journal"
        );
    }
    let lineage = if wal_mode || j {
        // Recover only a private copy first. SQLite reconstructs transient SHM.
        let tmp = tempfile::Builder::new()
            .permissions(Permissions::from_mode(0o700))
            .tempdir()?;
        let files = [&p, &wal, &journal];
        let mut total = 0u64;
        for src in files {
            if exists(src)? {
                total = total.checked_add(src.metadata()?.len()).context("size")?;
            }
        }
        space(tmp.path(), total, hook)?;
        for src in files {
            if exists(src)? {
                timed("copy", || {
                    Ok(fs::copy(
                        src,
                        tmp.path().join(src.file_name().context("file")?),
                    )?)
                })?;
            }
        }
        preflight(connect(&tmp.path().join(DB), true)?, h, binding)?
    } else {
        preflight(connect(&p, false)?, h, binding)?
    };
    ensure!(private(&p, false)? == id, "ledger changed");
    Ok((id, lineage))
}
fn exclusive(p: &Path) -> Result<Connection> {
    let c = connect(p, true)?;
    let mode: String = c.query_one("PRAGMA locking_mode=EXCLUSIVE", [], |r| r.get(0))?;
    ensure!(mode == "exclusive", "exclusive mode");
    c.execute_batch("BEGIN EXCLUSIVE; COMMIT;")
        .context("SQLite busy")?;
    prove_lock(p)?;
    Ok(c)
}
fn prove_lock(p: &Path) -> Result<()> {
    let other = Connection::open_with_flags(
        p,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    other.busy_timeout(std::time::Duration::ZERO)?;
    other.execute_batch("PRAGMA foreign_keys=ON;")?;
    ensure!(number(&other, "PRAGMA foreign_keys")? == 1, "foreign keys");
    let result = other.query_one("SELECT count(*) FROM sqlite_schema", [], |r| {
        r.get::<_, i64>(0)
    });
    ensure!(
        matches!(result,Err(ref e) if e.sqlite_error_code()==Some(rusqlite::ErrorCode::DatabaseBusy)),
        "SQLite exclusion lost"
    );
    Ok(())
}
fn open(root: &Path, h: &History, hook: Hook) -> Result<Guard> {
    let lock = timed("profile_lock", || reserve(root))?;
    clean_root(root)?;
    let folder = root.join(STORE);
    let binding = root.join(".bound");
    if exists(&binding)? {
        private(&binding, false)?;
        ensure!(exists(&folder)?, "prior Rust profile missing");
    }
    if !exists(&folder)? {
        for entry in fs::read_dir(root)? {
            ensure!(
                !entry?.file_name().to_string_lossy().starts_with(".before-"),
                "missing upgraded ledger"
            );
        }
        stage(root, h, hook)?;
    }
    let p = folder.join(DB);
    let (id, lineage) = timed("inspect", || inspect(&folder, h, &binding, hook))?;
    hook("inspected")?;
    ensure!(private(&p, false)? == id, "source changed");
    let db = timed("sqlite_lock", || exclusive(&p))?;
    ensure!(private(&p, false)? == id, "source changed");
    let version = timed("locked_check", || check(&db, h))?;
    ensure!(identity(&db)? == lineage, "lineage changed");
    if !exists(&binding)? {
        let mut file = tempfile::Builder::new()
            .prefix(".identity-")
            .tempfile_in(root)?;
        file.write_all(lineage.as_bytes())?;
        file.as_file().sync_all()?;
        file.persist_noclobber(&binding)?;
        sync(root)?;
    }
    let db = if version < h.latest() {
        upgrade::run(db, &p, h, version, hook)?
    } else {
        db
    };
    Ok(Guard { db, _lock: lock })
}

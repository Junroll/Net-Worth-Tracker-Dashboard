use super::*;
#[test]
fn fresh_and_repeat() -> Result<()> {
    let s = Sandbox::new()?;
    let g = s.open()?;
    let id = identity(&g.db)?;
    assert!(s.open().is_err());
    prove_lock(&s.db())?;
    drop(g);
    let before = fs::read(s.db())?;
    for _ in 0..2 {
        let g = s.open()?;
        assert_eq!(identity(&g.db)?, id);
        assert_eq!(fs::read_dir(s.path())?.count(), 3);
    }
    assert_eq!(before, fs::read(s.db())?);
    Ok(())
}
use std::{
    collections::BTreeMap,
    os::unix::fs::symlink,
    process::{Command, ExitStatus},
};
fn snapshot(dir: &Path) -> Result<BTreeMap<PathBuf, Vec<u8>>> {
    let mut entries = BTreeMap::new();
    for entry in fs::read_dir(dir)? {
        let p = entry?.path();
        let data = if p.is_symlink() {
            p.read_link()?.as_os_str().as_encoded_bytes().to_vec()
        } else if p.is_dir() {
            entries.extend(snapshot(&p)?);
            vec![]
        } else {
            fs::read(&p)?
        };
        entries.insert(p, data);
    }
    Ok(entries)
}
fn refuse(s: &Sandbox) -> Result<()> {
    let before = snapshot(s.path())?;
    assert!(s.open().is_err());
    assert_eq!(snapshot(s.path())?, before);
    Ok(())
}
#[test]
fn refuse_without_repair() -> Result<()> {
    for sql in [
 "PRAGMA application_id=0","PRAGMA application_id=55","PRAGMA user_version=0","PRAGMA user_version=-1","PRAGMA user_version=2",
 "DELETE FROM ledger","DELETE FROM worker","DROP INDEX bar_span_day_instrument_id","CREATE VIEW extra AS SELECT 1",
 "CREATE TRIGGER rogue AFTER UPDATE ON ledger BEGIN DELETE FROM worker; END;",
 "PRAGMA ignore_check_constraints=ON; UPDATE ledger SET family='wrong';",
 "PRAGMA ignore_check_constraints=ON; UPDATE ledger SET money_policy=2;",
 "UPDATE ledger SET epoch=randomblob(16)",
 "INSERT INTO account(id,position,name,portfolio,account_type) VALUES(randomblob(16),1,'x',0,'Checking')"
 ]{
 let s=Sandbox::new()?;s.open()?.db.execute_batch(sql)?;refuse(&s)?;
 }
    for name in ["lumen.db", "networth-dev.db-wal", ".bound"] {
        let s = Sandbox::new()?;
        create(&s.path().join(name))?;
        refuse(&s)?;
    }
    for side in SIDES {
        let s = Sandbox::new()?;
        drop(s.open()?);
        create(&s.db().with_file_name(side))?.write_all(b"invalid")?;
        refuse(&s)?;
        fs::remove_file(s.db())?;
        refuse(&s)?;
    }
    let s = Sandbox::new()?;
    drop(s.open()?);
    fs::remove_file(s.db())?;
    refuse(&s)?;
    create(&s.db())?;
    refuse(&s)?;
    let python = connect(&s.db(), true)?;
    python.execute_batch(include_str!(
        "../../../../backend/app/migrations/sql/001.sql"
    ))?;
    python.pragma_update(None, "user_version", 1)?;
    close(python)?;
    refuse(&s)?;
    fs::remove_dir_all(s.path().join(STORE))?;
    refuse(&s)?;
    Ok(())
}
#[test]
fn aliases_and_permissions() -> Result<()> {
    let s = Sandbox::new()?;
    drop(s.open()?);
    let alt = Sandbox::new()?;
    let link = alt.path().join("alias");
    fs::hard_link(s.db(), &link)?;
    refuse(&s)?;
    fs::remove_file(&link)?;
    fs::set_permissions(s.db(), Permissions::from_mode(0o400))?;
    refuse(&s)?;
    fs::set_permissions(s.db(), Permissions::from_mode(0o600))?;
    fs::rename(s.db(), &link)?;
    symlink(&link, s.db())?;
    refuse(&s)?;
    fs::remove_file(s.db())?;
    fs::remove_dir(s.path().join(STORE))?;
    symlink(alt.path(), s.path().join(STORE))?;
    refuse(&s)?;
    Ok(())
}
fn child(s: &Sandbox, mode: &str) -> Result<ExitStatus> {
    Ok(Command::new(std::env::current_exe()?)
        .current_dir(s.path())
        .args([
            "--exact",
            "foundation::profile::tests::process",
            "--nocapture",
        ])
        .env("SYNTHETIC_NONCE", fs::read_to_string(s.path().join(LOCK))?)
        .env("SYNTHETIC_CASE", mode)
        .status()?)
}
#[test]
fn process() -> Result<()> {
    let Ok(mode) = std::env::var("SYNTHETIC_CASE") else {
        return Ok(());
    };
    let root = std::env::current_dir()?;
    ensure!(
        root.parent() == Some(std::env::temp_dir().canonicalize()?.as_path())
            && root
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("synthetic-lumen-"),
        "synthetic child"
    );
    ensure!(
        fs::read_to_string(root.join(LOCK))? == std::env::var("SYNTHETIC_NONCE")?,
        "test capability"
    );
    let p = root.join(STORE).join(DB);
    if mode == "wal" || mode == "hot" || mode == "foreign wal" {
        let c = connect(&p, true)?;
        if mode == "hot" {
            c.execute_batch("PRAGMA cache_size=1; BEGIN EXCLUSIVE; UPDATE ledger SET change_seq=99; UPDATE worker SET input_rev=99; CREATE TABLE spill(data BLOB); INSERT INTO spill VALUES(zeroblob(1000000));")?;
        } else {
            c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE ledger SET change_seq=37;")?;
            if mode == "foreign wal" {
                c.execute_batch("CREATE VIEW rogue AS SELECT 1;")?;
            }
        }
        std::process::exit(86)
    }
    let (h, mode) = if let Some(point) = mode.strip_prefix("upgrade ") {
        (future()?, point)
    } else {
        (History::shipped()?, mode.as_str())
    };
    let result = open(&root, &h, &|point| {
        if point == mode {
            std::process::exit(86)
        }
        Ok(())
    });
    if mode == "busy" {
        ensure!(result.is_err(), "expected contention");
        return Ok(());
    }
    anyhow::bail!("fault point missed: {mode} {:?}", result.err())
}
#[test]
fn contention() -> Result<()> {
    let s = Sandbox::new()?;
    let h = History::shipped()?;
    let g = open(s.path(), &h, &|p| {
        if p == "publish" {
            ensure!(child(&s, "busy")?.success(), "racing creator");
        }
        Ok(())
    })?;
    assert!(child(&s, "busy")?.success());
    drop(g);
    for journal in ["DELETE", "WAL"] {
        for mode in ["DEFERRED", "IMMEDIATE"] {
            let c = connect(&s.db(), true)?;
            c.execute_batch(&format!(
                "PRAGMA journal_mode={journal}; BEGIN {mode}; SELECT * FROM ledger;"
            ))?;
            assert!(child(&s, "busy")?.success(), "{journal} {mode}");
            c.execute_batch("ROLLBACK;")?;
            close(c)?;
            drop(s.open()?);
        }
    }
    Ok(())
}
#[test]
fn crash_publication_and_competitor() -> Result<()> {
    for point in [
        "staged",
        "seeded",
        "publish",
        "published",
        "directory synced",
    ] {
        let s = Sandbox::new()?;
        assert_eq!(child(&s, point)?.code(), Some(86));
        for _ in 0..2 {
            assert_eq!(number(&s.open()?.db, "SELECT change_seq FROM ledger")?, 0);
        }
    }
    let s = Sandbox::new()?;
    let winner = Sandbox::new()?;
    drop(winner.open()?);
    let bytes = fs::read(winner.db())?;
    assert!(open(s.path(), &History::shipped()?, &|p| {
        if p == "publish" {
            fs::rename(winner.path().join(STORE), s.path().join(STORE))?;
        }
        Ok(())
    })
    .is_err());
    assert_eq!(fs::read(s.db())?, bytes);
    for _ in 0..2 {
        drop(s.open()?);
    }
    Ok(())
}
#[test]
fn committed_wal_and_hot_journal() -> Result<()> {
    for mode in ["wal", "hot", "foreign wal"] {
        let s = Sandbox::new()?;
        drop(s.open()?);
        assert_eq!(child(&s, mode)?.code(), Some(86));
        let side = s
            .db()
            .with_file_name(SIDES[if mode == "hot" { 2 } else { 0 }]);
        assert!(side.metadata()?.len() > 512);
        if mode == "foreign wal" {
            refuse(&s)?;
            continue;
        }
        for _ in 0..2 {
            assert_eq!(
                number(&s.open()?.db, "SELECT change_seq FROM ledger")?,
                if mode == "wal" { 37 } else { 0 }
            );
        }
    }
    Ok(())
}

#[path = "../../../assets.rs"]
mod assets;
use super::super::catalog::SHIPPED;
fn future() -> Result<History> {
    use sha2::{Digest, Sha256};
    let files = [
        SHIPPED[0][0],
        ("002.sql", "CREATE INDEX second ON account(name);"),
        ("003.sql", "CREATE INDEX third ON goal(title);"),
    ];
    let tmp = tempfile::tempdir()?;
    let mut manifest = Vec::new();
    for (index, (name, sql)) in files.iter().enumerate() {
        fs::write(tmp.path().join(name), sql)?;
        let sha = format!("{:x}", Sha256::digest(sql));
        manifest.push(serde_json::json!({"version":index+1,"files":[[name,sha]]}));
    }
    let raw = serde_json::to_vec(&manifest)?;
    fs::write(tmp.path().join("history.json"), &raw)?;
    let pin = format!("{:x}", Sha256::digest(&raw));
    ensure!(
        pin != assets::PIN && pin != assets::RUST_PIN,
        "test manifest isolation"
    );
    let verified = assets::verify(tmp.path(), &pin).map_err(|e| anyhow::anyhow!("{e}"))?;
    let groups: Vec<_> = verified
        .iter()
        .map(|g| [(g[0].0.as_str(), g[0].1.as_str())])
        .collect();
    History::build(&groups.iter().map(|g| g.as_slice()).collect::<Vec<_>>())
}
fn images(s: &Sandbox) -> Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for entry in fs::read_dir(s.path())? {
        let path = entry?.path().join("verified.sqlite");
        if path.is_file() {
            paths.push(path)
        }
    }
    Ok(paths)
}
#[test]
fn backup_and_forward() -> Result<()> {
    let h = future()?;
    let s = Sandbox::new()?;
    s.open()?.db.execute_batch(include_str!("../fixture.sql"))?;
    assert_eq!(child(&s, "wal")?.code(), Some(86));
    for _ in 0..2 {
        let g = open(s.path(), &h, &pass)?;
        assert_eq!(number(&g.db, "PRAGMA user_version")?, 3);
        assert_eq!(number(&g.db, "SELECT change_seq FROM ledger")?, 37);
        assert_eq!(number(&g.db, "SELECT count(*) FROM posting")?, 4);
    }
    let copies = images(&s)?;
    assert_eq!(copies.len(), 1);
    let prior = connect(&copies[0], false)?;
    assert_eq!(check(&prior, &h)?, 1);
    assert_eq!(number(&prior, "SELECT change_seq FROM ledger")?, 37);
    assert_eq!(number(&prior, "SELECT count(*) FROM posting")?, 4);
    refuse(&s)?;
    Ok(())
}
#[test]
fn refuse_untrusted_transitions() {
    for (name, sql) in [
        ("003.sql", "CREATE INDEX skipped ON account(name);"),
        ("002.sql", "COMMIT;"),
        ("002.sql", "CREATE INDEX x ON account(name); COMMIT;"),
        ("002.sql", "CREATE INDEX x ON missing(name);"),
        ("002.sql", "CREATE INDEX x ON account(name)"),
    ] {
        assert!(History::build(&[SHIPPED[0], &[(name, sql)]]).is_err());
    }
    assert!(History::build(&[&[("001.sql", "CREATE TABLE bad(a);")]]).is_err());
}
fn recover(s: &Sandbox, h: &History, committed: bool) -> Result<()> {
    // Inspect actual disk state before permitting an explicit retry.
    let c = connect(&s.db(), true)?;
    assert_eq!(check(&c, h)?, if committed { 3 } else { 1 });
    assert_eq!(number(&c, "SELECT change_seq FROM ledger")?, 37);
    close(c)?;
    for _ in 0..2 {
        let g = open(s.path(), h, &pass)?;
        assert_eq!(check(&g.db, h)?, 3);
        assert_eq!(number(&g.db, "SELECT change_seq FROM ledger")?, 37);
        assert_eq!(number(&g.db, "SELECT count(*) FROM intent")?, 1);
    }
    for prior in images(s)? {
        let c = connect(&prior, false)?;
        assert_eq!(check(&c, h)?, 1);
        assert_eq!(number(&c, "SELECT change_seq FROM ledger")?, 37);
    }
    Ok(())
}
#[test]
fn upgrade_crash_matrix() -> Result<()> {
    let h = future()?;
    for point in [
        "backup",
        "copied",
        "verified",
        "step",
        "before version",
        "after version",
        "before commit",
        "after commit",
        "checkpoint",
        "reopen",
    ] {
        let s = Sandbox::new()?;
        s.open()?.db.execute_batch(include_str!("../fixture.sql"))?;
        if point == "checkpoint" || point == "after commit" {
            assert_eq!(child(&s, "wal")?.code(), Some(86));
        } else {
            s.open()?
                .db
                .execute("UPDATE ledger SET change_seq=37", [])?;
        }
        assert_eq!(
            child(&s, &format!("upgrade {point}"))?.code(),
            Some(86),
            "{point}"
        );
        let committed = matches!(point, "after commit" | "checkpoint" | "reopen");
        assert_eq!(
            images(&s)?.len(),
            usize::from(!matches!(point, "backup" | "copied"))
        );
        recover(&s, &h, committed)?;
    }
    Ok(())
}
#[test]
fn upgrade_failures() -> Result<()> {
    let h = future()?;
    for fault in [
        "space",
        "backup",
        "copied",
        "step",
        "before commit",
        "after commit",
        "checkpoint",
        "reopen",
    ] {
        let s = Sandbox::new()?;
        s.open()?.db.execute_batch(include_str!("../fixture.sql"))?;
        s.open()?
            .db
            .execute("UPDATE ledger SET change_seq=37", [])?;
        let bytes = fs::read(s.db())?;
        let failure = open(s.path(), &h, &|point| {
            if point == fault {
                if point == "copied" {
                    for entry in fs::read_dir(s.path())? {
                        let p = entry?.path().join("unverified.sqlite");
                        if p.is_file() {
                            connect(&p, true)?.execute("UPDATE ledger SET change_seq=1", [])?;
                        }
                    }
                } else {
                    anyhow::bail!("injected I/O: {point}")
                }
            }
            Ok(())
        })
        .err()
        .context("fault escaped")?;
        if fault == "copied" {
            assert!(failure.to_string().contains("backup mismatch"));
        }
        let committed = matches!(fault, "after commit" | "checkpoint" | "reopen");
        if !committed {
            assert_eq!(fs::read(s.db())?, bytes);
        }
        if matches!(fault, "space" | "backup" | "copied") {
            assert!(images(&s)?.is_empty());
        }
        recover(&s, &h, committed)?;
    }
    Ok(())
}
#[test]
fn real_constraint_and_page_exhaustion() -> Result<()> {
    let s = Sandbox::new()?;
    s.open()?.db.execute_batch(include_str!("../fixture.sql"))?;
    let broken = History::build(&[
        SHIPPED[0],
        &[("002.sql", "CREATE UNIQUE INDEX bad ON posting(day);")],
    ])?;
    assert!(open(s.path(), &broken, &pass).is_err());
    assert_eq!(images(&s)?.len(), 1);
    for _ in 0..2 {
        drop(s.open()?);
    }
    let g = s.open()?;
    let count = number(&g.db, "PRAGMA page_count")?;
    assert_eq!(
        number(&g.db, &format!("PRAGMA max_page_count={count}"))?,
        count
    );
    let failure =
        g.db.execute("UPDATE account SET bank=hex(zeroblob(1000000))", [])
            .unwrap_err();
    assert_eq!(
        failure.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DiskFull)
    );
    drop(g);
    for _ in 0..2 {
        drop(s.open()?);
    }
    Ok(())
}

#[test]
fn torn_sidecar_and_replaced_file() -> Result<()> {
    let s = Sandbox::new()?;
    drop(s.open()?);
    assert_eq!(child(&s, "wal")?.code(), Some(86));
    let wal = s.db().with_file_name(SIDES[0]);
    let bytes = fs::read(&wal)?;
    fs::write(&wal, &bytes[..bytes.len() - 1])?;
    refuse(&s)?;
    fs::write(&wal, bytes)?;
    for _ in 0..2 {
        assert_eq!(number(&s.open()?.db, "SELECT change_seq FROM ledger")?, 37);
    }
    let swapped = Sandbox::new()?;
    drop(swapped.open()?);
    let h = History::shipped()?;
    let original = swapped.path().join("preserved");
    let replacement = fs::read(swapped.db())?;
    let result = open(s.path(), &h, &|point| {
        if point == "inspected" {
            fs::rename(s.db(), &original)?;
            fs::rename(swapped.db(), s.db())?;
        }
        Ok(())
    });
    assert!(result.is_err());
    assert_eq!(fs::read(s.db())?, replacement);
    refuse(&s)?;
    Ok(())
}

#[test]
fn actual_permission_failure_and_space_budget() -> Result<()> {
    let s = Sandbox::new()?;
    drop(s.open()?);
    assert!(space(s.path(), u64::MAX, &pass).is_err());
    let before = snapshot(s.path())?;
    fs::set_permissions(s.db(), Permissions::from_mode(0o000))?;
    if !rustix::process::geteuid().is_root() {
        assert_eq!(
            File::open(s.db()).unwrap_err().kind(),
            std::io::ErrorKind::PermissionDenied
        );
    }
    assert!(s.open().is_err());
    fs::set_permissions(s.db(), Permissions::from_mode(0o600))?;
    assert_eq!(before, snapshot(s.path())?);
    for _ in 0..2 {
        drop(s.open()?);
    }
    Ok(())
}

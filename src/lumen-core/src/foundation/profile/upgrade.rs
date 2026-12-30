use super::super::catalog::digest;
use super::*;
use rusqlite::{
    backup::{Backup, StepResult},
    TransactionBehavior,
};
type Evidence = Vec<(u64, [u8; 32])>;
pub(super) fn evidence(c: &Connection, h: &History) -> Result<Evidence> {
    h.reads.iter().map(|q| digest(c, q)).collect()
}
fn budget(c: &Connection, p: &Path, hook: Hook) -> Result<()> {
    let logical = number(c, "PRAGMA page_count")?
        .checked_mul(number(c, "PRAGMA page_size")?)
        .context("size")?;
    let mut size = p.metadata()?.len().max(logical.try_into()?);
    for side in SIDES {
        let q = p.with_file_name(side);
        if exists(&q)? {
            size = size.checked_add(q.metadata()?.len()).context("size")?;
        }
    }
    space(p, size, hook)
}
pub(super) fn backup(
    c: &Connection,
    p: &Path,
    h: &History,
    version: usize,
    before: &Evidence,
    hook: Hook,
) -> Result<()> {
    let root = p.parent().and_then(Path::parent).context("profile")?;
    budget(c, p, hook)?;
    ensure!(c.is_autocommit(), "active source transaction");
    prove_lock(p)?;
    let dir = tempfile::Builder::new()
        .prefix(".before-")
        .permissions(Permissions::from_mode(0o700))
        .tempdir_in(root)?
        .keep();
    let candidate = dir.join("unverified.sqlite");
    create(&candidate)?;
    let mut dst = connect(&candidate, true)?;
    hook("backup")?;
    {
        let b = Backup::new(c, &mut dst)?;
        loop {
            match b.step(1024)? {
                StepResult::Done => break,
                StepResult::More => budget(c, p, hook)?,
                _ => anyhow::bail!("backup interrupted"),
            }
        }
    }
    // Make the independent image self-contained even for WAL sources.
    let journal: String = dst.query_one("PRAGMA journal_mode=DELETE", [], |r| r.get(0))?;
    ensure!(journal == "delete", "backup sidecars");
    close(dst)?;
    hook("copied")?;
    let copy = connect(&candidate, false)?;
    ensure!(
        check(&copy, h)? == version && &evidence(&copy, h)? == before,
        "backup mismatch"
    );
    close(copy)?;
    ensure!(fs::read_dir(&dir)?.count() == 1, "unexpected backup files");
    prove_lock(p)?;
    sync(&candidate)?;
    rename(&candidate, &dir.join("verified.sqlite"))?;
    sync(&dir)?;
    sync(root)?;
    hook("verified")
}
pub(super) fn run(
    mut c: Connection,
    p: &Path,
    h: &History,
    version: usize,
    hook: Hook,
) -> Result<Connection> {
    let id = private(p, false)?;
    let before = evidence(&c, h)?;
    backup(&c, p, h, version, &before, hook)?;
    budget(&c, p, hook)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Exclusive)?;
    ensure!(
        private(p, false)? == id && check(&tx, h)? == version && evidence(&tx, h)? == before,
        "source changed under lock"
    );
    for v in version + 1..=h.latest() {
        hook("step")?;
        h.apply(&tx, v)?;
        hook("before version")?;
        tx.pragma_update(None, "user_version", i64::try_from(v)?)?;
        hook("after version")?;
        ensure!(
            check(&tx, h)? == v && evidence(&tx, h)? == before,
            "migration changed rows"
        );
    }
    budget(&tx, p, hook)?;
    hook("before commit")?;
    tx.commit()?;
    hook("after commit")?;
    prove_lock(p)?;
    hook("checkpoint")?;
    let busy: i64 = c.query_one("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
    ensure!(busy == 0, "checkpoint busy");
    close(c)?;
    hook("reopen")?;
    ensure!(private(p, false)? == id, "replaced ledger");
    let reopened = exclusive(p)?;
    ensure!(
        check(&reopened, h)? == h.latest() && evidence(&reopened, h)? == before,
        "post-commit verification"
    );
    Ok(reopened)
}

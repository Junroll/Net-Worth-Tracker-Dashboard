// Shared by the build script and its tamper tests only.
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, error::Error, fs, path::Path};

pub const RUST_PIN: &str = "26884e1c6ec948ed30acdf336eabd663e00a089d3cbf6a706eab47a909294fe7";
pub const PIN: &str = "5a4580a972e88d023eff3e66508c7d31b8ddaf61504ad06bb62789931485f5f8";
type Step = Vec<(String, String)>;

fn checked(path: &Path, digest: &str) -> Result<String, Box<dyn Error>> {
    let bytes = fs::read(path)?;
    if format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err("changed migration asset or manifest".into());
    }
    Ok(String::from_utf8(bytes)?)
}

pub fn verify(folder: &Path, pin: &str) -> Result<Vec<Step>, Box<dyn Error>> {
    let raw = checked(&folder.join("history.json"), pin)?;
    let manifest: Vec<serde_json::Value> = serde_json::from_str(&raw)?;
    if manifest.is_empty() {
        return Err("empty history".into());
    }
    let mut inventory = BTreeSet::new();
    for entry in fs::read_dir(folder)? {
        let name = entry?
            .file_name()
            .into_string()
            .map_err(|_| "invalid filename")?;
        if name.ends_with(".sql") {
            inventory.insert(name);
        }
    }
    let mut steps = Vec::new();
    for (index, step) in manifest.into_iter().enumerate() {
        let version = index + 1;
        let files: Step = serde_json::from_value(step["files"].clone())?;
        if step["version"].as_u64() != Some(version as u64)
            || files
                .first()
                .is_none_or(|(name, _)| *name != format!("{version:03}.sql"))
        {
            return Err("invalid migration order".into());
        }
        let mut assets = Vec::new();
        for (name, digest) in files {
            if !inventory.remove(&name) {
                return Err("missing or repeated SQL asset".into());
            }
            let sql = checked(&folder.join(&name), &digest)?;
            assets.push((name, sql));
        }
        steps.push(assets);
    }
    if !inventory.is_empty() {
        return Err("unexpected SQL asset".into());
    }
    Ok(steps)
}

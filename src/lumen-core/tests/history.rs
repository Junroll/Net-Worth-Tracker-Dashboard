#[path = "../assets.rs"]
mod assets;
use assets::{verify, PIN};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

#[test]
fn pin_and_inventory() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../backend/app/migrations/sql");
    let loader = fs::read_to_string(folder.join("../history.py")).unwrap();
    assert!(loader
        .lines()
        .any(|line| line == format!("MANIFEST_SHA256 = \"{PIN}\"")));
    let original = verify(&folder, PIN).unwrap();
    let scratch = tempfile::tempdir().unwrap();
    let dir = scratch.path();
    for item in fs::read_dir(folder).unwrap() {
        let item = item.unwrap();
        fs::copy(item.path(), dir.join(item.file_name())).unwrap();
    }
    assert_eq!(verify(dir, PIN).unwrap(), original);
    let extra = dir.join("unknown.sql");
    fs::write(&extra, "").unwrap();
    assert!(verify(dir, PIN).is_err());
    fs::remove_file(extra).unwrap();
    let first = dir.join("001.sql");
    fs::write(&first, format!("{} ", original[0][0].1)).unwrap();
    assert!(verify(dir, PIN).is_err());
    fs::remove_file(first).unwrap();
    assert!(verify(dir, PIN).is_err());
}

#[test]
fn reject_invalid_manifests_even_with_matching_test_pins() {
    let scratch = tempfile::tempdir().unwrap();
    let dir = scratch.path();
    let hash = format!("{:x}", Sha256::digest("SELECT 1;"));
    let file = |name: &str| json!([name, hash]);
    for name in ["001.sql", "002.sql"] {
        fs::write(dir.join(name), "SELECT 1;").unwrap();
    }
    let one = json!({"version":1,"files":[file("001.sql")]});
    let two = json!({"version":2,"files":[file("002.sql")]});
    let check = |raw: &str| {
        fs::write(dir.join("history.json"), raw).unwrap();
        assert!(verify(dir, PIN).is_err());
        verify(dir, &format!("{:x}", Sha256::digest(raw)))
    };
    assert_eq!(check(&json!([one, two]).to_string()).unwrap().len(), 2);
    assert!(check("{").is_err());
    for bad in [
        json!([]),
        json!([two, one]),
        json!([one, one]),
        json!([one,{"version":3,"files":[file("002.sql")]}]),
        json!([{"version":1,"files":[]}]),
        json!([{"version":1,"files":[file("002.sql"),file("001.sql")]}]),
        json!([{"version":1,"files":[file("001.sql"),file("001.sql")]},two]),
        json!([{"version":1,"files":[["001.sql"]]},two]),
    ] {
        assert!(check(&bad.to_string()).is_err());
    }
}

#[test]
fn rust_inventory() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let tmp = tempfile::tempdir().unwrap();
    for name in ["001.sql", "history.json"] {
        fs::copy(root.join(name), tmp.path().join(name)).unwrap();
    }
    let check = || verify(tmp.path(), assets::RUST_PIN);
    assert_eq!(check().unwrap().len(), 1);
    let extra = tmp.path().join("002.sql");
    fs::write(&extra, "").unwrap();
    assert!(check().is_err());
    fs::remove_file(extra).unwrap();
    fs::write(tmp.path().join("001.sql"), "SELECT 1;").unwrap();
    assert!(check().is_err());
}

mod assets;

use std::{env, fs, path::Path};

fn main() {
    let folder = Path::new("../backend/app/migrations/sql");
    println!("cargo:rerun-if-changed={}", folder.display());
    let steps = assets::verify(folder, assets::PIN).expect("invalid Lumen migration history");
    // Embed exactly the verified bytes. Neither the source tree nor a working
    // directory convention is required at runtime.
    let mut source = String::from("&[");
    for step in steps {
        source.push_str(&format!("&{step:?},"));
    }
    source.push(']');
    fs::write(
        Path::new(&env::var_os("OUT_DIR").unwrap()).join("history.rs"),
        source,
    )
    .unwrap();
}

mod assets;

use std::{env, fs, path::Path};

fn main() {
    embed(
        Path::new("../backend/app/migrations/sql"),
        assets::PIN,
        "history.rs",
    );
    embed(Path::new("migrations"), assets::RUST_PIN, "rust_history.rs");
}

fn embed(folder: &Path, pin: &str, output: &str) {
    println!("cargo:rerun-if-changed={}", folder.display());
    let steps = assets::verify(folder, pin).expect("invalid Lumen migration history");
    // Embed exactly the verified bytes. Neither the source tree nor a working
    // directory convention is required at runtime.
    let mut source = String::from("&[");
    for step in steps {
        source.push_str(&format!("&{step:?},"));
    }
    source.push(']');
    fs::write(
        Path::new(&env::var_os("OUT_DIR").unwrap()).join(output),
        source,
    )
    .unwrap();
}

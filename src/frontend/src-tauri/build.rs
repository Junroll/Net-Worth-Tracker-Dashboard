fn main() {
    println!("cargo:rustc-check-cfg=cfg(lumen_lab)");
    println!("cargo:rerun-if-env-changed=LUMEN_EDITION");
    println!("cargo:rerun-if-env-changed=LUMEN_UPDATE_PUBLIC_KEY");
    match std::env::var("LUMEN_EDITION").as_deref() {
        Ok("lab") => println!("cargo:rustc-cfg=lumen_lab"),
        Ok("production") => (),
        _ => panic!("Select an edition with npm run desktop:dev, desktop:build or desktop:check"),
    }
    assert_eq!(
        std::env::var("LUMEN_EDITION").unwrap() == "production",
        cfg!(feature = "production-updates"),
        "Mismatched updater features"
    );
    tauri_build::build()
}

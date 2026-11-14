fn main() {
    // install.rs and account.rs read these at compile time, so a dev build
    // can point at a local API and Hub.
    println!("cargo:rerun-if-env-changed=BEDROCKNEXUS_API_URL");
    println!("cargo:rerun-if-env-changed=BEDROCKNEXUS_SITE_URL");
    tauri_build::build()
}

fn main() {
    // install.rs reads this at compile time to accept a local API in development.
    println!("cargo:rerun-if-env-changed=BEDROCKNEXUS_API_URL");
    tauri_build::build()
}

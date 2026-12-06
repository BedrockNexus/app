// Prevents an extra console window on Windows in release builds. Do not remove.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use bedrocknexus_app_lib::versions::job;
use std::path::Path;

fn main() {
    // Before anything else, so panics anywhere below are reported.
    let _sentry = bedrocknexus_app_lib::telemetry::init();

    // The version installer runs this exe again for two small jobs; see
    // versions/job.rs. Neither opens a window.
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--versions-job") if args.len() == 3 => {
            std::process::exit(job::run_from_file(Path::new(&args[2])));
        }
        Some("--copy-file") if args.len() == 5 => {
            std::process::exit(job::copy_file(
                Path::new(&args[2]),
                Path::new(&args[3]),
                Path::new(&args[4]),
            ));
        }
        _ => bedrocknexus_app_lib::run(),
    }
}

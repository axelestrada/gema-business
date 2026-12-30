fn main() {
    println!("cargo:rerun-if-changed=../.env");
    let _ = dotenvy::from_filename("../.env");

    let keys = [
        "GEMA_API_URL",
        "GEMA_SUPABASE_URL",
        "GEMA_SUPABASE_PUBLISHABLE_KEY",
        "GEMA_GOOGLE_WEB_CLIENT_ID",
        "GEMA_POWERSYNC_URL",
    ];

    for key in keys {
        println!("cargo:rerun-if-env-changed={}", key);
        if let Ok(val) = std::env::var(key) {
            println!("cargo:rustc-env={}={}", key, val);
        }
    }

    tauri_build::build()
}

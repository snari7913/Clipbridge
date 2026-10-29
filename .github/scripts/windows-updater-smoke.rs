use tauri_plugin_updater::UpdaterExt;

fn main() {
    let output = std::env::var("CLIPBRIDGE_UPGRADE_RESULT").expect("test result path");
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let handle = app.handle().clone();
            let output = output.clone();
            tauri::async_runtime::spawn(async move {
                let mut stage = "check";
                let result: Result<(), String> = async {
                    let update = handle.updater_builder()
                        .timeout(std::time::Duration::from_secs(15))
                        .build().map_err(|e| e.to_string())?
                        .check().await.map_err(|e| e.to_string())?
                        .ok_or_else(|| "No update available for baseline 0.3.2".to_string())?;
                    println!("Native updater detected {} -> {}", update.current_version, update.version);
                    stage = "download-and-signature";
                    let bytes = update.download(|_, _| {}, || println!("Native download finished"))
                        .await.map_err(|e| e.to_string())?;
                    println!("Native signature verified for {} bytes", bytes.len());
                    stage = "install";
                    update.install(&bytes).map_err(|e| e.to_string())?;
                    Ok(())
                }.await;
                let report = match &result {
                    Ok(()) => serde_json::json!({"ok": true, "stage": stage}),
                    Err(error) => serde_json::json!({"ok": false, "stage": stage, "error": error}),
                };
                println!("{report}");
                std::fs::write(output, report.to_string()).expect("write test result");
                handle.exit(if result.is_ok() { 0 } else { 1 });
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("updater test runtime");
}

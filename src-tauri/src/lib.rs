use serde::Serialize;
use serde_json::Value;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

struct AppState {
    sync_enabled: Arc<AtomicBool>,
    remote_text: Arc<Mutex<Option<String>>>,
    log_path: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceInfo {
    id: String,
    name: String,
    platform: String,
    model: String,
    r#type: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ClipboardChange {
    text: String,
    created_at: String,
}

fn write_log(path: &PathBuf, event: &str, details: &Value) {
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let record = serde_json::json!({ "event": event, "details": details });
        let _ = writeln!(file, "{record}");
    }
}

fn device_id(app: &AppHandle) -> String {
    let data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let path = data_dir.join("device-id");
    if let Ok(value) = fs::read_to_string(&path) {
        let value = value.trim();
        if !value.is_empty() {
            return value.to_string();
        }
    }
    let value = uuid::Uuid::new_v4().to_string();
    let _ = fs::create_dir_all(&data_dir);
    let _ = fs::write(path, &value);
    value
}

#[tauri::command]
fn get_device_info(app: AppHandle) -> DeviceInfo {
    let name = hostname::get()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let platform = if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(windows) {
        "win32"
    } else {
        "linux"
    };
    DeviceInfo {
        id: device_id(&app),
        name: name.clone(),
        platform: platform.into(),
        model: if cfg!(target_os = "macos") {
            "Mac".into()
        } else {
            name
        },
        r#type: "desktop".into(),
    }
}

#[tauri::command]
fn set_sync(enabled: bool, state: State<'_, AppState>) -> Value {
    state.sync_enabled.store(enabled, Ordering::Relaxed);
    serde_json::json!({ "enabled": enabled })
}

#[tauri::command]
fn apply_remote_text(text: String, state: State<'_, AppState>) -> Value {
    if text.is_empty() || text.len() > 1_000_000 {
        return serde_json::json!({ "ok": false });
    }
    match arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(text.clone())) {
        Ok(()) => {
            *state.remote_text.lock().unwrap() = Some(text);
            serde_json::json!({ "ok": true })
        }
        Err(error) => serde_json::json!({ "ok": false, "error": error.to_string() }),
    }
}

#[tauri::command]
fn log_event(event: String, details: Value, state: State<'_, AppState>) -> Value {
    write_log(&state.log_path, &event, &details);
    serde_json::json!({ "ok": true })
}

#[tauri::command]
fn open_auth_browser(app: AppHandle, url: String) -> Result<(), String> {
    const AUTH_ORIGIN: &str = "https://mlhnaizofrknrydaxpuo.supabase.co/auth/v1/authorize";
    if url != AUTH_ORIGIN && !url.starts_with(&format!("{AUTH_ORIGIN}?")) {
        return Err("허용되지 않은 로그인 주소입니다.".into());
    }

    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

fn start_clipboard_monitor(
    app: AppHandle,
    enabled: Arc<AtomicBool>,
    remote_text: Arc<Mutex<Option<String>>>,
) {
    thread::spawn(move || {
        let mut clipboard = loop {
            match arboard::Clipboard::new() {
                Ok(clipboard) => break clipboard,
                Err(_) => thread::sleep(Duration::from_secs(1)),
            }
        };
        let mut last_text = clipboard.get_text().unwrap_or_default();
        loop {
            thread::sleep(Duration::from_millis(350));
            if !enabled.load(Ordering::Relaxed) {
                continue;
            }
            let Ok(text) = clipboard.get_text() else {
                continue;
            };
            if text.is_empty() || text == last_text {
                continue;
            }
            last_text = text.clone();
            let mut remote = remote_text.lock().unwrap();
            if remote.as_ref() == Some(&text) {
                *remote = None;
                continue;
            }
            drop(remote);
            let _ = app.emit(
                "clipboard-local-change",
                ClipboardChange {
                    text,
                    created_at: format!(
                        "{}",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis()
                    ),
                },
            );
        }
    });
}

pub fn run() {
    let enabled = Arc::new(AtomicBool::new(false));
    let remote_text = Arc::new(Mutex::new(None));
    let enabled_for_setup = enabled.clone();
    let remote_for_setup = remote_text.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            #[cfg(windows)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            app.manage(AppState {
                sync_enabled: enabled_for_setup.clone(),
                remote_text: remote_for_setup.clone(),
                log_path: data_dir.join("clipbridge.log"),
            });
            start_clipboard_monitor(
                app.handle().clone(),
                enabled_for_setup.clone(),
                remote_for_setup.clone(),
            );
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_device_info,
            set_sync,
            apply_remote_text,
            log_event,
            open_auth_browser
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Clipbridge");
}

use serde::Serialize;
use serde::Deserialize;
use serde_json::Value;
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU8, Ordering},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
mod reliability;
mod upload;
mod auth_browser;
#[cfg(windows)]
mod windows_support;

struct AppState {
    upload_phase: AtomicU8,
    upload_cancel: tokio::sync::watch::Sender<bool>,
    auth_browser: Mutex<Option<auth_browser::AuthBrowser>>,
    sync_enabled: Arc<AtomicBool>,
    remote_text: Arc<Mutex<Option<String>>>,
    log_path: PathBuf,
    access_token: Mutex<Option<String>>,
    tray_available: AtomicBool,
}

struct UploadGuard(AppHandle);
impl Drop for UploadGuard { fn drop(&mut self) {self.0.state::<AppState>().upload_phase.store(upload::IDLE,Ordering::SeqCst);} }
#[tauri::command]
fn cancel_file_upload(app:AppHandle)->bool {
    let state=app.state::<AppState>();
    if upload::cancel(&state.upload_phase){state.upload_cancel.send_replace(true);true}else{false}
}
async fn abort_upload(app:&AppHandle,client:&reqwest::Client,token:&str,upload:&InitiateResponse) {
    let _=tokio::time::timeout(Duration::from_secs(5),file_api(app,client,token,serde_json::json!({"action":"abort","transferId":upload.transfer.id,"uploadId":upload.upload_id}))).await;
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("app-resumed", ());
    }
}

#[cfg(windows)]
fn fit_windows_work_area(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return; };
    let Ok(Some(monitor)) = window.current_monitor() else { return; };
    let area = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
    // Leave room for the title bar and taskbar on small/high-DPI laptops.
    let width = (area.width - 32.0).max(320.0).min(980.0);
    let height = (area.height - 64.0).max(280.0).min(680.0);
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(width.min(760.0), height)));
    let _ = window.set_size(tauri::LogicalSize::new(width, height));
    let _ = window.center();
}

#[cfg(windows)]
fn setup_windows_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::{menu::{Menu, MenuItem}, tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent}};
    let show = MenuItem::with_id(app, "show", "Clipbridge 열기", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let icon = app.default_window_icon().ok_or("앱 아이콘을 찾을 수 없습니다.")?.clone();
    TrayIconBuilder::with_id("clipbridge")
        .icon(icon).tooltip("Clipbridge · 클립보드 동기화")
        .menu(&menu).show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                show_main_window(tray.app_handle());
            }
        }).build(app)?;
    Ok(())
}

#[tauri::command]
fn set_access_token(token: Option<String>, state: State<'_, AppState>) {
    *state.access_token.lock().unwrap_or_else(|error| error.into_inner()) = token;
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

const FILE_API: &str = "https://clipbridge.duckdns.org/api/files";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadPartTarget {
    part_number: u32,
    url: String,
}

#[derive(Deserialize)]
struct TransferRecord {
    id: String,
    file_name: String,
    mime_type: String,
    size_bytes: i64,
    expires_at: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InitiateResponse {
    transfer: TransferRecord,
    upload_id: String,
    upload_parts: Vec<UploadPartTarget>,
    part_size: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CompletedPart {
    part_number: u32,
    etag: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileTransferResult {
    id: String,
    file_name: String,
    mime_type: String,
    size_bytes: i64,
    expires_at: String,
    status: String,
}

#[derive(Deserialize)]
struct DownloadResponse {
    url: String,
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
async fn apply_remote_text(text: String, app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    if !state.sync_enabled.load(Ordering::Relaxed) || text.is_empty() || text.len() > 1_000_000 {
        return serde_json::json!({ "ok": false });
    }
    let remote_text = state.remote_text.clone();
    let enabled = state.sync_enabled.clone();
    drop(state);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut remote = remote_text.lock().unwrap_or_else(|error| error.into_inner());
        if !enabled.load(Ordering::Relaxed) { return Err("동기화가 일시 정지됐습니다.".to_string()); }
        reliability::retry_transient(
            || arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(text.clone())),
            |error| matches!(error, arboard::Error::ClipboardOccupied), thread::sleep,
        ).map_err(|error| error.to_string())?;
        *remote = Some(text);
        Ok(())
    }).await;
    match result {
        Ok(Ok(())) => {
            serde_json::json!({ "ok": true })
        }
        error => {
            write_log(&app.state::<AppState>().log_path, "clipboard-apply-error", &serde_json::json!({"error": format!("{error:?}")}));
            serde_json::json!({ "ok": false, "error": "클립보드를 사용 중입니다. 잠시 후 다시 복사하세요." })
        }
    }
}

#[tauri::command]
fn log_event(event: String, details: Value, state: State<'_, AppState>) -> Value {
    write_log(&state.log_path, &event, &details);
    serde_json::json!({ "ok": true })
}

#[tauri::command]
async fn open_auth_browser(app: AppHandle, url: String) -> Result<(), String> {
    const AUTH_ORIGIN: &str = "https://mlhnaizofrknrydaxpuo.supabase.co/auth/v1/authorize";
    if url != AUTH_ORIGIN && !url.starts_with(&format!("{AUTH_ORIGIN}?")) {
        return Err("허용되지 않은 로그인 주소입니다.".into());
    }

    {
        let state = app.state::<AppState>();
        let mut browser = state.auth_browser.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(previous) = browser.as_mut() {
            if previous.running() {
                previous.close();
                return Err("이전 로그인 창을 닫고 있습니다. 잠시 후 다시 시도하세요.".into());
            }
        }
        *browser = auth_browser::open(&url, &app.path().app_data_dir().map_err(|error| error.to_string())?)?;
        if browser.is_some() { return Ok(()); }
    }
    #[cfg(windows)]
    {
        if windows_support::open_https(&url).is_ok() { return Ok(()); }
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn close_auth_browser(app: AppHandle) {
    if let Some(browser) = app.state::<AppState>().auth_browser.lock()
        .unwrap_or_else(|error| error.into_inner()).as_mut() {
        browser.close();
    }
    show_main_window(&app);
}

async fn file_api(app: &AppHandle, client: &reqwest::Client, _token: &str, body: Value) -> Result<reqwest::Response, String> {
    let token = app.state::<AppState>().access_token.lock()
        .unwrap_or_else(|error| error.into_inner()).clone()
        .ok_or_else(|| "로그인이 만료됐습니다. 다시 로그인하세요.".to_string())?;
    let response = client
        .post(FILE_API)
        .bearer_auth(&token)
        .json(&body)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| format!("파일 서버에 연결하지 못했습니다: {error}"))?;
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status();
    let error = response.json::<Value>().await.ok()
        .and_then(|value| value.get("error").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| "unknown_error".into());
    Err(match error.as_str() {
        "pro_required" => "Clipbridge Pro 계정에서 사용할 수 있습니다.".into(),
        "invalid_file_size" => "파일은 2GB 이하여야 합니다.".into(),
        "storage_not_configured" => "파일 저장소 설정이 아직 완료되지 않았습니다.".into(),
        _ => format!("파일 서버 오류 ({status}): {error}"),
    })
}

#[tauri::command]
async fn choose_and_upload_file(
    app: AppHandle,
    access_token: String,
    sender_device_id: String,
    target_device_id: Option<String>,
) -> Result<Option<FileTransferResult>, String> {
    if app.state::<AppState>().upload_phase.compare_exchange(upload::IDLE,upload::UPLOADING,Ordering::SeqCst,Ordering::SeqCst).is_err(){return Err("기존 파일 전송을 먼저 완료하거나 취소해 주세요.".into());}
    let _guard=UploadGuard(app.clone());
    app.state::<AppState>().upload_cancel.send_replace(false);
    let mut cancel=app.state::<AppState>().upload_cancel.subscribe();
    let parent = app.get_webview_window("main");
    let path = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(parent) = parent.as_ref() { dialog = dialog.set_parent(parent); }
        dialog.pick_file()
    })
        .await
        .map_err(|error| error.to_string())?;
    let Some(path) = path else { return Ok(None) };
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    let size = metadata.len();
    if size == 0 || size > 2 * 1024 * 1024 * 1024 {
        return Err("파일은 비어 있지 않은 2GB 이하 파일이어야 합니다.".into());
    }
    let file_name = path.file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "파일 이름을 읽을 수 없습니다.".to_string())?
        .to_string();
    let mime_type = mime_guess::from_path(&path).first_or_octet_stream().to_string();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(20 * 60))
        .build()
        .map_err(|error| error.to_string())?;
    let initiate = file_api(&app, &client, &access_token, serde_json::json!({
        "action": "initiate",
        "fileName": file_name,
        "mimeType": mime_type,
        "sizeBytes": size,
        "senderDeviceId": sender_device_id, "targetDeviceId": target_device_id,
    })).await?;
    let upload: InitiateResponse = initiate.json().await.map_err(|error| error.to_string())?;
    if upload.part_size != 64 * 1024 * 1024
        || upload.upload_parts.len() != size.div_ceil(upload.part_size as u64) as usize
        || upload.upload_parts.iter().enumerate().any(|(index, target)| {
            let valid_url = reqwest::Url::parse(&target.url).ok().is_some_and(|url| {
                url.scheme() == "https" && url.host_str().unwrap_or_default().ends_with(".r2.cloudflarestorage.com")
            });
            target.part_number != index as u32 + 1 || !valid_url
        })
    {
        return Err("파일 서버가 잘못된 업로드 정보를 반환했습니다.".into());
    }
    let chunks=upload::cancellable(async {
    let mut file = fs::File::open(&path).map_err(|error| error.to_string())?;
    let mut completed = Vec::with_capacity(upload.upload_parts.len());
    let mut uploaded_bytes = 0_u64;

    for target in &upload.upload_parts {
        if app.state::<AppState>().access_token.lock().unwrap_or_else(|error| error.into_inner()).is_none() {
            return Err("로그아웃하여 파일 전송을 중단했습니다.".into());
        }
        let remaining = size.saturating_sub(uploaded_bytes);
        let chunk_size = remaining.min(upload.part_size as u64) as usize;
        let mut chunk = vec![0_u8; chunk_size];
        file.read_exact(&mut chunk).map_err(|error| error.to_string())?;
        let mut last_error = String::new();
        let mut etag = None;
        for _ in 0..3 {
            match client.put(&target.url).timeout(Duration::from_secs(20 * 60)).body(chunk.clone()).send().await {
                Ok(response) if response.status().is_success() => {
                    etag = response.headers().get("etag")
                        .and_then(|value| value.to_str().ok())
                        .map(str::to_owned);
                    if etag.is_some() { break; }
                    last_error = "R2가 조각 식별자를 반환하지 않았습니다.".into();
                }
                Ok(response) => last_error = format!("R2 업로드 오류: {}", response.status()),
                Err(error) => last_error = error.to_string(),
            }
        }
        let Some(etag) = etag else {
            return Err(format!("파일 조각 {} 업로드 실패: {last_error}", target.part_number));
        };
        uploaded_bytes += chunk_size as u64;
        completed.push(CompletedPart { part_number: target.part_number, etag });
        let _ = app.emit("file-upload-progress", serde_json::json!({
            "transferId": upload.transfer.id,
            "fileName": upload.transfer.file_name,
            "uploadedBytes": uploaded_bytes,
            "totalBytes": size,
        }));
    }

        Ok(completed)
    },&mut cancel).await;
    let completed=match chunks {Ok(parts)=>parts,Err(error)=>{abort_upload(&app,&client,&access_token,&upload).await;return Err(error);}};
    if !upload::finalize(&app.state::<AppState>().upload_phase) {abort_upload(&app,&client,&access_token,&upload).await;return Err("파일 전송을 취소했어요.".into());}
    let _=app.emit("file-upload-progress",serde_json::json!({"uploadedBytes":size,"totalBytes":size,"stage":"finalizing"}));
    let mut completion_error = None;
    for _ in 0..3 {
        match file_api(&app, &client, &access_token, serde_json::json!({
            "action": "complete",
            "transferId": upload.transfer.id,
            "uploadId": upload.upload_id,
            "parts": completed,
        })).await {
            Ok(_) => { completion_error = None; break; }
            Err(error) => completion_error = Some(error),
        }
    }
    if let Some(error) = completion_error { abort_upload(&app,&client,&access_token,&upload).await; return Err(error); }
    Ok(Some(FileTransferResult {
        id: upload.transfer.id,
        file_name: upload.transfer.file_name,
        mime_type: upload.transfer.mime_type,
        size_bytes: upload.transfer.size_bytes,
        expires_at: upload.transfer.expires_at,
        status: "ready".into(),
    }))
}

#[tauri::command]
async fn download_transfer(
    app: AppHandle,
    access_token: String,
    transfer_id: String,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?;
    let response = file_api(&app, &client, &access_token, serde_json::json!({
        "action": "download", "transferId": transfer_id,
    })).await?;
    let download: DownloadResponse = response.json().await.map_err(|error| error.to_string())?;
    let url = reqwest::Url::parse(&download.url).map_err(|_| "잘못된 다운로드 주소입니다.".to_string())?;
    let host = url.host_str().unwrap_or_default();
    if url.scheme() != "https" || !host.ends_with(".r2.cloudflarestorage.com") {
        return Err("허용되지 않은 다운로드 주소입니다.".into());
    }
    #[cfg(windows)]
    {
        if windows_support::open_https(&download.url).is_ok() { return Ok(()); }
    }
    app.opener().open_url(download.url, None::<&str>).map_err(|error| error.to_string())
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
        #[cfg(windows)]
        let mut last_sequence = windows_support::clipboard_sequence();
        loop {
            thread::sleep(Duration::from_millis(350));
            let Ok(text) = clipboard.get_text() else {
                continue;
            };
            #[cfg(windows)]
            let sequence_changed = {
                let sequence = windows_support::clipboard_sequence();
                let changed = sequence != last_sequence;
                last_sequence = sequence;
                changed
            };
            #[cfg(not(windows))]
            let sequence_changed = false;
            if !enabled.load(Ordering::Relaxed) {
                last_text = text;
                *remote_text.lock().unwrap_or_else(|error| error.into_inner()) = None;
                continue;
            }
            if text.is_empty() || (text == last_text && !sequence_changed) {
                continue;
            }
            last_text = text.clone();
            let mut remote = remote_text.lock().unwrap_or_else(|error| error.into_inner());
            if remote.as_ref() == Some(&text) {
                *remote = None;
                continue;
            }
            drop(remote);
            if text.len() > 1_000_000 { continue; }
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
            show_main_window(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            #[cfg(windows)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(error) = app.deep_link().register_all() {
                    write_log(&data_dir.join("clipbridge.log"), "deep-link-register-error", &serde_json::json!({"error":error.to_string()}));
                }
            }
            app.manage(AppState {
                upload_phase: AtomicU8::new(upload::IDLE),
                upload_cancel: tokio::sync::watch::channel(false).0,
                auth_browser: Mutex::new(None),
                sync_enabled: enabled_for_setup.clone(),
                remote_text: remote_for_setup.clone(),
                log_path: data_dir.join("clipbridge.log"),
                access_token: Mutex::new(None),
                tray_available: AtomicBool::new(false),
            });
            #[cfg(windows)]
            fit_windows_work_area(app.handle());
            #[cfg(windows)]
            match setup_windows_tray(app) {
                Ok(()) => app.state::<AppState>().tray_available.store(true, Ordering::Relaxed),
                Err(error) => write_log(&data_dir.join("clipbridge.log"), "tray-error", &serde_json::json!({"error":error.to_string()})),
            }
            start_clipboard_monitor(
                app.handle().clone(),
                enabled_for_setup.clone(),
                remote_for_setup.clone(),
            );
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(true)) {
                let _ = window.emit("app-resumed", ());
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if cfg!(target_os = "macos") || window.state::<AppState>().tray_available.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_device_info,
            set_access_token,
            set_sync,
            apply_remote_text,
            log_event,
            open_auth_browser,
            close_auth_browser,
            choose_and_upload_file,
            cancel_file_upload,
            download_transfer
        ])
        .build(tauri::generate_context!())
        .expect("failed to run Clipbridge")
        .run(|app, event| {
            if matches!(&event, tauri::RunEvent::Exit) {
                if let Some(browser) = app.state::<AppState>().auth_browser.lock()
                    .unwrap_or_else(|error| error.into_inner()).as_mut() {
                    browser.close();
                }
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

mod file_service;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use file_service::{
    atomic_save_pdf_in_place, read_pdf_file, read_raw_bytes, stat_pdf_file, OpenedPdfFileData,
    PdfFileStat,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, Window, WindowEvent};
use tauri_plugin_dialog::DialogExt;

struct AppState {
    initial_pdf_path: Mutex<Option<PathBuf>>,
    is_dirty: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PdfFileMetaPayload {
    file_path: String,
    file_name: String,
    mtime_ms: f64,
    size: u64,
}

impl From<PdfFileStat> for PdfFileMetaPayload {
    fn from(stat: PdfFileStat) -> Self {
        Self {
            file_path: stat.file_path,
            file_name: stat.file_name,
            mtime_ms: stat.mtime_ms,
            size: stat.size,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedPdfPayload {
    file_path: String,
    file_name: String,
    bytes_base64: String,
    mtime_ms: f64,
    size: u64,
}

impl From<OpenedPdfFileData> for OpenedPdfPayload {
    fn from(data: OpenedPdfFileData) -> Self {
        Self {
            file_path: data.file_path,
            file_name: data.file_name,
            bytes_base64: BASE64_STANDARD.encode(&data.bytes),
            mtime_ms: data.mtime_ms,
            size: data.size,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveInPlacePayload {
    file_path: String,
    bytes_base64: String,
    expected_mtime_ms: Option<f64>,
    force: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSaveMetaHeader {
    file_path: String,
    expected_mtime_ms: Option<f64>,
    force: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSaveAsMetaHeader {
    default_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveResultPayload {
    file_path: String,
    saved_at: u64,
    mtime_ms: f64,
    size: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveAsPayload {
    default_path: Option<String>,
    bytes_base64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveAsResultPayload {
    file_path: String,
    file_name: String,
    saved_at: u64,
    mtime_ms: f64,
    size: u64,
}

fn percent_decode_utf8(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|e| e.to_string())?;
            let val = u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?;
            out.push(val);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

fn extract_raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(val) => {
            if let Some(arr) = val.as_array() {
                let mut out = Vec::with_capacity(arr.len());
                for v in arr {
                    let b = v
                        .as_u64()
                        .ok_or_else(|| "Expected byte array in InvokeBody::Json".to_string())?;
                    out.push(b as u8);
                }
                Ok(out)
            } else {
                Err("Expected raw binary ArrayBuffer/Uint8Array IPC body".to_string())
            }
        }
    }
}

fn decode_meta_header<T: serde::de::DeserializeOwned>(request: &Request<'_>) -> Result<T, String> {
    let raw_val = request
        .headers()
        .get("x-ef-meta")
        .ok_or_else(|| "Missing x-ef-meta IPC header".to_string())?
        .to_str()
        .map_err(|e| e.to_string())?;
    let json_str = percent_decode_utf8(raw_val)?;
    serde_json::from_str(&json_str).map_err(|e| format!("Invalid x-ef-meta header JSON: {}", e))
}

fn resolve_cli_pdf_arg() -> Option<PathBuf> {
    for arg in std::env::args().skip(1) {
        if arg.is_empty() || arg.starts_with('-') {
            continue;
        }
        let path = PathBuf::from(&arg);
        let is_pdf = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false);
        if is_pdf && path.exists() {
            return path.canonicalize().ok().or(Some(path));
        }
    }
    None
}

fn resolve_sample_path(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("samples").join("welcome.pdf"));
        candidates.push(res_dir.join("welcome.pdf"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("samples").join("welcome.pdf"));
        candidates.push(cwd.join("..").join("samples").join("welcome.pdf"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("samples").join("welcome.pdf"));
        }
    }
    candidates.into_iter().find(|p| p.exists())
}

// Fast zero-base64 commands (run all filesystem I/O off the GTK main thread)

#[tauri::command]
async fn pick_pdf_dialog(app: AppHandle) -> Result<Option<PdfFileMetaPayload>, String> {
    let (tx, rx) = mpsc::channel();
    app.dialog()
        .file()
        .set_title("Open PDF")
        .add_filter("PDF Documents", &["pdf"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path.into_path().map_err(|e| e.to_string())?;
    let stat = tauri::async_runtime::spawn_blocking(move || stat_pdf_file(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(PdfFileMetaPayload::from(stat)))
}

#[tauri::command]
async fn stat_pdf_path(file_path: String) -> Result<PdfFileMetaPayload, String> {
    let stat = tauri::async_runtime::spawn_blocking(move || stat_pdf_file(Path::new(&file_path)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(PdfFileMetaPayload::from(stat))
}

#[tauri::command]
async fn stat_sample_pdf(app: AppHandle) -> Result<PdfFileMetaPayload, String> {
    let sample_path = resolve_sample_path(&app).ok_or_else(|| {
        "Sample PDF (samples/welcome.pdf) was not found. Run \"npm run gen-sample\".".to_string()
    })?;
    let stat = tauri::async_runtime::spawn_blocking(move || stat_pdf_file(&sample_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(PdfFileMetaPayload::from(stat))
}

#[tauri::command]
async fn take_initial_pdf_stat(
    state: State<'_, AppState>,
) -> Result<Option<PdfFileMetaPayload>, String> {
    let maybe_path = state
        .initial_pdf_path
        .lock()
        .map_err(|e| e.to_string())?
        .take();
    let Some(path) = maybe_path else {
        return Ok(None);
    };
    let stat = tauri::async_runtime::spawn_blocking(move || stat_pdf_file(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(PdfFileMetaPayload::from(stat)))
}

#[tauri::command]
async fn read_binary_file(file_path: String) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || read_raw_bytes(Path::new(&file_path)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
fn save_pdf_in_place_raw(request: Request<'_>) -> Result<SaveResultPayload, String> {
    let meta: RawSaveMetaHeader = decode_meta_header(&request)?;
    let bytes = extract_raw_body(&request)?;
    let res = atomic_save_pdf_in_place(
        Path::new(&meta.file_path),
        &bytes,
        meta.expected_mtime_ms,
        meta.force.unwrap_or(false),
    )
    .map_err(|e| e.to_string())?;

    Ok(SaveResultPayload {
        file_path: res.file_path,
        saved_at: res.saved_at,
        mtime_ms: res.mtime_ms,
        size: res.size,
    })
}

#[tauri::command(async)]
fn save_pdf_as_raw(app: AppHandle, request: Request<'_>) -> Result<Option<SaveAsResultPayload>, String> {
    let meta: RawSaveAsMetaHeader = decode_meta_header(&request)?;
    let bytes = extract_raw_body(&request)?;

    let mut builder = app
        .dialog()
        .file()
        .set_title("Save PDF As")
        .add_filter("PDF Documents", &["pdf"]);

    if let Some(ref default_path) = meta.default_path {
        let p = Path::new(default_path);
        if let Some(parent) = p.parent().filter(|d| !d.as_os_str().is_empty() && d.exists()) {
            builder = builder.set_directory(parent);
        }
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            builder = builder.set_file_name(name);
        }
    }

    let (tx, rx) = mpsc::channel();
    builder.save_file(move |picked| {
        let _ = tx.send(picked);
    });

    let picked = rx.recv().ok().flatten();
    let Some(target) = picked else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| e.to_string())?;
    let res = atomic_save_pdf_in_place(&path, &bytes, None, true).map_err(|e| e.to_string())?;

    let file_name = Path::new(&res.file_path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.pdf".to_string());

    Ok(Some(SaveAsResultPayload {
        file_path: res.file_path,
        file_name,
        saved_at: res.saved_at,
        mtime_ms: res.mtime_ms,
        size: res.size,
    }))
}

// Legacy base64 commands preserved for compatibility

#[tauri::command]
async fn open_pdf_dialog(app: AppHandle) -> Result<Option<OpenedPdfPayload>, String> {
    let (tx, rx) = mpsc::channel();
    app.dialog()
        .file()
        .set_title("Open PDF")
        .add_filter("PDF Documents", &["pdf"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path.into_path().map_err(|e| e.to_string())?;
    let opened = tauri::async_runtime::spawn_blocking(move || read_pdf_file(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(OpenedPdfPayload::from(opened)))
}

#[tauri::command]
async fn read_pdf_path(file_path: String) -> Result<OpenedPdfPayload, String> {
    let opened = tauri::async_runtime::spawn_blocking(move || read_pdf_file(Path::new(&file_path)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(OpenedPdfPayload::from(opened))
}

#[tauri::command]
async fn read_sample_pdf(app: AppHandle) -> Result<OpenedPdfPayload, String> {
    let sample_path = resolve_sample_path(&app).ok_or_else(|| {
        "Sample PDF (samples/welcome.pdf) was not found. Run \"npm run gen-sample\".".to_string()
    })?;
    let opened = tauri::async_runtime::spawn_blocking(move || read_pdf_file(&sample_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(OpenedPdfPayload::from(opened))
}

#[tauri::command]
async fn save_pdf_in_place(req: SaveInPlacePayload) -> Result<SaveResultPayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = BASE64_STANDARD
            .decode(&req.bytes_base64)
            .map_err(|e| format!("Invalid base64 payload: {}", e))?;
        let res = atomic_save_pdf_in_place(
            Path::new(&req.file_path),
            &bytes,
            req.expected_mtime_ms,
            req.force.unwrap_or(false),
        )
        .map_err(|e| e.to_string())?;

        Ok(SaveResultPayload {
            file_path: res.file_path,
            saved_at: res.saved_at,
            mtime_ms: res.mtime_ms,
            size: res.size,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_pdf_as_dialog(
    app: AppHandle,
    req: SaveAsPayload,
) -> Result<Option<SaveAsResultPayload>, String> {
    let bytes = BASE64_STANDARD
        .decode(&req.bytes_base64)
        .map_err(|e| format!("Invalid base64 payload: {}", e))?;

    let mut builder = app
        .dialog()
        .file()
        .set_title("Save PDF As")
        .add_filter("PDF Documents", &["pdf"]);

    if let Some(ref default_path) = req.default_path {
        let p = Path::new(default_path);
        if let Some(parent) = p.parent().filter(|d| !d.as_os_str().is_empty() && d.exists()) {
            builder = builder.set_directory(parent);
        }
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            builder = builder.set_file_name(name);
        }
    }

    let (tx, rx) = mpsc::channel();
    builder.save_file(move |picked| {
        let _ = tx.send(picked);
    });

    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;

    let Some(target) = picked else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| e.to_string())?;
    let res = tauri::async_runtime::spawn_blocking(move || {
        atomic_save_pdf_in_place(&path, &bytes, None, true)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    let file_name = Path::new(&res.file_path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.pdf".to_string());

    Ok(Some(SaveAsResultPayload {
        file_path: res.file_path,
        file_name,
        saved_at: res.saved_at,
        mtime_ms: res.mtime_ms,
        size: res.size,
    }))
}

#[tauri::command]
async fn get_initial_file(state: State<'_, AppState>) -> Result<Option<OpenedPdfPayload>, String> {
    let maybe_path = state
        .initial_pdf_path
        .lock()
        .map_err(|e| e.to_string())?
        .take();
    let Some(path) = maybe_path else {
        return Ok(None);
    };
    let opened = tauri::async_runtime::spawn_blocking(move || read_pdf_file(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(OpenedPdfPayload::from(opened)))
}

#[tauri::command]
fn set_dirty(state: State<'_, AppState>, dirty: bool) {
    state.is_dirty.store(dirty, Ordering::SeqCst);
}

#[tauri::command]
fn confirm_flush_complete(window: Window, state: State<'_, AppState>) {
    state.is_dirty.store(false, Ordering::SeqCst);
    let _ = window.destroy();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_path = resolve_cli_pdf_arg();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            initial_pdf_path: Mutex::new(initial_path),
            is_dirty: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![
            pick_pdf_dialog,
            stat_pdf_path,
            stat_sample_pdf,
            take_initial_pdf_stat,
            read_binary_file,
            save_pdf_in_place_raw,
            save_pdf_as_raw,
            open_pdf_dialog,
            read_pdf_path,
            read_sample_pdf,
            save_pdf_in_place,
            save_pdf_as_dialog,
            get_initial_file,
            set_dirty,
            confirm_flush_complete,
        ])
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let state = window.state::<AppState>();
                if !state.is_dirty.load(Ordering::SeqCst) {
                    return;
                }
                api.prevent_close();
                let _ = window.app_handle().emit("pdf:request-flush-save", ());
            }
            WindowEvent::DragDrop(drag_event) => match drag_event {
                DragDropEvent::Enter { .. } => {
                    let _ = window.app_handle().emit("pdf:drag-hover", true);
                }
                DragDropEvent::Leave => {
                    let _ = window.app_handle().emit("pdf:drag-hover", false);
                }
                DragDropEvent::Drop { paths, .. } => {
                    let _ = window.app_handle().emit("pdf:drag-hover", false);
                    let all_paths: Vec<String> = paths
                        .iter()
                        .map(|p| p.to_string_lossy().into_owned())
                        .collect();
                    if !all_paths.is_empty() {
                        let _ = window.app_handle().emit("pdf:files-dropped", all_paths);
                    }
                }
                _ => {}
            },
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running Folio PDF");
}

#[cfg(test)]
mod tests {
    use super::percent_decode_utf8;

    #[test]
    fn decodes_percent_encoded_unicode_json_headers() {
        let encoded = "%7B%22filePath%22%3A%22%2Fhome%2Flinus%2FNotes%20%E2%80%94%20Ch1.pdf%22%7D";
        let decoded = percent_decode_utf8(encoded).expect("decode utf8");
        assert_eq!(decoded, "{\"filePath\":\"/home/linus/Notes — Ch1.pdf\"}");
    }
}

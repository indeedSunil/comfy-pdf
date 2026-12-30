mod file_service;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use file_service::{
    atomic_save_pdf_in_place, read_pdf_file, read_raw_bytes, stat_pdf_file, OpenedPdfFileData,
    PdfFileStat,
};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, Window, WindowEvent};
use tauri_plugin_dialog::DialogExt;

struct AppState {
    initial_pdf_path: Mutex<Option<PathBuf>>,
    is_dirty: AtomicBool,
    files: FileAccess,
}

#[derive(Default)]
struct FileAccess(Mutex<HashMap<PathBuf, (PathBuf, bool)>>);

fn is_pdf(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
}

fn validate_output(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if !is_pdf(path) || !bytes.starts_with(b"%PDF-") {
        return Err("Expected PDF output and a .pdf filename.".into());
    }
    Ok(())
}

impl FileAccess {
    // Grants originate only from a native dialog, CLI argument, native drop or sample.
    fn grant(&self, path: &Path, writable: bool) -> Result<(), String> {
        let real = path.canonicalize().map_err(|e| e.to_string())?;
        if !real.is_file() {
            return Err("Expected a regular file.".into());
        }
        let can_write = writable && is_pdf(path) && is_pdf(&real);
        let mut files = self.0.lock().map_err(|e| e.to_string())?;
        files.insert(path.into(), (real.clone(), can_write));
        files.insert(real.clone(), (real, can_write));
        Ok(())
    }

    fn check(&self, path: &Path, write: bool) -> Result<PathBuf, String> {
        let (real, writable) = self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .get(path)
            .cloned()
            .ok_or("Select this file in the editor first.")?;
        if (write && !writable) || path.canonicalize().map_err(|e| e.to_string())? != real {
            return Err("File access denied or target changed.".into());
        }
        Ok(real)
    }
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

fn extract_raw_body<'a>(request: &'a Request<'_>) -> Result<Cow<'a, [u8]>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(Cow::Borrowed(bytes)),
        InvokeBody::Json(val) => {
            if let Some(arr) = val.as_array() {
                let mut out = Vec::with_capacity(arr.len());
                for v in arr {
                    let b = v
                        .as_u64()
                        .ok_or_else(|| "Expected byte array in InvokeBody::Json".to_string())?;
                    out.push(u8::try_from(b).map_err(|_| "Invalid byte value")?);
                }
                Ok(Cow::Owned(out))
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
async fn pick_pdf_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<PdfFileMetaPayload>, String> {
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
    state.files.grant(Path::new(&stat.file_path), true)?;
    Ok(Some(PdfFileMetaPayload::from(stat)))
}

#[tauri::command]
async fn stat_pdf_path(
    file_path: String,
    state: State<'_, AppState>,
) -> Result<PdfFileMetaPayload, String> {
    let path = state.files.check(Path::new(&file_path), false)?;
    let stat = tauri::async_runtime::spawn_blocking(move || stat_pdf_file(&path))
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
    app.state::<AppState>()
        .files
        .grant(Path::new(&stat.file_path), false)?;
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
    state.files.grant(Path::new(&stat.file_path), true)?;
    Ok(Some(PdfFileMetaPayload::from(stat)))
}

#[tauri::command]
async fn read_binary_file(
    file_path: String,
    state: State<'_, AppState>,
) -> Result<Response, String> {
    let path = state.files.check(Path::new(&file_path), false)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || read_raw_bytes(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
fn save_pdf_in_place_raw(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<SaveResultPayload, String> {
    let meta: RawSaveMetaHeader = decode_meta_header(&request)?;
    let bytes = extract_raw_body(&request)?;
    let path = state.files.check(Path::new(&meta.file_path), true)?;
    validate_output(&path, &bytes)?;
    let res = atomic_save_pdf_in_place(
        &path,
        &bytes,
        meta.expected_mtime_ms,
        meta.force.unwrap_or(false),
    )
    .map_err(|e| e.to_string())?;

    Ok(SaveResultPayload {
        file_path: meta.file_path,
        saved_at: res.saved_at,
        mtime_ms: res.mtime_ms,
        size: res.size,
    })
}

#[tauri::command(async)]
fn export_page_image(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let meta: RawSaveAsMetaHeader = decode_meta_header(&request)?;
    let bytes = extract_raw_body(&request)?;
    let ext = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpg"
    } else {
        return Err("Expected a PNG or JPEG image".into());
    };
    let suggested = meta
        .default_path
        .as_deref()
        .and_then(|p| Path::new(p).file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("page");
    let (tx, rx) = mpsc::channel();
    app.dialog()
        .file()
        .set_title("Export page image")
        .add_filter("Image", &[ext])
        .set_file_name(suggested)
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });
    let Some(target) = rx.recv().ok().flatten() else {
        return Ok(false);
    };
    let mut path = target.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension(ext);
    }
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(ext))
    {
        return Err(format!("Choose a .{ext} file"));
    }
    atomic_save_pdf_in_place(&path, &bytes, None, true).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command(async)]
fn save_pdf_as_raw(
    app: AppHandle,
    request: Request<'_>,
) -> Result<Option<SaveAsResultPayload>, String> {
    let meta: RawSaveAsMetaHeader = decode_meta_header(&request)?;
    let bytes = extract_raw_body(&request)?;

    let mut builder = app
        .dialog()
        .file()
        .set_title("Save PDF As")
        .add_filter("PDF Documents", &["pdf"]);

    if let Some(ref default_path) = meta.default_path {
        let p = Path::new(default_path);
        if let Some(parent) = p
            .parent()
            .filter(|d| !d.as_os_str().is_empty() && d.exists())
        {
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
    let mut path = target.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension("pdf");
    }
    validate_output(&path, &bytes)?;
    let res = atomic_save_pdf_in_place(&path, &bytes, None, true).map_err(|e| e.to_string())?;

    app.state::<AppState>()
        .files
        .grant(Path::new(&res.file_path), true)?;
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
async fn open_pdf_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<OpenedPdfPayload>, String> {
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
    state.files.grant(Path::new(&opened.file_path), true)?;
    Ok(Some(OpenedPdfPayload::from(opened)))
}

#[tauri::command]
async fn read_pdf_path(
    file_path: String,
    state: State<'_, AppState>,
) -> Result<OpenedPdfPayload, String> {
    let path = state.files.check(Path::new(&file_path), false)?;
    let opened = tauri::async_runtime::spawn_blocking(move || read_pdf_file(&path))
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
async fn save_pdf_in_place(
    state: State<'_, AppState>,
    req: SaveInPlacePayload,
) -> Result<SaveResultPayload, String> {
    let path = state.files.check(Path::new(&req.file_path), true)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = BASE64_STANDARD
            .decode(&req.bytes_base64)
            .map_err(|e| format!("Invalid base64 payload: {}", e))?;
        validate_output(&path, &bytes)?;
        let res = atomic_save_pdf_in_place(
            &path,
            &bytes,
            req.expected_mtime_ms,
            req.force.unwrap_or(false),
        )
        .map_err(|e| e.to_string())?;

        Ok(SaveResultPayload {
            file_path: req.file_path,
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
        if let Some(parent) = p
            .parent()
            .filter(|d| !d.as_os_str().is_empty() && d.exists())
        {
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
    let mut path = target.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension("pdf");
    }
    validate_output(&path, &bytes)?;
    let res = tauri::async_runtime::spawn_blocking(move || {
        atomic_save_pdf_in_place(&path, &bytes, None, true)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    app.state::<AppState>()
        .files
        .grant(Path::new(&res.file_path), true)?;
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
    state.files.grant(Path::new(&opened.file_path), true)?;
    Ok(Some(OpenedPdfPayload::from(opened)))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum ReportTarget {
    Releases,
    Email,
    Github,
    Project,
    Review,
}

#[derive(Deserialize)]
struct ReportLinks {
    email: String,
    github: String,
    project: String,
    review: String,
}

// Only open built-in destinations. Never accept URLs or document data over IPC.
fn report_link(target: ReportTarget) -> String {
    let links: ReportLinks = serde_json::from_str(include_str!("../../src/bug-report.json"))
        .expect("Invalid built-in report links");
    match target {
        ReportTarget::Releases => "https://github.com/indeedSunil/comfy-pdf/releases/latest".into(),
        ReportTarget::Email => links.email,
        ReportTarget::Github => links.github,
        ReportTarget::Project => links.project,
        ReportTarget::Review => links.review,
    }
}

#[tauri::command(async)]
fn open_bug_report(target: ReportTarget) -> Result<(), String> {
    let destination = report_link(target);
    #[cfg(target_os = "windows")]
    let result = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &destination])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .status()
    };
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("/usr/bin/open")
        .arg(destination)
        .status();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let result = std::process::Command::new("xdg-open")
        .arg(destination)
        .status();
    if result.is_ok_and(|status| status.success()) {
        Ok(())
    } else {
        Err("Could not open the selected link.".into())
    }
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
            files: FileAccess::default(),
        })
        .invoke_handler(tauri::generate_handler![
            pick_pdf_dialog,
            stat_pdf_path,
            stat_sample_pdf,
            take_initial_pdf_stat,
            read_binary_file,
            save_pdf_in_place_raw,
            save_pdf_as_raw,
            export_page_image,
            open_pdf_dialog,
            read_pdf_path,
            read_sample_pdf,
            save_pdf_in_place,
            save_pdf_as_dialog,
            get_initial_file,
            open_bug_report,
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
                    let state = window.state::<AppState>();
                    let all_paths: Vec<String> = paths
                        .iter()
                        .filter(|path| state.files.grant(path, true).is_ok())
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
        .expect("error while running ComfyPDF");
}

#[cfg(test)]
mod tests {
    use super::{percent_decode_utf8, validate_output, FileAccess};

    #[test]
    fn report_template_only_addresses_support_with_subject_and_body() {
        let url = tauri::Url::parse(&super::report_link(super::ReportTarget::Email)).unwrap();
        assert_eq!(url.scheme(), "mailto");
        assert_eq!(url.path(), "contact@indeedsunil.dev");
        let fields: Vec<_> = url.query_pairs().collect();
        assert_eq!(fields.len(), 2);
        assert_eq!(fields[0].0, "subject");
        assert_eq!(fields[0].1, "ComfyPDF bug report");
        assert_eq!(fields[1].0, "body");
        assert!(fields[1].1.contains("Steps to reproduce"));
    }

    #[test]
    fn github_report_opens_the_issue_editor_and_rejects_other_targets() {
        assert_eq!(
            super::report_link(super::ReportTarget::Github),
            "https://github.com/indeedSunil/comfy-pdf/issues/new"
        );
        assert_eq!(
            super::report_link(super::ReportTarget::Project),
            "https://github.com/indeedSunil/comfy-pdf"
        );
        assert_eq!(
            super::report_link(super::ReportTarget::Review),
            "mailto:contact@indeedsunil.dev?subject=ComfyPDF%20review"
        );
        assert!(serde_json::from_str::<super::ReportTarget>(r#""https://example.org""#).is_err());
    }

    #[test]
    fn restricts_file_access_to_selected_files_and_pdf_writes() {
        let access = FileAccess::default();
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/welcome.pdf");
        assert!(access.check(&path, false).is_err());
        access.grant(&path, false).unwrap();
        assert!(access.check(&path, false).is_ok());
        assert!(access.check(&path, true).is_err());
        access.grant(&path, true).unwrap();
        assert!(access.check(&path, true).is_ok());
        assert!(validate_output(&path, b"invalid").is_err());
        assert!(validate_output(&path, b"%PDF-1.7").is_ok());
        assert!(validate_output(&path.with_extension("txt"), b"%PDF-1.7").is_err());
    }

    #[test]
    fn decodes_percent_encoded_unicode_json_headers() {
        let encoded = "%7B%22filePath%22%3A%22%2Fhome%2Flinus%2FNotes%20%E2%80%94%20Ch1.pdf%22%7D";
        let decoded = percent_decode_utf8(encoded).expect("decode utf8");
        assert_eq!(decoded, "{\"filePath\":\"/home/linus/Notes — Ch1.pdf\"}");
    }
}

use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
pub enum FileServiceError {
    Conflict {
        file_path: String,
        expected_mtime_ms: f64,
        actual_mtime_ms: f64,
    },
    Io(String),
}

impl fmt::Display for FileServiceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FileServiceError::Conflict {
                file_path,
                expected_mtime_ms,
                actual_mtime_ms,
            } => write!(
                f,
                "File \"{}\" was modified on disk (ECONFLICT: expected mtime {}, found {}).",
                file_path, expected_mtime_ms, actual_mtime_ms
            ),
            FileServiceError::Io(msg) => write!(f, "{}", msg),
        }
    }
}

impl std::error::Error for FileServiceError {}

impl From<std::io::Error> for FileServiceError {
    fn from(err: std::io::Error) -> Self {
        FileServiceError::Io(err.to_string())
    }
}

#[derive(Debug, Clone)]
pub struct PdfFileStat {
    pub file_path: String,
    pub file_name: String,
    pub mtime_ms: f64,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct OpenedPdfFileData {
    pub file_path: String,
    pub file_name: String,
    pub bytes: Vec<u8>,
    pub mtime_ms: f64,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct SaveResult {
    pub file_path: String,
    pub saved_at: u64,
    pub mtime_ms: f64,
    pub size: u64,
}

fn system_time_to_ms(t: SystemTime) -> f64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn resolve_abs_path(file_path: &Path) -> Result<PathBuf, FileServiceError> {
    if file_path.is_absolute() {
        Ok(file_path.to_path_buf())
    } else {
        Ok(std::env::current_dir()?.join(file_path))
    }
}

pub fn stat_pdf_file(file_path: &Path) -> Result<PdfFileStat, FileServiceError> {
    let abs_path = resolve_abs_path(file_path)?;
    let meta = fs::metadata(&abs_path)?;
    let mtime_ms = system_time_to_ms(meta.modified()?);
    let file_name = abs_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.pdf".to_string());

    Ok(PdfFileStat {
        file_path: abs_path.to_string_lossy().into_owned(),
        file_name,
        mtime_ms,
        size: meta.len(),
    })
}

pub fn read_raw_bytes(file_path: &Path) -> Result<Vec<u8>, FileServiceError> {
    let abs_path = resolve_abs_path(file_path)?;
    Ok(fs::read(&abs_path)?)
}

pub fn read_pdf_file(file_path: &Path) -> Result<OpenedPdfFileData, FileServiceError> {
    let abs_path = resolve_abs_path(file_path)?;
    let meta = fs::metadata(&abs_path)?;
    let bytes = fs::read(&abs_path)?;
    let mtime_ms = system_time_to_ms(meta.modified()?);
    let file_name = abs_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.pdf".to_string());

    Ok(OpenedPdfFileData {
        file_path: abs_path.to_string_lossy().into_owned(),
        file_name,
        bytes,
        mtime_ms,
        size: meta.len(),
    })
}

/// Atomically overwrites `file_path` in place without creating duplicate "(1).pdf" files:
/// writes to a hidden sibling temp file in the same directory, fsyncs, preserves POSIX mode,
/// and atomically renames over the target path.
pub fn atomic_save_pdf_in_place(
    file_path: &Path,
    bytes: &[u8],
    expected_mtime_ms: Option<f64>,
    force: bool,
) -> Result<SaveResult, FileServiceError> {
    let abs_path = resolve_abs_path(file_path)?;
    let dir = abs_path
        .parent()
        .ok_or_else(|| FileServiceError::Io("Target file path has no parent directory".into()))?;
    let base = abs_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.pdf".to_string());

    #[cfg(unix)]
    let mut target_mode: u32 = 0o600;

    match fs::metadata(&abs_path) {
        Ok(existing_meta) => {
            #[cfg(unix)]
            {
                target_mode = existing_meta.permissions().mode() & 0o777;
            }
            if let Some(expected) = expected_mtime_ms {
                let actual_mtime_ms = system_time_to_ms(existing_meta.modified()?);
                if !force && (actual_mtime_ms - expected).abs() > 0.001 {
                    return Err(FileServiceError::Conflict {
                        file_path: abs_path.to_string_lossy().into_owned(),
                        expected_mtime_ms: expected,
                        actual_mtime_ms,
                    });
                }
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            if let Some(expected) = expected_mtime_ms.filter(|_| !force) {
                return Err(FileServiceError::Conflict {
                    file_path: abs_path.to_string_lossy().into_owned(),
                    expected_mtime_ms: expected,
                    actual_mtime_ms: 0.0,
                });
            }
        }
        Err(err) => return Err(FileServiceError::Io(err.to_string())),
    }

    fs::create_dir_all(dir)?;

    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(".{}.{}.{}-{}.tmp", base, pid, nanos, seq);
    let tmp_path = dir.join(tmp_name);

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp_path)?;
    let write_result: Result<(), FileServiceError> = (|| {
        file.write_all(bytes)?;
        #[cfg(unix)]
        file.set_permissions(fs::Permissions::from_mode(target_mode))?;
        file.sync_all()?;
        drop(file);
        if let Some(expected) = expected_mtime_ms.filter(|_| !force) {
            let actual = system_time_to_ms(fs::metadata(&abs_path)?.modified()?);
            if (actual - expected).abs() > 0.001 {
                return Err(FileServiceError::Conflict {
                    file_path: abs_path.to_string_lossy().into_owned(),
                    expected_mtime_ms: expected,
                    actual_mtime_ms: actual,
                });
            }
        }
        fs::rename(&tmp_path, &abs_path)?;
        Ok(())
    })();

    if let Err(err) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    let new_meta = fs::metadata(&abs_path)?;
    Ok(SaveResult {
        file_path: abs_path.to_string_lossy().into_owned(),
        saved_at: now_ms(),
        mtime_ms: system_time_to_ms(new_meta.modified()?),
        size: new_meta.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "edgeflow-rust-test-{}-{}-{}",
            label,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn overwrites_atomically_preserving_permissions_without_sidecar_tmp() {
        let dir = make_temp_dir("atomic");
        let file = dir.join("sample.pdf");
        fs::write(&file, b"%PDF-1.7\ninitial").expect("write initial");

        #[cfg(unix)]
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).expect("chmod 0640");

        let opened = read_pdf_file(&file).expect("read_pdf_file");
        assert_eq!(opened.file_name, "sample.pdf");
        assert_eq!(opened.bytes, b"%PDF-1.7\ninitial");

        let updated = b"%PDF-1.7\nupdated-atomically";
        let res = atomic_save_pdf_in_place(&file, updated, Some(opened.mtime_ms), false)
            .expect("atomic save");
        assert_eq!(res.size, updated.len() as u64);

        let disk_bytes = fs::read(&file).expect("read updated");
        assert_eq!(disk_bytes, updated);

        #[cfg(unix)]
        {
            let mode = fs::metadata(&file).expect("stat").permissions().mode() & 0o777;
            assert_eq!(mode, 0o640);
        }

        let entries: Vec<String> = fs::read_dir(&dir)
            .expect("readdir")
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["sample.pdf".to_string()]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_external_modification_and_allows_force_overwrite() {
        let dir = make_temp_dir("conflict");
        let file = dir.join("doc.pdf");
        fs::write(&file, b"v1").expect("write v1");

        let opened = read_pdf_file(&file).expect("read v1");

        let err = atomic_save_pdf_in_place(&file, b"v2", Some(opened.mtime_ms - 5000.0), false)
            .expect_err("should detect conflict");
        match err {
            FileServiceError::Conflict { .. } => {
                let msg = err.to_string();
                assert!(msg.contains("modified on disk"));
                assert!(msg.contains("ECONFLICT"));
            }
            other => panic!("Expected Conflict error, got {:?}", other),
        }

        assert_eq!(fs::read(&file).expect("disk intact"), b"v1");

        let forced = atomic_save_pdf_in_place(&file, b"v2", Some(opened.mtime_ms - 5000.0), true)
            .expect("force save succeeds");
        assert_eq!(forced.size, 2);
        assert_eq!(fs::read(&file).expect("disk updated"), b"v2");

        let _ = fs::remove_dir_all(&dir);
    }
}

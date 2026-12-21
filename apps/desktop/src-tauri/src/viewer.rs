// Visionneuse des fichiers qui ne sont pas du texte : images, PDF, audio, vidéo, autres binaires.
// Le fichier ouvert reçoit une clé ; le protocole `atlas-file` ne sert que les fichiers ainsi
// ouverts, avec leur type exact (jamais de HTML), et par morceaux (`Range`) pour la vidéo et les PDF.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::CmdResult;

/// Fichiers gardés ouverts au plus (les plus anciens sont oubliés).
const KEPT: usize = 64;
/// Taille servie d'un bloc sans `Range` (au-delà, le lecteur doit demander par morceaux).
const WHOLE_MAX: u64 = 256 * 1024 * 1024;
/// Plus gros morceau servi pour une requête `Range` ouverte (`bytes=N-`).
const CHUNK: u64 = 8 * 1024 * 1024;
/// Octets montrés en hexadécimal pour un binaire inconnu.
const HEAD: usize = 4096;

#[derive(Default)]
pub struct Viewers {
    files: Mutex<VecDeque<(String, PathBuf, &'static str)>>,
    next: AtomicU64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerInfo {
    key: String,
    /// image, pdf, audio, video ou binary
    kind: &'static str,
    mime: &'static str,
    size: u64,
    /// Premiers octets, pour un binaire inconnu (aperçu hexadécimal).
    head: Option<Vec<u8>>,
    /// L'application du système peut l'ouvrir sans risque (documents, médias, archives).
    system_open: bool,
}

/// Type d'un fichier d'après son extension : (genre, type MIME). `None` : à lire comme du texte.
pub fn media_kind(path: &Path) -> Option<(&'static str, &'static str)> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" | "apng" => ("image", "image/png"),
        "jpg" | "jpeg" | "jfif" | "pjpeg" | "pjp" => ("image", "image/jpeg"),
        "gif" => ("image", "image/gif"),
        "webp" => ("image", "image/webp"),
        "avif" => ("image", "image/avif"),
        "bmp" => ("image", "image/bmp"),
        "ico" | "cur" => ("image", "image/x-icon"),
        "svg" => ("image", "image/svg+xml"),
        "pdf" => ("pdf", "application/pdf"),
        "mp3" => ("audio", "audio/mpeg"),
        "wav" => ("audio", "audio/wav"),
        "ogg" | "oga" | "opus" => ("audio", "audio/ogg"),
        "flac" => ("audio", "audio/flac"),
        "m4a" => ("audio", "audio/mp4"),
        "aac" => ("audio", "audio/aac"),
        "mp4" | "m4v" => ("video", "video/mp4"),
        "webm" => ("video", "video/webm"),
        "ogv" => ("video", "video/ogg"),
        "mov" => ("video", "video/quicktime"),
        _ => return None,
    })
}

/// Extensions que l'application du système ouvre sans exécuter de code : documents, médias,
/// archives, polices. Jamais de programme ni de script (`.exe`, `.bat`, `.js`, `.ps1`…).
fn system_openable(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    media_kind(path).is_some()
        || matches!(
            ext.to_ascii_lowercase().as_str(),
            "doc"
                | "docx"
                | "xls"
                | "xlsx"
                | "ppt"
                | "pptx"
                | "odt"
                | "ods"
                | "odp"
                | "rtf"
                | "epub"
                | "tif"
                | "tiff"
                | "heic"
                | "psd"
                | "xcf"
                | "ai"
                | "eps"
                | "zip"
                | "7z"
                | "rar"
                | "tar"
                | "gz"
                | "tgz"
                | "bz2"
                | "xz"
                | "ttf"
                | "otf"
                | "woff"
                | "woff2"
                | "mkv"
                | "avi"
                | "wmv"
                | "wma"
                | "sqlite"
                | "sqlite3"
                | "db"
        )
}

impl Viewers {
    fn store(&self, path: PathBuf, mime: &'static str) -> String {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("fichier")
            .replace(
                |c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-',
                "_",
            );
        // Le nom en fin de clé : la visionneuse PDF l'affiche et l'utilise pour « Enregistrer ».
        let key = format!("{n}/{name}");
        let mut files = self.files.lock().unwrap();
        files.retain(|(_, p, _)| p != &path);
        files.push_back((key.clone(), path, mime));
        while files.len() > KEPT {
            files.pop_front();
        }
        key
    }

    fn get(&self, key: &str) -> Option<(PathBuf, &'static str)> {
        let files = self.files.lock().unwrap();
        files
            .iter()
            .find(|(k, _, _)| k == key)
            .map(|(_, p, m)| (p.clone(), *m))
    }
}

/// Prépare l'affichage de `path` dans la visionneuse.
#[tauri::command]
pub fn viewer_open(app: AppHandle, path: PathBuf) -> CmdResult<ViewerInfo> {
    let meta = std::fs::metadata(&path).map_err(|e| format!("{} : {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{} n'est pas un fichier", path.display()));
    }
    let system_open = system_openable(&path);
    let (kind, mime, head) = match media_kind(&path) {
        Some((kind, mime)) => (kind, mime, None),
        None => {
            let mut buf = vec![0; HEAD.min(meta.len() as usize)];
            File::open(&path)
                .and_then(|mut f| f.read_exact(&mut buf))
                .map_err(|e| format!("{} : {e}", path.display()))?;
            ("binary", "application/octet-stream", Some(buf))
        }
    };
    let key = app.state::<Viewers>().store(path, mime);
    Ok(ViewerInfo {
        key,
        kind,
        mime,
        size: meta.len(),
        head,
        system_open,
    })
}

/// Ouvre `path` avec l'application du système, seulement pour les types sans risque.
#[tauri::command]
pub fn viewer_system_open(path: PathBuf) -> CmdResult<()> {
    use std::process::Command;
    if !system_openable(&path) || !path.is_file() {
        return Err(format!(
            "{} : ce type de fichier ne s'ouvre pas depuis Atlas",
            path.display()
        ));
    }
    let child = if cfg!(windows) {
        Command::new("explorer").arg(&path).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(&path).spawn()
    } else {
        Command::new("xdg-open").arg(&path).spawn()
    };
    child.map(|_| ()).map_err(|e| e.to_string())
}

/// Plage demandée par l'en-tête `Range` (`bytes=a-b`, `bytes=a-`, `bytes=-n`), bornée à `len`.
fn parse_range(header: &str, len: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?;
    let spec = spec.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if len == 0 {
        return None;
    }
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() {
            (start + CHUNK - 1).min(len - 1)
        } else {
            b.parse::<u64>().ok()?.min(len - 1)
        };
        (start, end)
    };
    (start <= end && start < len).then_some((start, end))
}

/// Protocole `atlas-file` : contenu d'un fichier ouvert dans la visionneuse.
pub fn file_protocol(
    app: &AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let key = crate::ext_host::percent_decode(request.uri().path().trim_start_matches('/'));
    let empty = |status: u16| {
        tauri::http::Response::builder()
            .status(status)
            .body(Vec::new())
            .unwrap_or_default()
    };
    let Some((path, mime)) = app.state::<Viewers>().get(&key) else {
        return empty(404);
    };
    let Ok(mut file) = File::open(&path) else {
        return empty(404);
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut builder = tauri::http::Response::builder()
        .header("Content-Type", mime)
        .header("Accept-Ranges", "bytes")
        .header("X-Content-Type-Options", "nosniff");
    // Un SVG ouvert seul ne doit ni lancer de script ni charger de ressource. (Pas pour le PDF :
    // la visionneuse intégrée du moteur web a ses propres scripts.)
    if mime != "application/pdf" {
        builder = builder.header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        );
    }
    let range = request
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .map(|h| parse_range(h, len));
    match range {
        Some(None) => tauri::http::Response::builder()
            .status(416)
            .header("Content-Range", format!("bytes */{len}"))
            .body(Vec::new())
            .unwrap_or_default(),
        Some(Some((start, end))) => {
            let mut buf = vec![0; (end - start + 1) as usize];
            if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
                return empty(500);
            }
            builder
                .status(206)
                .header("Content-Range", format!("bytes {start}-{end}/{len}"))
                .body(buf)
                .unwrap_or_default()
        }
        None => {
            if len > WHOLE_MAX {
                return empty(413);
            }
            let mut buf = Vec::with_capacity(len as usize);
            if file.read_to_end(&mut buf).is_err() {
                return empty(500);
            }
            builder.body(buf).unwrap_or_default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plages_demandees() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=0-5000", 1000), Some((0, 999)));
        assert_eq!(
            parse_range("bytes=0-", 100 * 1024 * 1024),
            Some((0, CHUNK - 1))
        );
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=5-2", 1000), None);
        assert_eq!(parse_range("octets=0-1", 1000), None);
        assert_eq!(parse_range("bytes=0-1", 0), None);
    }

    #[test]
    fn genres_et_ouverture_systeme() {
        assert_eq!(
            media_kind(Path::new("a/Photo.JPG")),
            Some(("image", "image/jpeg"))
        );
        assert_eq!(
            media_kind(Path::new("rapport.pdf")),
            Some(("pdf", "application/pdf"))
        );
        assert_eq!(media_kind(Path::new("x.mp4")).map(|k| k.0), Some("video"));
        assert_eq!(media_kind(Path::new("main.rs")), None);
        assert_eq!(media_kind(Path::new("Makefile")), None);
        assert!(system_openable(Path::new("cours.docx")));
        assert!(system_openable(Path::new("rapport.pdf")));
        for p in [
            "setup.exe",
            "a.bat",
            "a.cmd",
            "a.ps1",
            "a.js",
            "a.vbs",
            "a.lnk",
            "a.msi",
            "a.sh",
            "a.html",
            "sans-extension",
        ] {
            assert!(!system_openable(Path::new(p)), "{p}");
        }
    }
}

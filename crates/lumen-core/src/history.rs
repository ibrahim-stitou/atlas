//! Historique local des fichiers : une copie à chaque enregistrement, indépendante de Git.
//!
//! Chaque fichier a son dossier (empreinte du chemin) contenant `path.txt` (chemin d'origine)
//! et une copie par version, nommée d'après l'instant de l'enregistrement en millisecondes.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

/// Au-delà, le fichier n'est pas copié (journaux, données générées…).
pub const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    /// Identifiant de la version (millisecondes depuis l'époque Unix).
    pub id: String,
    pub time: u64,
    pub size: u64,
}

/// Empreinte FNV-1a 64 bits du chemin normalisé (barres obliques, casse ignorée sous Windows).
fn key(path: &Path) -> String {
    let mut text = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        text = text.to_lowercase();
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn dir_of(base: &Path, path: &Path) -> PathBuf {
    base.join(key(path))
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or_default()
}

/// Versions du fichier, la plus récente d'abord.
pub fn list(base: &Path, path: &Path) -> io::Result<Vec<HistoryEntry>> {
    let dir = dir_of(base, path);
    let Ok(read) = fs::read_dir(&dir) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(stem) = name.strip_suffix(".txt") else {
            continue;
        };
        let Ok(time) = stem.parse::<u64>() else {
            continue;
        };
        let size = entry.metadata().map(|m| m.len()).unwrap_or_default();
        out.push(HistoryEntry {
            id: stem.to_owned(),
            time,
            size,
        });
    }
    out.sort_by_key(|e| std::cmp::Reverse(e.time));
    Ok(out)
}

fn version_path(base: &Path, path: &Path, id: &str) -> io::Result<PathBuf> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "version invalide",
        ));
    }
    Ok(dir_of(base, path).join(format!("{id}.txt")))
}

pub fn read(base: &Path, path: &Path, id: &str) -> io::Result<String> {
    fs::read_to_string(version_path(base, path, id)?)
}

/// Copie `text` comme nouvelle version, sauf s'il est identique à la dernière ou trop gros.
/// Ne garde que les `max` versions les plus récentes. Renvoie vrai si une version a été ajoutée.
pub fn save(base: &Path, path: &Path, text: &str, max: usize) -> io::Result<bool> {
    if text.len() > MAX_FILE_BYTES || max == 0 {
        return Ok(false);
    }
    let dir = dir_of(base, path);
    let versions = list(base, path)?;
    if let Some(last) = versions.first()
        && last.size == text.len() as u64
        && read(base, path, &last.id).ok().as_deref() == Some(text)
    {
        return Ok(false);
    }
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("path.txt"), path.to_string_lossy().as_bytes())?;
    // Deux enregistrements dans la même milliseconde : l'instant suivant libre.
    let mut time = now_millis().max(versions.first().map_or(0, |v| v.time + 1));
    while dir.join(format!("{time}.txt")).exists() {
        time += 1;
    }
    fs::write(dir.join(format!("{time}.txt")), text)?;
    for old in versions.iter().skip(max.saturating_sub(1)) {
        let _ = fs::remove_file(dir.join(format!("{}.txt", old.id)));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_lists_reads_and_prunes() {
        let base = tempfile::tempdir().unwrap();
        let file = Path::new("C:/projet/src/a.ts");
        assert!(list(base.path(), file).unwrap().is_empty());
        assert!(save(base.path(), file, "un", 3).unwrap());
        assert!(
            !save(base.path(), file, "un", 3).unwrap(),
            "identique : ignoré"
        );
        for text in ["deux", "trois", "quatre"] {
            assert!(save(base.path(), file, text, 3).unwrap());
        }
        let versions = list(base.path(), file).unwrap();
        assert_eq!(versions.len(), 3);
        assert_eq!(read(base.path(), file, &versions[0].id).unwrap(), "quatre");
        assert_eq!(read(base.path(), file, &versions[2].id).unwrap(), "deux");
        assert!(versions[0].time > versions[1].time);
        assert!(read(base.path(), file, "../x").is_err());
        // Autre fichier : historique séparé.
        assert!(
            list(base.path(), Path::new("C:/projet/src/b.ts"))
                .unwrap()
                .is_empty()
        );
        assert!(!save(base.path(), file, &"x".repeat(MAX_FILE_BYTES + 1), 3).unwrap());
    }

    #[test]
    fn key_ignores_separators() {
        assert_eq!(key(Path::new("C:\\p\\a.ts")), key(Path::new("C:/p/a.ts")));
    }
}

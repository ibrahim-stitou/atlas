//! Statistiques d'un projet : lignes par extension, plus gros fichiers.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use crate::search::{relative, walker};

/// Fichiers plus gros : comptés en octets, pas en lignes (journaux, données).
const MAX_COUNTED_BYTES: u64 = 4 * 1024 * 1024;
/// Au-delà, le parcours s'arrête (dossier racine du disque ouvert par erreur…).
const MAX_FILES: usize = 100_000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionStats {
    /// Extension en minuscules, vide pour les fichiers sans extension.
    pub extension: String,
    pub files: usize,
    pub lines: usize,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFile {
    pub rel: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStats {
    /// Par nombre de lignes décroissant.
    pub extensions: Vec<ExtensionStats>,
    /// Les plus gros fichiers, du plus gros au plus petit.
    pub largest: Vec<LargeFile>,
    pub files: usize,
    pub lines: usize,
    pub bytes: u64,
    /// Fichiers binaires (non comptés en lignes).
    pub binary: usize,
    /// Vrai si le parcours a été interrompu à `MAX_FILES`.
    pub truncated: bool,
}

/// Lignes d'un contenu texte ; `None` s'il est binaire (octet nul au début).
pub fn count_lines(bytes: &[u8]) -> Option<usize> {
    if bytes[..bytes.len().min(8192)].contains(&0) {
        return None;
    }
    if bytes.is_empty() {
        return Some(0);
    }
    let newlines = bytes.iter().filter(|&&b| b == b'\n').count();
    Some(newlines + usize::from(*bytes.last().unwrap() != b'\n'))
}

pub fn project_stats(root: &Path, largest: usize) -> ProjectStats {
    let mut by_ext: HashMap<String, ExtensionStats> = HashMap::new();
    let mut sizes: Vec<LargeFile> = Vec::new();
    let (mut files, mut lines, mut bytes, mut binary) = (0, 0, 0u64, 0);
    let mut truncated = false;
    for entry in walker(root).build().filter_map(Result::ok) {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        if files >= MAX_FILES {
            truncated = true;
            break;
        }
        let path = entry.path();
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let counted = if size <= MAX_COUNTED_BYTES {
            std::fs::read(path).ok().map(|b| count_lines(&b))
        } else {
            None
        };
        let file_lines = match counted {
            Some(Some(n)) => n,
            Some(None) => {
                binary += 1;
                0
            }
            None => 0,
        };
        let extension = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let stats = by_ext.entry(extension.clone()).or_insert(ExtensionStats {
            extension,
            files: 0,
            lines: 0,
            bytes: 0,
        });
        stats.files += 1;
        stats.lines += file_lines;
        stats.bytes += size;
        files += 1;
        lines += file_lines;
        bytes += size;
        sizes.push(LargeFile {
            rel: relative(root, path),
            bytes: size,
        });
    }
    let mut extensions: Vec<ExtensionStats> = by_ext.into_values().collect();
    extensions.sort_by(|a, b| b.lines.cmp(&a.lines).then(b.bytes.cmp(&a.bytes)));
    sizes.sort_by(|a, b| b.bytes.cmp(&a.bytes).then(a.rel.cmp(&b.rel)));
    sizes.truncate(largest);
    ProjectStats {
        extensions,
        largest: sizes,
        files,
        lines,
        bytes,
        binary,
        truncated,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_lines_with_or_without_final_newline() {
        assert_eq!(count_lines(b""), Some(0));
        assert_eq!(count_lines(b"a"), Some(1));
        assert_eq!(count_lines(b"a\nb\n"), Some(2));
        assert_eq!(count_lines(b"a\r\nb"), Some(2));
        assert_eq!(count_lines(b"PK\x03\x04\0\0"), None);
    }

    #[test]
    fn groups_by_extension_and_respects_gitignore() {
        let dir = std::env::temp_dir().join(format!("lumen-stats-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::create_dir_all(dir.join("target")).unwrap();
        std::fs::write(dir.join(".gitignore"), "target/\n").unwrap();
        std::fs::write(dir.join("src/a.rs"), "fn a() {}\nfn b() {}\n").unwrap();
        std::fs::write(dir.join("src/b.RS"), "x\n").unwrap();
        std::fs::write(dir.join("logo.png"), b"\x89PNG\0\0\0").unwrap();
        std::fs::write(dir.join("target/gros.rs"), "ignoré\n".repeat(100)).unwrap();

        let s = project_stats(&dir, 2);
        let rs = s.extensions.iter().find(|e| e.extension == "rs").unwrap();
        assert_eq!((rs.files, rs.lines), (2, 3));
        assert_eq!(s.binary, 1);
        assert_eq!(s.files, 4); // .gitignore, a.rs, b.RS, logo.png
        assert_eq!(s.largest.len(), 2);
        assert_eq!(s.largest[0].rel, "src/a.rs");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

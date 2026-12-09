use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use ignore::WalkBuilder;
use serde::Serialize;

/// Fichiers au-delà de cette taille : ouverture refusée (protection mémoire).
pub const MAX_OPEN_BYTES: u64 = 50 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum FsError {
    #[error("{path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("{0}: fichier trop volumineux (> 50 Mo)")]
    TooLarge(PathBuf),
    #[error("{0}: fichier binaire ou non UTF-8")]
    NotText(PathBuf),
}

impl FsError {
    fn io(path: &Path, source: std::io::Error) -> Self {
        Self::Io {
            path: path.to_path_buf(),
            source,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// Liste un seul niveau du dossier (l'explorateur charge à la demande),
/// en respectant `.gitignore`, `.ignore` et les fichiers cachés.
/// Dossiers d'abord, puis tri alphabétique insensible à la casse.
pub fn list_dir(dir: &Path) -> Result<Vec<Entry>, FsError> {
    if !dir.is_dir() {
        return Err(FsError::io(
            dir,
            std::io::Error::new(std::io::ErrorKind::NotFound, "dossier introuvable"),
        ));
    }
    let mut entries: Vec<Entry> = WalkBuilder::new(dir)
        .max_depth(Some(1))
        .hidden(false)
        .filter_entry(|e| e.file_name() != ".git")
        .require_git(false)
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.depth() == 1)
        .map(|e| Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            path: e.path().to_string_lossy().into_owned(),
            is_dir: e.file_type().is_some_and(|t| t.is_dir()),
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn read_text(path: &Path) -> Result<String, FsError> {
    let meta = fs::metadata(path).map_err(|e| FsError::io(path, e))?;
    if meta.len() > MAX_OPEN_BYTES {
        return Err(FsError::TooLarge(path.to_path_buf()));
    }
    let bytes = fs::read(path).map_err(|e| FsError::io(path, e))?;
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return Err(FsError::NotText(path.to_path_buf()));
    }
    String::from_utf8(bytes).map_err(|_| FsError::NotText(path.to_path_buf()))
}

/// Écriture atomique : fichier temporaire dans le même dossier, puis renommage.
/// Un crash pendant la sauvegarde ne laisse jamais un fichier à moitié écrit.
pub fn write_text(path: &Path, content: &str) -> Result<(), FsError> {
    let dir = path.parent().unwrap_or(Path::new("."));
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    let tmp = dir.join(format!(".{file_name}.lumen-tmp"));
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(FsError::io(path, e));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_dir_sorts_dirs_first_and_respects_gitignore() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        fs::create_dir(root.join("src")).unwrap();
        fs::create_dir(root.join("target")).unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join("b.txt"), "b").unwrap();
        fs::write(root.join("A.md"), "a").unwrap();
        fs::write(root.join(".gitignore"), "target/\n").unwrap();

        let names: Vec<_> = list_dir(root)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["src", ".gitignore", "A.md", "b.txt"]);
    }

    #[test]
    fn write_then_read_roundtrip() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("hello.rs");
        write_text(&p, "fn main() {}\n").unwrap();
        assert_eq!(read_text(&p).unwrap(), "fn main() {}\n");
        assert!(!t.path().join(".hello.rs.lumen-tmp").exists());
    }

    #[test]
    fn read_rejects_binary() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("bin");
        fs::write(&p, [0u8, 1, 2, 3]).unwrap();
        assert!(matches!(read_text(&p), Err(FsError::NotText(_))));
    }
}

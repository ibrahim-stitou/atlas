//! Opérations de l'explorateur : créer, renommer, supprimer (vers la corbeille).
//! Aucune n'écrase un fichier existant ; la suppression n'est jamais définitive.

use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum OpError {
    #[error("« {0} » existe déjà")]
    Exists(String),
    #[error("nom invalide : « {0} »")]
    InvalidName(String),
    #[error("{path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("corbeille : {0}")]
    Trash(String),
    #[error("impossible de déplacer « {0} » dans lui-même")]
    IntoItself(String),
}

fn io(path: &Path) -> impl FnOnce(std::io::Error) -> OpError + '_ {
    move |source| OpError::Io {
        path: path.to_path_buf(),
        source,
    }
}

/// Un nom d'entrée seul : pas de séparateur, pas de `.`/`..`, pas de caractère interdit sous Windows.
pub fn validate_name(name: &str) -> Result<(), OpError> {
    let bad = name.trim().is_empty()
        || name == "."
        || name == ".."
        || name.ends_with(' ')
        || (name.ends_with('.') && cfg!(windows))
        || name.chars().any(|c| {
            matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
        });
    if bad {
        Err(OpError::InvalidName(name.to_string()))
    } else {
        Ok(())
    }
}

fn child(dir: &Path, name: &str) -> Result<PathBuf, OpError> {
    validate_name(name)?;
    let path = dir.join(name);
    if path.exists() {
        return Err(OpError::Exists(name.to_string()));
    }
    Ok(path)
}

/// Crée un fichier vide `dir/name` et renvoie son chemin.
pub fn create_file(dir: &Path, name: &str) -> Result<PathBuf, OpError> {
    let path = child(dir, name)?;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(io(&path))?;
    Ok(path)
}

/// Crée le dossier `dir/name` et renvoie son chemin.
pub fn create_dir(dir: &Path, name: &str) -> Result<PathBuf, OpError> {
    let path = child(dir, name)?;
    fs::create_dir(&path).map_err(io(&path))?;
    Ok(path)
}

/// Renomme `from` en `new_name` dans le même dossier et renvoie le nouveau chemin.
/// Un simple changement de casse est permis sur les systèmes insensibles à la casse.
pub fn rename(from: &Path, new_name: &str) -> Result<PathBuf, OpError> {
    validate_name(new_name)?;
    let dir = from.parent().unwrap_or(Path::new("."));
    let to = dir.join(new_name);
    if to == from {
        return Ok(to);
    }
    let same_file = match (fs::canonicalize(from), fs::canonicalize(&to)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if to.exists() && !same_file {
        return Err(OpError::Exists(new_name.to_string()));
    }
    fs::rename(from, &to).map_err(io(from))?;
    Ok(to)
}

/// Déplace un fichier ou dossier dans le dossier `dir`, sous le même nom.
pub fn move_into(from: &Path, dir: &Path) -> Result<PathBuf, OpError> {
    let name = from
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let to = dir.join(&name);
    if from.parent() == Some(dir) {
        return Ok(from.to_path_buf());
    }
    let canon = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    if canon(dir).starts_with(canon(from)) {
        return Err(OpError::IntoItself(name));
    }
    if to.exists() {
        return Err(OpError::Exists(name));
    }
    fs::rename(from, &to).map_err(io(from))?;
    Ok(to)
}

/// Envoie le fichier ou dossier à la corbeille du système.
pub fn trash(path: &Path) -> Result<(), OpError> {
    trash::delete(path).map_err(|e| OpError::Trash(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deplace_dans_un_dossier() {
        let root = std::env::temp_dir().join(format!("atlas-move-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("a/sous")).unwrap();
        fs::create_dir_all(root.join("b")).unwrap();
        fs::write(root.join("f.txt"), "x").unwrap();
        let to = move_into(&root.join("f.txt"), &root.join("b")).unwrap();
        assert_eq!(to, root.join("b").join("f.txt"));
        assert!(to.exists() && !root.join("f.txt").exists());
        assert!(matches!(
            move_into(&root.join("a"), &root.join("a/sous")),
            Err(OpError::IntoItself(_))
        ));
        fs::write(root.join("f.txt"), "y").unwrap();
        assert!(matches!(
            move_into(&root.join("f.txt"), &root.join("b")),
            Err(OpError::Exists(_))
        ));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_invalid_names() {
        for bad in ["", " ", ".", "..", "a/b", "a\\b", "x:y", "trail "] {
            assert!(validate_name(bad).is_err(), "{bad:?}");
        }
        for ok in ["main.rs", ".env", "Été 2026.md", "a-b_c"] {
            assert!(validate_name(ok).is_ok(), "{ok:?}");
        }
    }

    #[test]
    fn creates_without_overwriting() {
        let t = tempfile::tempdir().unwrap();
        let f = create_file(t.path(), "a.txt").unwrap();
        fs::write(&f, "garde-moi").unwrap();
        assert!(matches!(
            create_file(t.path(), "a.txt"),
            Err(OpError::Exists(_))
        ));
        assert!(matches!(
            create_dir(t.path(), "a.txt"),
            Err(OpError::Exists(_))
        ));
        assert_eq!(fs::read_to_string(&f).unwrap(), "garde-moi");
        assert!(create_dir(t.path(), "src").unwrap().is_dir());
    }

    #[test]
    fn renames_without_overwriting_but_allows_case_change() {
        let t = tempfile::tempdir().unwrap();
        let a = create_file(t.path(), "a.txt").unwrap();
        create_file(t.path(), "b.txt").unwrap();
        assert!(matches!(rename(&a, "b.txt"), Err(OpError::Exists(_))));
        let c = rename(&a, "c.txt").unwrap();
        assert!(c.is_file() && !a.exists());
        let upper = rename(&c, "C.txt").unwrap();
        assert!(upper.is_file());
        let names: Vec<_> = fs::read_dir(t.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert!(names.contains(&"C.txt".to_string()), "{names:?}");
    }
}

//! sqls, le serveur de langage SQL : binaire publié sur GitHub (version figée, empreinte SHA-256
//! vérifiée) téléchargé par Atlas dans son dossier de données.
//!
//! `go install` ne convient pas : sqls embarque un pilote Oracle écrit en C, qui demande un
//! compilateur C absent de la plupart des postes Windows.

use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

pub const VERSION: &str = "0.2.48";
/// Taille approximative affichée avant le téléchargement.
pub const SIZE_MB: u32 = 11;

/// Archive publiée pour ce système et son empreinte SHA-256 ; `None` si sqls n'en publie pas.
pub fn asset() -> Option<(&'static str, &'static str)> {
    let x64 = cfg!(target_arch = "x86_64");
    if cfg!(windows) && x64 {
        Some((
            "sqls-windows-0.2.48.zip",
            "df6453b2ddcb4e748547d0288b826251a24af099749dc7a9ddea587aac3d4365",
        ))
    } else if cfg!(target_os = "linux") && x64 {
        Some((
            "sqls-linux-0.2.48.zip",
            "30047b92c41658c821b7803d2c2a3a1ce4e17ee769ceff6f24bb9e3daaf5d4dc",
        ))
    } else if cfg!(target_os = "macos") {
        // Binaire Intel : tourne aussi sur Apple Silicon (Rosetta).
        Some((
            "sqls-darwin-0.2.48.zip",
            "b44165ca597a4b4298d56657bc911aa3ca8a591befefde4e29566923c6229f3d",
        ))
    } else {
        None
    }
}

pub fn url(asset: &str) -> String {
    format!("https://github.com/sqls-server/sqls/releases/download/v{VERSION}/{asset}")
}

const EXE: &str = if cfg!(windows) { "sqls.exe" } else { "sqls" };

/// Dossier d'installation de la version courante dans `base`.
pub fn home(base: &Path) -> PathBuf {
    base.join(format!("sqls-{VERSION}"))
}

/// Exécutable installé par Atlas, s'il est là.
pub fn installed(base: &Path) -> Option<PathBuf> {
    let exe = home(base).join(EXE);
    exe.is_file().then_some(exe)
}

/// Vérifie l'archive puis en extrait l'exécutable dans [`home`] (fichier temporaire renommé à la
/// fin : une installation interrompue ne laisse jamais un exécutable tronqué).
pub fn install_archive(base: &Path, bytes: &[u8], sha256: &str) -> Result<PathBuf, String> {
    let sum: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if sum != sha256 {
        return Err(format!(
            "empreinte SHA-256 inattendue pour l'archive téléchargée ({sum}) : installation annulée"
        ));
    }
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let mut file = zip
        .by_name(EXE)
        .map_err(|_| format!("archive sans « {EXE} »"))?;
    let mut exe = Vec::new();
    file.read_to_end(&mut exe).map_err(|e| e.to_string())?;
    let dir = home(base);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{EXE}.part"));
    std::fs::write(&tmp, &exe).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    let target = dir.join(EXE);
    std::fs::rename(&tmp, &target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(target)
}

/// Télécharge l'archive de ce système puis installe l'exécutable.
pub fn download_and_install(base: &Path) -> Result<PathBuf, String> {
    let (asset, sha) = asset().ok_or("sqls ne publie pas de binaire pour ce système")?;
    std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let archive = base.join(asset);
    crate::jdtls::download(&url(asset), &archive)?;
    let bytes = std::fs::read(&archive).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&archive);
    install_archive(base, &bytes?, sha)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn archive(name: &str, content: &[u8]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut w = zip::ZipWriter::new(&mut buf);
        w.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        w.write_all(content).unwrap();
        w.finish().unwrap();
        buf.into_inner()
    }

    fn sha(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    #[test]
    fn installe_apres_verification() {
        let base = tempfile::tempdir().unwrap();
        let zip = archive(EXE, b"binaire");
        assert!(installed(base.path()).is_none());
        let exe = install_archive(base.path(), &zip, &sha(&zip)).unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"binaire");
        assert_eq!(installed(base.path()), Some(exe));
    }

    #[test]
    fn refuse_une_archive_alteree_ou_incomplete() {
        let base = tempfile::tempdir().unwrap();
        let zip = archive(EXE, b"binaire");
        assert!(
            install_archive(base.path(), &zip, &"0".repeat(64))
                .unwrap_err()
                .contains("SHA-256")
        );
        let other = archive("autre", b"x");
        assert!(
            install_archive(base.path(), &other, &sha(&other))
                .unwrap_err()
                .contains("archive sans")
        );
        assert!(installed(base.path()).is_none());
    }

    #[test]
    fn archive_connue_pour_les_systemes_courants() {
        if cfg!(any(windows, target_os = "linux")) && cfg!(target_arch = "x86_64") {
            let (name, sum) = asset().unwrap();
            assert!(name.contains(VERSION) && sum.len() == 64);
            assert!(
                url(name)
                    .starts_with("https://github.com/sqls-server/sqls/releases/download/v0.2.48/")
            );
        }
    }
}

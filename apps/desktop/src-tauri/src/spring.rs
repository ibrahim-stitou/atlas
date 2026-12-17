//! Nouveau projet Spring Boot depuis start.spring.io (Spring Initializr).

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::{CmdResult, err};

const INITIALIZR: &str = "https://start.spring.io";

/// `curl` avec ses arguments, sans fenêtre de console sous Windows.
fn curl(args: &[&str]) -> Result<std::process::Output, String> {
    let program = atlas_lsp::install::find_tool("curl")
        .ok_or("« curl » est introuvable pour joindre start.spring.io")?;
    let mut cmd = Command::new(program);
    cmd.args(["-fsSL", "--retry", "2", "--max-time", "120"])
        .args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(err)?;
    if !out.status.success() {
        return Err(format!(
            "start.spring.io injoignable : {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(out)
}

/// Catalogue d'Initializr (versions de Spring Boot et de Java, dépendances), en JSON.
#[tauri::command]
pub async fn spring_metadata() -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = curl(&[
            "-H",
            "Accept: application/vnd.initializr.v2.2+json",
            INITIALIZR,
        ])?;
        String::from_utf8(out.stdout).map_err(err)
    })
    .await
    .map_err(err)?
}

/// Paramètres de requête sûrs : lettres, chiffres et `=&.,_-:%+`.
fn safe_query(query: &str) -> bool {
    !query.is_empty()
        && query
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "=&.,_-:%+".contains(c))
}

/// Extrait l'archive dans `dest` (qui ne doit pas exister) ; les chemins sortant du dossier sont refusés.
pub fn extract(zip_bytes: &[u8], dest: &Path) -> Result<(), String> {
    if dest.exists() {
        return Err(format!("le dossier {} existe déjà", dest.display()));
    }
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).map_err(err)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(err)?;
        let Some(rel) = entry.enclosed_name() else {
            return Err(format!("chemin refusé dans l'archive : {}", entry.name()));
        };
        let path = dest.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&path).map_err(err)?;
            continue;
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(err)?;
        }
        let mut file = std::fs::File::create(&path).map_err(err)?;
        std::io::copy(&mut entry, &mut file).map_err(err)?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode));
        }
    }
    Ok(())
}

/// Télécharge le projet décrit par `query` et l'extrait dans `parent/name` ; renvoie ce dossier.
#[tauri::command]
pub async fn spring_create(query: String, parent: PathBuf, name: String) -> CmdResult<String> {
    if !safe_query(&query) {
        return Err("paramètres de projet invalides".into());
    }
    if name.is_empty()
        || name.starts_with('.')
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))
    {
        return Err("nom de projet invalide (lettres, chiffres, « - », « _ », « . »)".into());
    }
    let dest = parent.join(&name);
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("{INITIALIZR}/starter.zip?{query}");
        let out = curl(&[&url])?;
        extract(&out.stdout, &dest)?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn queries_are_filtered() {
        assert!(safe_query(
            "type=maven-project&groupId=com.example&dependencies=web,data-jpa"
        ));
        assert!(!safe_query("a=b c"));
        assert!(!safe_query("a=b#c"));
        assert!(!safe_query(""));
    }

    #[test]
    fn extracts_without_escaping() {
        let mut buf = Vec::new();
        {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("pom.xml", o).unwrap();
            z.write_all(b"<project/>").unwrap();
            z.start_file("src/main/java/App.java", o).unwrap();
            z.write_all(b"class App {}").unwrap();
            z.finish().unwrap();
        }
        let dir = std::env::temp_dir().join(format!("atlas-spring-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        extract(&buf, &dir.join("demo")).unwrap();
        assert!(dir.join("demo/src/main/java/App.java").is_file());
        assert!(
            extract(&buf, &dir.join("demo")).is_err(),
            "dossier existant"
        );

        let mut evil = Vec::new();
        {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut evil));
            z.start_file("../evil.txt", zip::write::SimpleFileOptions::default())
                .unwrap();
            z.finish().unwrap();
        }
        assert!(extract(&evil, &dir.join("evil")).is_err());
        assert!(!dir.join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

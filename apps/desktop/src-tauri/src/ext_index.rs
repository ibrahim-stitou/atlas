//! Index Git des extensions Atlas : un dépôt public (`atlas-extensions`) publie `index.json`,
//! la liste des extensions avec, pour chaque version, l'URL du paquet et sa somme SHA-256.
//! Aucun serveur à héberger : les contributions passent par pull request, vérifiées en CI.
//!
//! Atlas ne fait pas confiance au frontend pour l'URL : il relit l'index, télécharge le paquet,
//! refuse toute somme différente et vérifie l'identifiant et la version du manifeste.

use sha2::{Digest, Sha256};
use std::path::Path;

use crate::extensions::{MAX_SIZE, install, package_identity, root, uninstall};
use crate::{CmdResult, blocking, err};

const DEFAULT_INDEX: &str =
    "https://raw.githubusercontent.com/ibrahim-stitou/atlas-extensions/main/index.json";
/// Taille maximale de l'index.
const MAX_INDEX: u64 = 8 * 1024 * 1024;

/// Source de l'index : `ATLAS_EXT_INDEX` (URL ou fichier local, pour les essais) sinon le dépôt.
fn index_source() -> String {
    std::env::var("ATLAS_EXT_INDEX")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_INDEX.into())
}

fn is_https(url: &str) -> bool {
    url.starts_with("https://") && !url.contains(char::is_whitespace)
}

/// Contenu de `src` : URL HTTPS (redirections HTTPS seulement) ou, si `local` le permet, fichier.
fn fetch(src: &str, max: u64, local: bool) -> Result<Vec<u8>, String> {
    if is_https(src) {
        let site = src
            .trim_start_matches("https://")
            .split('/')
            .next()
            .unwrap_or("le serveur");
        let max = max.to_string();
        let out = crate::spring::curl_site(
            &[
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--max-time",
                "300",
                "--max-filesize",
                &max,
                src,
            ],
            site,
        )?;
        return Ok(out.stdout);
    }
    if local && !src.contains("://") {
        let bytes = std::fs::read(Path::new(src)).map_err(err)?;
        if bytes.len() as u64 > max {
            return Err(format!("{src} : trop volumineux"));
        }
        return Ok(bytes);
    }
    Err(format!("adresse refusée (HTTPS seulement) : {src}"))
}

/// Somme SHA-256 de `bytes`, en hexadécimal minuscule.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// URL et somme SHA-256 de la version `version` de `id` dans l'index.
pub fn find_package(
    index: &serde_json::Value,
    id: &str,
    version: &str,
) -> Result<(String, String), String> {
    let ext = index["extensions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|e| e["id"].as_str().is_some_and(|x| x.eq_ignore_ascii_case(id)))
        .ok_or_else(|| format!("{id} n'est pas dans l'index des extensions"))?;
    let entry = ext["versions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|v| v["version"].as_str() == Some(version))
        .ok_or_else(|| format!("{id} {version} n'est pas dans l'index des extensions"))?;
    let url = entry["url"].as_str().unwrap_or_default().to_string();
    let sha = entry["sha256"].as_str().unwrap_or_default().to_lowercase();
    if url.is_empty() {
        return Err(format!("{id} {version} : pas d'adresse de paquet"));
    }
    if sha.len() != 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "{id} {version} : somme SHA-256 absente ou invalide"
        ));
    }
    Ok((url, sha))
}

/// Vérifie le paquet téléchargé : somme, puis identifiant et version de son manifeste.
pub fn check_package(bytes: &[u8], id: &str, version: &str, sha: &str) -> Result<(), String> {
    if sha256_hex(bytes) != sha {
        return Err(format!(
            "{id} {version} : la somme SHA-256 du paquet ne correspond pas à l'index, paquet refusé"
        ));
    }
    let (got_id, got_version) = package_identity(bytes)?;
    if !got_id.eq_ignore_ascii_case(id) || got_version != version {
        return Err(format!(
            "le paquet contient {got_id} {got_version} au lieu de {id} {version}, paquet refusé"
        ));
    }
    Ok(())
}

fn read_index() -> Result<(serde_json::Value, bool), String> {
    let src = index_source();
    let local = !src.contains("://");
    let bytes = fetch(&src, MAX_INDEX, local)?;
    let value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("index des extensions illisible : {e}"))?;
    Ok((value, local))
}

/// L'index des extensions, JSON brut.
#[tauri::command]
pub async fn extension_index() -> CmdResult<String> {
    blocking(|| read_index().map(|(v, _)| v.to_string())).await?
}

/// Installe la version `version` de `id` d'après l'index, après vérification du paquet.
#[tauri::command]
pub async fn extension_install_index(id: String, version: String) -> CmdResult<String> {
    let root = root()?;
    blocking(move || {
        let (index, local) = read_index()?;
        let (url, sha) = find_package(&index, &id, &version)?;
        let bytes = fetch(&url, MAX_SIZE, local)?;
        check_package(&bytes, &id, &version, &sha)?;
        let installed = install(&bytes, &root)?;
        if !installed.eq_ignore_ascii_case(&id) {
            let _ = uninstall(&root, &installed);
            return Err(format!("le paquet a installé {installed} au lieu de {id}"));
        }
        Ok(installed)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn package(id: &str, version: &str) -> Vec<u8> {
        let (publisher, name) = id.split_once('.').unwrap();
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut buf);
        zip.start_file::<_, ()>("atlas-extension.json", Default::default())
            .unwrap();
        write!(
            zip,
            r#"{{"name":"{name}","publisher":"{publisher}","version":"{version}","engines":{{"atlas":">=0.1.0"}}}}"#
        )
        .unwrap();
        zip.finish().unwrap();
        buf.into_inner()
    }

    #[test]
    fn somme_sha256() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn version_dans_l_index() {
        let sha = "a".repeat(64);
        let index = serde_json::json!({ "extensions": [{ "id": "acme.hello", "versions": [
            { "version": "0.4.0", "url": "https://x/h.atlasx", "sha256": sha },
            { "version": "0.3.0", "url": "https://x/old.atlasx", "sha256": "court" },
        ]}]});
        assert_eq!(
            find_package(&index, "ACME.hello", "0.4.0").unwrap(),
            ("https://x/h.atlasx".into(), sha)
        );
        assert!(find_package(&index, "acme.hello", "0.3.0").is_err());
        assert!(find_package(&index, "acme.hello", "9.9.9").is_err());
        assert!(find_package(&index, "acme.autre", "0.4.0").is_err());
    }

    #[test]
    fn paquet_verifie() {
        let bytes = package("acme.hello", "0.4.0");
        let sha = sha256_hex(&bytes);
        assert!(check_package(&bytes, "acme.hello", "0.4.0", &sha).is_ok());
        let e = check_package(&bytes, "acme.hello", "0.4.0", &"0".repeat(64)).unwrap_err();
        assert!(e.contains("SHA-256"));
        assert!(check_package(&bytes, "acme.autre", "0.4.0", &sha).is_err());
        assert!(check_package(&bytes, "acme.hello", "0.5.0", &sha).is_err());
    }

    #[test]
    fn adresses_refusees() {
        assert!(fetch("http://x/i.json", 10, false).is_err());
        assert!(fetch("file:///c/x", 10, true).is_err());
        assert!(fetch("C:/x.json", 10, false).is_err());
    }
}
